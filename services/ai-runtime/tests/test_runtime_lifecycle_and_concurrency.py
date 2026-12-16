import asyncio
import json

from ycw_runtime.config import RuntimeConfig
from ycw_runtime.protocol.models import ChatMessageItem, PROTOCOL_VERSION
from ycw_runtime.protocol.ndjson import NdjsonTransport
from ycw_runtime.providers.base import ProviderAdapter, ProviderChatResponse
from ycw_runtime.providers.router import ProviderRouter
from ycw_runtime.runtime.manager import RuntimeManager


class MemoryRecorderTransport(NdjsonTransport):
    def __init__(self) -> None:
        super().__init__()
        self.frames: list[dict] = []

    async def write_frame(self, envelope) -> None:
        self.frames.append(envelope.model_dump(mode="json"))


class SlowOrErrorAdapter(ProviderAdapter):
    provider = "gemini"

    async def test_connection(self, client, api_key, *, base_url=None, timeout_sec=15.0):
        return {"success": True, "availableModels": ["gemini-2.5-flash"]}

    async def generate_chat(
        self, client, api_key, request, *, stream=True, on_delta=None
    ) -> ProviderChatResponse:
        last_user = request.messages[-1].content
        if "SLEEP" in last_user:
            await asyncio.sleep(0.35)
            return ProviderChatResponse(content="Done sleeping", model=request.model)
        if "BOOM" in last_user:
            raise RuntimeError("Simulated isolated failure")
        return ProviderChatResponse(content="Fast OK", model=request.model)


def _chat_line(req_id: str, msg: str) -> str:
    return json.dumps(
        {
            "protocolVersion": PROTOCOL_VERSION,
            "type": "chat_request",
            "requestId": req_id,
            "correlationId": f"corr-{req_id}",
            "timestamp": "2026-11-29T00:00:00Z",
            "payload": {
                "provider": "gemini",
                "model": "gemini-2.5-flash",
                "apiKey": "AIzaSyTestEphemeralKey123456",
                "userMessage": msg,
                "history": [{"role": "user", "content": msg}],
                "agent": {"id": "a1", "name": "Aiko"},
                "stream": False,
            },
        }
    )


