from __future__ import annotations

import asyncio
import os
import sys
import time
from typing import Any

from pydantic import ValidationError

from .. import __version__
from ..compute.backend import get_compute_backend
from ..config import RuntimeConfig
from ..logging_setup import log_stderr
from ..memory.attention_router import MemoryAttentionRouter
from ..memory.document_ingestor import DocumentIngestor
from ..memory.extractor import MemoryExtractor
from ..memory.retriever import MemoryRetriever
from ..orchestration.agent_runner import AgentRunner
from ..protocol.models import (
    CancelRequestPayload,
    ChatRequestPayload,
    HandshakePayload,
    LocalUnloadModelPayload,
    MemoryExtractRequestPayload,
    MemoryIngestRequestPayload,
    MemoryRankRequestPayload,
    MemoryRouteRequestPayload,
    ProtocolEnvelope,
    ProviderTestRequestPayload,
    ToolCallResultPayload,
    VisionInferFramePayload,
    VisionLoadModelPayload,
    VisionUnloadModelPayload,
)
from ..protocol.ndjson import NdjsonTransport
from ..providers.base import ProviderError
from ..providers.router import ProviderRouter
from ..vision.yolo_engine import VisionEngine, VisionEngineError
from .capabilities import (
    build_advertised_capabilities,
    get_dependency_matrix,
)
from .tool_bridge import ToolBridge

try:
    import psutil  # type: ignore
except Exception:  # pragma: no cover - optional telemetry extra
    psutil = None


