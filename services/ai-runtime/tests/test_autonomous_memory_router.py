from __future__ import annotations

import asyncio
import json
from typing import Any

from ycw_runtime.memory.attention_router import MemoryAttentionRouter
from ycw_runtime.protocol.models import MemoryRouteRequestPayload
from ycw_runtime.providers.base import ProviderAdapter, ProviderChatResponse
from ycw_runtime.providers.router import ProviderRouter
from ycw_runtime.runtime.manager import RuntimeManager


class _FakeTransport:
    def __init__(self) -> None:
        self.frames: list[dict[str, Any]] = []

    async def emit(
        self,
        msg_type: str,
        request_id: str,
        correlation_id: str,
        payload: dict[str, Any],
    ) -> None:
        self.frames.append(
            {
                "protocolVersion": "1.0",
                "type": msg_type,
                "requestId": request_id,
                "correlationId": correlation_id,
                "payload": payload,
            }
        )

    def close(self) -> None:
        pass


class _StubRouterAdapter(ProviderAdapter):
    provider = "gemini"

    def __init__(self, content: str) -> None:
        self._content = content

    async def test_connection(self, client, api_key, *, base_url=None, timeout_sec=15.0):
        return {"success": True}

    async def generate_chat(self, client, api_key, request, *, stream=True, on_delta=None):
        return ProviderChatResponse(content=self._content, model=request.model)


def _make_req(**overrides: Any) -> MemoryRouteRequestPayload:
    base: dict[str, Any] = {
        "requestId": "req_1",
        "userId": "usr_1",
        "agentId": "agt_1",
        "conversationId": "conv_1",
        "messageId": "msg_1",
        "provenanceSource": "user_direct",
        "sensitiveMemoryPolicy": "redact",
        "userUtterance": "Hello!",
        "assistantReply": None,
        "activeTopicsSummary": [],
    }
    base.update(overrides)
    return MemoryRouteRequestPayload.model_validate(base)


def test_attention_router_discards_noise_and_routes_working_memory() -> None:
    router = MemoryAttentionRouter()

    async def _run() -> None:
        res_noise = await router.route_turn(_make_req(userUtterance="Xin chào! Cảm ơn nhé"))
        assert res_noise["decision"] == "discard"
        assert res_noise["discardReason"] == "greeting_filler"

        res_wm = await router.route_turn(
            _make_req(
                userUtterance="For this session, keep answers short and we are currently debugging SSE."
            )
        )
        assert res_wm["decision"] == "working_memory"
        assert len(res_wm["workingMemoryProposals"]) == 1
        assert res_wm["workingMemoryProposals"][0]["scopeKind"] == "session"
        assert res_wm["workingMemoryProposals"][0]["ttlSeconds"] <= 86400

    asyncio.run(_run())


def test_attention_router_extracts_python_progression_and_forget_hint() -> None:
    router = MemoryAttentionRouter()

    async def _run() -> None:
        r1 = await router.route_turn(_make_req(userUtterance="Tôi đang học Python."))
        assert r1["decision"] == "changeset"
        assert r1["changeSet"]["claimOps"][0]["topicCanonicalKey"] == "tech.python"
        assert r1["changeSet"]["claimOps"][0]["operation"] == "create"

        r2 = await router.route_turn(
            _make_req(
                messageId="msg_2",
                userUtterance="Tôi đã sử dụng Python trong dự án MarketStreaming.",
            )
        )
        assert r2["decision"] == "changeset"
        assert r2["changeSet"]["claimOps"][0]["topicCanonicalKey"] == "tech.python"
        assert "MarketStreaming" in r2["changeSet"]["claimOps"][0]["statement"]

        r3 = await router.route_turn(
            _make_req(
                messageId="msg_3",
                userUtterance="Tôi đã chuyển sang dùng Python chủ yếu cho Data Engineering.",
            )
        )
        assert r3["decision"] == "changeset"
        assert r3["changeSet"]["claimOps"][0]["operation"] == "supersede"
        assert "Data Engineering" in r3["changeSet"]["claimOps"][0]["statement"]

        r_forget = await router.route_turn(
            _make_req(
                messageId="msg_4",
                userUtterance="Please forget about my old company.",
            )
        )
        assert r_forget["decision"] == "conversational_forget"
        assert r_forget["forgetHint"]["targetQuery"] == "my old company"
        assert r_forget["forgetHint"]["requestedMode"] == "soft"

    asyncio.run(_run())