def test_runtime_concurrency_cancellation_and_isolation():
    async def run():
        transport = MemoryRecorderTransport()
        router = ProviderRouter(adapters=[SlowOrErrorAdapter()])
        mgr = RuntimeManager(
            config=RuntimeConfig(max_concurrent_requests=1, max_queued_requests=1),
            transport=transport,
            router=router,
        )

        # Launch slow request 1, queued slow request 2, overflow request 3 -> backpressure
        await mgr._dispatch_raw_line(_chat_line("r1", "SLEEP 1"))
        await mgr._dispatch_raw_line(_chat_line("r2", "SLEEP 2"))
        await mgr._dispatch_raw_line(_chat_line("r3", "FAST overflow"))

        await asyncio.sleep(0.02)
        overloaded = [
            f
            for f in transport.frames
            if f["requestId"] == "r3" and f["type"] == "error"
        ]
        assert len(overloaded) == 1
        assert overloaded[0]["payload"]["code"] == "runtime_overloaded"

        # Cancel r1 while r2 proceeds cleanly
        await mgr._dispatch_raw_line(
            json.dumps(
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "type": "cancel_request",
                    "requestId": "cancel-1",
                    "correlationId": "corr-c1",
                    "timestamp": "2026-11-29T00:00:00Z",
                    "payload": {"targetRequestId": "r1", "reason": "USER_ABORT"},
                }
            )
        )

        await asyncio.sleep(0.45)

        r1_err = [f for f in transport.frames if f["requestId"] == "r1" and f["type"] == "error"]
        r2_ok = [
            f for f in transport.frames if f["requestId"] == "r2" and f["type"] == "chat_complete"
        ]
        assert len(r1_err) == 1
        assert r1_err[0]["payload"]["code"] == "request_cancelled"
        assert len(r2_ok) == 1
        assert r2_ok[0]["payload"]["content"] == "Done sleeping"

        # Fault isolation: r4 explodes, r5 succeeds immediately
        await mgr._dispatch_raw_line(_chat_line("r4", "BOOM"))
        await mgr._dispatch_raw_line(_chat_line("r5", "Quick hello"))
        await asyncio.sleep(0.05)

        r4_err = [f for f in transport.frames if f["requestId"] == "r4" and f["type"] == "error"]
        r5_ok = [
            f for f in transport.frames if f["requestId"] == "r5" and f["type"] == "chat_complete"
        ]
        assert len(r4_err) == 1
        assert r5_ok[0]["payload"]["content"] == "Fast OK"

        # [MT-PY-TIMEOUT-01] Provider timeout emits 504 provider_timeout error frame cleanly
        async def _slow_timeout_check() -> None:
            timeout_line = json.dumps(
                {
                    "protocolVersion": PROTOCOL_VERSION,
                    "type": "chat_request",
                    "requestId": "r_timeout",
                    "correlationId": "corr-timeout",
                    "timestamp": "2026-11-29T00:00:00Z",
                    "payload": {
                        "provider": "gemini",
                        "model": "gemini-3.5-flash-lite",
                        "apiKey": "AIzaSyTestEphemeralKey123456",
                        "userMessage": "SLOW_TIMEOUT",
                        "history": [{"role": "user", "content": "SLOW_TIMEOUT"}],
                        "agent": {"id": "a1", "name": "Aiko"},
                        "timeoutMs": 1000,
                        "stream": False,
                    },
                }
            )
            # SlowOrErrorAdapter sleeps 0.35s for SLEEP; override timeout below sleep via helper
            await mgr._dispatch_raw_line(timeout_line)

        orig_generate = SlowOrErrorAdapter.generate_chat

        async def _timeout_generate(self, client, api_key, request, *, stream=True, on_delta=None):
            if "SLOW_TIMEOUT" in request.messages[-1].content:
                await asyncio.sleep(1.3)
                return ProviderChatResponse(content="Too late", model=request.model)
            return await orig_generate(self, client, api_key, request, stream=stream, on_delta=on_delta)

        SlowOrErrorAdapter.generate_chat = _timeout_generate  # type: ignore[method-assign]
        try:
            await _slow_timeout_check()
            await asyncio.sleep(1.15)
        finally:
            SlowOrErrorAdapter.generate_chat = orig_generate  # type: ignore[method-assign]

        timeout_err = [
            f
            for f in transport.frames
            if f["requestId"] == "r_timeout" and f["type"] == "error"
        ]
        assert len(timeout_err) == 1
        assert timeout_err[0]["payload"]["code"] == "provider_timeout"
        assert timeout_err[0]["payload"]["httpStatus"] == 504

        await mgr.shutdown()

    asyncio.run(run())


def test_capability_matrix_health_payload_and_negotiated_concurrency():
    async def run():
        transport = MemoryRecorderTransport()
        router = ProviderRouter(adapters=[SlowOrErrorAdapter()])
        mgr = RuntimeManager(
            transport=transport,
            router=router,
            config=RuntimeConfig(max_concurrent_requests=16),
        )
        # Handshake negotiates lower concurrency limit and reflects it in health_status
        hs_line = json.dumps(
            {
                "protocolVersion": PROTOCOL_VERSION,
                "type": "handshake",
                "requestId": "hs_cap_1",
                "correlationId": "corr-cap",
                "timestamp": "2026-12-16T00:00:00Z",
                "payload": {
                    "clientName": "test-client",
                    "clientVersion": "1.0.0",
                    "maxConcurrentRequests": 4,
                },
            }
        )
        await mgr._dispatch_raw_line(hs_line)
        ack = next(f for f in transport.frames if f["type"] == "handshake_ack")
        assert "chat_streaming" in ack["payload"]["capabilities"]
        assert "local_http_endpoint" in ack["payload"]["capabilities"]

        health = mgr.get_health_payload()
        assert health["maxConcurrentRequests"] == 4
        assert health["dependencies"]["coreReady"] is True
        assert isinstance(health["capabilities"], list)
        assert "visionStatus" in health
        assert isinstance(health["degradedReasons"], list)

        await mgr.shutdown()

    asyncio.run(run())