class RuntimeManager:
    """
    Long-lived asyncio NDJSON dispatcher managing handshake, concurrency/backpressure,
    health telemetry, task isolation, cancellation, and graceful shutdown.
    """

    def __init__(
        self,
        *,
        config: RuntimeConfig | None = None,
        transport: NdjsonTransport | None = None,
        router: ProviderRouter | None = None,
    ) -> None:
        self.config = config or RuntimeConfig.from_env()
        self.transport = transport or NdjsonTransport()
        self.router = router or ProviderRouter()
        self.tool_bridge = ToolBridge(self.transport)
        self.memory_retriever = MemoryRetriever()
        self.memory_extractor = MemoryExtractor()
        self.attention_router = MemoryAttentionRouter(self.router)
        self.document_ingestor = DocumentIngestor(self.router)
        self.vision_engine = VisionEngine()
        self.agent_runner = AgentRunner(
            self.router,
            self.transport,
            self.tool_bridge,
            self.memory_retriever,
            tool_wait_timeout_sec=self.config.tool_wait_timeout_sec,
        )

        self._started_at = time.monotonic()
        self._effective_max_concurrent = self.config.max_concurrent_requests
        self._semaphore = asyncio.Semaphore(self._effective_max_concurrent)
        self._active_tasks: dict[str, asyncio.Task[None]] = {}
        self._queued_count = 0
        self._total_requests = 0
        self._failed_requests = 0
        self._draining = False
        self._shutdown_event = asyncio.Event()
        if psutil is not None:
            try:
                psutil.Process(os.getpid()).cpu_percent(interval=None)
            except Exception:
                pass

    def _get_local_adapter(self) -> Any | None:
        try:
            return self.router.get("local")
        except ProviderError:
            return None

    def get_health_payload(self) -> dict[str, Any]:
        active = len(self._active_tasks)
        rss_mb = 0.0
        cpu_pct = 0.0
        telemetry_available = False
        if psutil is not None:
            try:
                proc = psutil.Process(os.getpid())
                rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)
                cpu_pct = round(proc.cpu_percent(interval=None), 2)
                telemetry_available = True
            except Exception:
                pass

        local_adapter = self._get_local_adapter()
        info_fn = getattr(local_adapter, "get_loaded_models_info", None)
        loaded_local = info_fn() if callable(info_fn) else []
        dep_matrix = get_dependency_matrix()
        vision_status = self.vision_engine.get_status()

        return {
            "status": (
                "draining"
                if self._draining
                else (
                    "degraded"
                    if active >= self._effective_max_concurrent
                    else "healthy"
                )
            ),
            "uptimeSeconds": round(time.monotonic() - self._started_at, 3),
            "activeRequests": active,
            "queuedRequests": self._queued_count,
            "maxConcurrentRequests": self._effective_max_concurrent,
            "totalRequests": self._total_requests,
            "failedRequests": self._failed_requests,
            "rssMb": rss_mb,
            "cpuPercent": cpu_pct,
            "telemetryAvailable": telemetry_available,
            "pythonVersion": sys.version.split()[0],
            "pid": os.getpid(),
            "computeBackend": dep_matrix["computeBackend"],
            "capabilities": build_advertised_capabilities(),
            "dependencies": dep_matrix,
            "degradedReasons": dep_matrix["degradedReasons"],
            "loadedLocalModels": loaded_local,
            "visionStatus": vision_status,
        }

    async def _idle_reaper_loop(self) -> None:
        while not self._shutdown_event.is_set() and not self._draining:
            try:
                await asyncio.sleep(30.0)
            except asyncio.CancelledError:
                return
            try:
                local_adapter = self._get_local_adapter()
                sweep = getattr(local_adapter, "unload_idle_models", None)
                if callable(sweep):
                    sweep()
                self.vision_engine.maybe_unload_idle()
            except Exception:
                pass

    async def serve(self) -> None:
        log_stderr(
            "info",
            "RuntimeManager",
            "sidecar_listening",
            meta={
                "python": sys.version.split()[0],
                "computeBackend": get_compute_backend().backend_name,
                "maxConcurrent": self.config.max_concurrent_requests,
            },
        )
        reaper_task = asyncio.create_task(self._idle_reaper_loop())
        try:
            async for raw_line in self.transport.iter_lines():
                await self._dispatch_raw_line(raw_line)
                if self._shutdown_event.is_set():
                    break
        finally:
            reaper_task.cancel()
            try:
                await reaper_task
            except asyncio.CancelledError:
                pass
            await self.shutdown()

    async def _dispatch_raw_line(self, raw_line: str) -> None:
        try:
            env = ProtocolEnvelope.model_validate_json(raw_line)
        except ValidationError as exc:
            log_stderr(
                "warn",
                "RuntimeManager",
                "invalid_protocol_frame",
                meta={"error": str(exc)[:300]},
            )
            await self.transport.emit(
                "error",
                "unknown",
                "unknown",
                {
                    "code": "invalid_request",
                    "message": "Invalid NDJSON protocol envelope",
                    "httpStatus": 400,
                    "retryable": False,
                },
            )
            return

        req_id = env.requestId
        corr_id = env.correlationId

        if env.type == "handshake":
            hs = HandshakePayload.model_validate(env.payload)
            limit = min(hs.maxConcurrentRequests, self.config.max_concurrent_requests)
            self._effective_max_concurrent = limit
            self._semaphore = asyncio.Semaphore(limit)
            await self.transport.emit(
                "handshake_ack",
                req_id,
                corr_id,
                {
                    "runtimeName": "ycw-ai-runtime",
                    "runtimeVersion": __version__,
                    "pythonVersion": sys.version.split()[0],
                    "pid": os.getpid(),
                    "capabilities": build_advertised_capabilities(),
                },
            )
            return

        if env.type == "health_check":
            local_adapter = self._get_local_adapter()
            sweep = getattr(local_adapter, "unload_idle_models", None)
            if callable(sweep):
                sweep()
            self.vision_engine.maybe_unload_idle()
            await self.transport.emit(
                "health_status", req_id, corr_id, self.get_health_payload()
            )
            return

        if env.type == "local_unload_model":
            try:
                _unload_req = LocalUnloadModelPayload.model_validate(env.payload)
            except ValidationError:
                pass
            local_adapter = self._get_local_adapter()
            unload_fn = getattr(local_adapter, "unload_all", None)
            unloaded = int(unload_fn()) if callable(unload_fn) else 0
            rss_mb = 0.0
            if psutil is not None:
                try:
                    rss_mb = round(
                        psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024),
                        2,
                    )
                except Exception:
                    pass
            await self.transport.emit(
                "local_unload_result",
                req_id,
                corr_id,
                {"unloadedCount": unloaded, "rssMb": rss_mb},
            )
            return

        if env.type == "tool_call_result":
            try:
                res_payload = ToolCallResultPayload.model_validate(env.payload)
                self.tool_bridge.resolve_tool_result(req_id, res_payload)
            except ValidationError as exc:
                log_stderr(
                    "warn",
                    "ToolBridge",
                    "invalid_tool_result",
                    request_id=req_id,
                    correlation_id=corr_id,
                    meta={"error": str(exc)[:250]},
                )
            return

        if env.type == "cancel_request":
            try:
                cancel_req = CancelRequestPayload.model_validate(env.payload)
                self.cancel_task(
                    cancel_req.targetRequestId, reason=cancel_req.reason
                )
            except ValidationError:
                pass
            return

        if env.type == "shutdown":
            self._draining = True
            await self.drain_and_close_providers()
            await self.transport.emit(
                "shutdown_ack", req_id, corr_id, {"drained": True}
            )
            self._shutdown_event.set()
            return

        if self._draining:
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "runtime_overloaded",
                    "message": "AI runtime is shutting down",
                    "httpStatus": 503,
                    "retryable": True,
                },
            )
            return

        # Enforce bounded total in-flight + waiting tasks for backpressure
        if (
            len(self._active_tasks) + self._queued_count
            >= self.config.max_concurrent_requests
            + self.config.max_queued_requests
        ):
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "runtime_overloaded",
                    "message": "AI runtime concurrency queue is full",
                    "httpStatus": 503,
                    "retryable": True,
                },
            )
            return

        task = asyncio.create_task(
            self._run_isolated_request(env), name=f"req:{req_id}"
        )
        self._active_tasks[req_id] = task
        task.add_done_callback(lambda _t: self._active_tasks.pop(req_id, None))

    def cancel_task(self, target_request_id: str, reason: str = "USER_CANCELLED") -> bool:
        task = self._active_tasks.get(target_request_id)
        if task is None or task.done():
            return False
        self.tool_bridge.cancel_for_request(target_request_id)
        task.cancel(reason)
        log_stderr(
            "info",
            "RuntimeManager",
            "request_cancelled",
            request_id=target_request_id,
            meta={"reason": reason},
        )
        return True

    async def _run_isolated_request(self, env: ProtocolEnvelope) -> None:
        req_id = env.requestId
        corr_id = env.correlationId
        self._total_requests += 1
        self._queued_count += 1
        acquired = False
        try:
            await self._semaphore.acquire()
            acquired = True
            self._queued_count = max(0, self._queued_count - 1)

            if env.type == "chat_request":
                payload = ChatRequestPayload.model_validate(env.payload)
                local_adapter = self._get_local_adapter()
                set_ttl = getattr(local_adapter, "set_idle_unload_seconds", None)
                if callable(set_ttl) and payload.localIdleUnloadSeconds is not None:
                    set_ttl(payload.localIdleUnloadSeconds)
                sweep = getattr(local_adapter, "unload_idle_models", None)
                if callable(sweep):
                    sweep()
                result = await asyncio.wait_for(
                    self.agent_runner.run_chat(req_id, corr_id, payload),
                    timeout=max(1.0, payload.timeoutMs / 1000.0),
                )
                await self.transport.emit("chat_complete", req_id, corr_id, result)
            elif env.type == "provider_test_request":
                payload = ProviderTestRequestPayload.model_validate(env.payload)
                adapter = self.router.get(payload.provider)
                t0 = time.perf_counter()
                res = await adapter.test_connection(
                    self.router.client,
                    payload.apiKey,
                    base_url=payload.baseUrl,
                    timeout_sec=max(1.0, payload.timeoutMs / 1000.0),
                )
                res["latencyMs"] = round((time.perf_counter() - t0) * 1000.0, 2)
                await self.transport.emit(
                    "provider_test_result", req_id, corr_id, res
                )
            elif env.type == "memory_rank_request":
                payload = MemoryRankRequestPayload.model_validate(env.payload)
                ranked = await self.memory_retriever.rank_and_compress(
                    payload.query,
                    payload.candidates,
                    top_k=payload.topK,
                    max_chars=payload.maxChars,
                )
                await self.transport.emit(
                    "memory_rank_result", req_id, corr_id, ranked
                )
            elif env.type == "memory_extract_request":
                payload = MemoryExtractRequestPayload.model_validate(env.payload)
                extracted = self.memory_extractor.extract_candidates(payload.text)
                await self.transport.emit(
                    "memory_extract_result", req_id, corr_id, extracted
                )
            elif env.type == "memory_route_request":
                payload = MemoryRouteRequestPayload.model_validate(env.payload)
                routed = await self.attention_router.route_turn(payload)
                await self.transport.emit(
                    "memory_route_result", req_id, corr_id, routed
                )
            elif env.type == "memory_ingest_request":
                payload = MemoryIngestRequestPayload.model_validate(env.payload)
                ingested = await self.document_ingestor.ingest(payload)
                await self.transport.emit(
                    "memory_ingest_result", req_id, corr_id, ingested
                )
            elif env.type == "vision_load_model":
                payload = VisionLoadModelPayload.model_validate(env.payload)
                loaded = await asyncio.to_thread(
                    self.vision_engine.load_model,
                    model_id=payload.modelId,
                    task=payload.task,
                    model_path=payload.modelPath,
                    execution_provider=payload.executionProvider,
                    intra_op_threads=payload.intraOpThreads,
                )
                await self.transport.emit(
                    "vision_load_result", req_id, corr_id, loaded
                )
            elif env.type == "vision_unload_model":
                VisionUnloadModelPayload.model_validate(env.payload)
                unloaded = await asyncio.to_thread(self.vision_engine.unload_model)
                await self.transport.emit(
                    "vision_unload_result", req_id, corr_id, unloaded
                )
            elif env.type == "vision_infer_frame":
                payload = VisionInferFramePayload.model_validate(env.payload)
                inferred = await asyncio.to_thread(
                    self.vision_engine.infer_frame,
                    model_id=payload.modelId,
                    task=payload.task,
                    image_base64=payload.imageBase64,
                    model_path=payload.modelPath,
                    input_size=payload.inputSize,
                    confidence_threshold=payload.confidenceThreshold,
                    iou_threshold=payload.iouThreshold,
                    max_detections=payload.maxDetections,
                    keypoint_threshold=payload.keypointThreshold,
                    class_filter=payload.classFilter,
                    execution_provider=payload.executionProvider,
                )
                await self.transport.emit(
                    "vision_infer_result", req_id, corr_id, inferred
                )
            else:
                await self.transport.emit(
                    "error",
                    req_id,
                    corr_id,
                    {
                        "code": "invalid_request",
                        "message": f"Unsupported request type: {env.type}",
                        "httpStatus": 400,
                        "retryable": False,
                    },
                )
        except asyncio.CancelledError:
            self._failed_requests += 1
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "request_cancelled",
                    "message": "Chat generation was cancelled",
                    "httpStatus": 499,
                    "retryable": False,
                },
            )
        except asyncio.TimeoutError:
            self._failed_requests += 1
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "provider_timeout",
                    "message": "The AI runtime request timed out",
                    "httpStatus": 504,
                    "retryable": True,
                },
            )
        except ValidationError as exc:
            self._failed_requests += 1
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "invalid_request",
                    "message": f"Payload validation error: {str(exc)[:300]}",
                    "httpStatus": 400,
                    "retryable": False,
                },
            )
        except ProviderError as exc:
            self._failed_requests += 1
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": exc.code,
                    "message": exc.message,
                    "httpStatus": exc.http_status,
                    "retryable": exc.retryable,
                },
            )
        except VisionEngineError as exc:
            self._failed_requests += 1
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": exc.code,
                    "message": exc.message,
                    "httpStatus": exc.http_status,
                    "retryable": False,
                },
            )
        except Exception as exc:
            self._failed_requests += 1
            log_stderr(
                "error",
                "RuntimeManager",
                "unhandled_request_exception",
                request_id=req_id,
                correlation_id=corr_id,
                meta={"errorType": type(exc).__name__, "error": str(exc)},
            )
            await self.transport.emit(
                "error",
                req_id,
                corr_id,
                {
                    "code": "internal_error",
                    "message": "Unexpected error inside Python AI runtime",
                    "httpStatus": 500,
                    "retryable": False,
                },
            )
        finally:
            if not acquired:
                self._queued_count = max(0, self._queued_count - 1)
            else:
                self._semaphore.release()

    async def drain_and_close_providers(self) -> None:
        self._draining = True
        pending = list(self._active_tasks.values())
        for t in pending:
            if not t.done():
                t.cancel("RUNTIME_SHUTDOWN")
        if pending:
            await asyncio.wait(pending, timeout=self.config.shutdown_grace_sec)
        await self.router.aclose()

    async def shutdown(self) -> None:
        await self.drain_and_close_providers()
        try:
            local_adapter = self._get_local_adapter()
            unload_fn = getattr(local_adapter, "unload_all", None)
            if callable(unload_fn):
                unload_fn()
        except Exception:
            pass
        try:
            self.vision_engine.unload_model()
        except Exception:
            pass
        self.transport.close()