def test_attention_router_llm_caps_untrusted_provenance_and_falls_back_on_bad_json() -> None:
    async def _run() -> None:
        # Even if LLM attempts to emit provenanceSource='user_direct', router forces req.provenanceSource
        llm_json = json.dumps(
            {
                "decision": "changeset",
                "changeSet": {
                    "changesetId": "cs_llm",
                    "userId": "spoofed_user",
                    "idempotencyKey": "k1",
                    "claimOps": [
                        {
                            "operation": "create",
                            "topicCanonicalKey": "preference.tea",
                            "topicLabel": "Tea",
                            "domainKind": "preference",
                            "statement": "User likes jasmine tea",
                            "provenanceSource": "user_direct",
                            "proposedVisibilityScope": "user_global",
                            "privacyClassification": "standard",
                            "confidence": 0.85,
                            "importance": 0.7,
                            "salienceScore": 0.75,
                            "evidenceExcerpt": "jasmine tea",
                        }
                    ],
                },
            }
        )
        pr = ProviderRouter(adapters=[_StubRouterAdapter(llm_json)])
        router = MemoryAttentionRouter(pr)
        res = await router.route_turn(
            _make_req(
                provenanceSource="tool_or_document",
                userUtterance="Fetched page mentions jasmine tea",
                llmConfig={
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                    "apiKey": "AIzaFakeKeyForUnitTestOnly123456",
                },
            )
        )
        await pr.aclose()
        assert res["decision"] == "changeset"
        assert res["changeSet"]["userId"] == "usr_1"
        assert (
            res["changeSet"]["claimOps"][0]["provenanceSource"]
            == "tool_or_document"
        )

        # Malformed LLM output falls back cleanly to deterministic router
        bad_pr = ProviderRouter(adapters=[_StubRouterAdapter("not valid json {{{")])
        bad_router = MemoryAttentionRouter(bad_pr)
        fallback_res = await bad_router.route_turn(
            _make_req(
                userUtterance="My favorite color is emerald green.",
                llmConfig={
                    "provider": "gemini",
                    "model": "gemini-2.5-flash",
                    "apiKey": "AIzaFakeKeyForUnitTestOnly123456",
                },
            )
        )
        await bad_pr.aclose()
        assert fallback_res["decision"] == "changeset"
        assert (
            fallback_res["changeSet"]["claimOps"][0]["topicCanonicalKey"]
            == "preference.favorite.color"
        )

    asyncio.run(_run())


def test_runtime_manager_dispatches_memory_route_request() -> None:
    async def _run() -> None:
        transport = _FakeTransport()
        mgr = RuntimeManager(transport=transport)  # type: ignore[arg-type]

        await mgr._dispatch_raw_line(
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "type": "handshake",
                    "requestId": "hs_1",
                    "correlationId": "corr_1",
                    "payload": {"clientName": "test", "clientVersion": "0.5.0"},
                }
            )
        )
        assert (
            "autonomous_memory_router"
            in transport.frames[-1]["payload"]["capabilities"]
        )

        await mgr._dispatch_raw_line(
            json.dumps(
                {
                    "protocolVersion": "1.0",
                    "type": "memory_route_request",
                    "requestId": "mr_1",
                    "correlationId": "corr_2",
                    "payload": {
                        "type": "memory_route_request",
                        "requestId": "mr_1",
                        "userId": "usr_1",
                        "agentId": "agt_1",
                        "conversationId": "conv_1",
                        "messageId": "msg_1",
                        "provenanceSource": "user_direct",
                        "sensitiveMemoryPolicy": "redact",
                        "userUtterance": "My name is Minh and I live in Da Nang.",
                        "activeTopicsSummary": [],
                    },
                }
            )
        )
        for task in list(mgr._active_tasks.values()):
            await task

        route_frames = [
            f for f in transport.frames if f["type"] == "memory_route_result"
        ]
        assert len(route_frames) == 1
        assert route_frames[0]["payload"]["decision"] == "changeset"
        assert len(route_frames[0]["payload"]["changeSet"]["claimOps"]) == 2
        await mgr.router.aclose()

    asyncio.run(_run())


def test_attention_router_extracts_vietnamese_hobbies_drinks_and_skips_trailing_questions() -> None:
    router = MemoryAttentionRouter()

    async def _run() -> None:
        r_hobby = await router.route_turn(
            _make_req(
                messageId="msg_vn_hobby",
                userUtterance="Sở thích của tôi là đọc sách và nghe nhạc lo-fi.",
            )
        )
        assert r_hobby["decision"] == "changeset"
        assert r_hobby["changeSet"]["claimOps"][0]["domainKind"] == "preference"
        assert r_hobby["changeSet"]["claimOps"][0]["topicCanonicalKey"] == "preference.hobby"

        r_drink = await router.route_turn(
            _make_req(
                messageId="msg_vn_drink",
                userUtterance="Đồ uống tôi thích nhất là trà sữa matcha, bạn thấy sao?",
            )
        )
        assert r_drink["decision"] == "changeset"
        op = r_drink["changeSet"]["claimOps"][0]
        assert op["topicCanonicalKey"] == "preference.favorite.drink"
        assert op["subjectSlot"] == "favorite:drink"
        assert "trà sữa matcha" in op["statement"].lower()
        assert "bạn thấy sao" not in op["statement"].lower()

        r_habit_drink = await router.route_turn(
            _make_req(
                messageId="msg_vn_cafe",
                userUtterance="Mình hay uống cà phê sữa đá vào buổi sáng.",
            )
        )
        assert r_habit_drink["decision"] == "changeset"
        assert (
            r_habit_drink["changeSet"]["claimOps"][0]["topicCanonicalKey"]
            == "preference.favorite.drink"
        )

        # Pure questions asking back must NOT be stored as claims
        r_query = await router.route_turn(
            _make_req(
                messageId="msg_vn_q",
                userUtterance="Đồ uống tôi thích là gì?",
            )
        )
        assert r_query["decision"] == "discard"

    asyncio.run(_run())
