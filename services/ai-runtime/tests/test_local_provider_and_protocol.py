from __future__ import annotations

import json
import sys
from types import SimpleNamespace
from pathlib import Path

import httpx
import pytest
from pydantic import ValidationError

from ycw_runtime.protocol.models import ChatRequestPayload
from ycw_runtime.providers.base import ProviderChatRequest, ProviderError
from ycw_runtime.providers.local import LocalProviderAdapter


def _sample_agent() -> dict:
    return {
        "id": "agent_aiko",
        "name": "Aiko",
        "personality": "Warm",
        "conversationalStyle": "Direct",
        "systemInstructions": "Help the user",
        "memoryRetention": True,
    }


def test_protocol_allows_empty_api_key_for_local_but_requires_key_for_cloud() -> None:
    local_req = ChatRequestPayload.model_validate(
        {
            "provider": "local",
            "model": "qwen3-0.6b",
            "apiKey": "",
            "modelPath": "/tmp/Qwen3-0.6B-Q4_K_M.gguf",
            "userMessage": "Hello offline",
            "history": [{"role": "user", "content": "Hello offline"}],
            "agent": _sample_agent(),
            "temperature": 0.6,
            "maxTokens": 512,
            "topP": 0.85,
            "topK": 20,
            "repeatPenalty": 1.1,
            "contextLength": 4096,
        }
    )
    assert local_req.provider == "local"
    assert local_req.topP == 0.85
    assert local_req.contextLength == 4096

    with pytest.raises(ValidationError):
        ChatRequestPayload.model_validate(
            {
                "provider": "gemini",
                "model": "gemini-2.5-flash",
                "apiKey": "",
                "userMessage": "Hello",
                "history": [],
                "agent": _sample_agent(),
            }
        )


@pytest.mark.anyio
async def test_local_provider_validates_missing_or_corrupt_gguf(tmp_path: Path) -> None:
    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        with pytest.raises(ProviderError) as missing_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(model="qwen3-0.6b", messages=[]),
            )
        assert missing_exc.value.code == "local_model_not_found"

        bad_file = tmp_path / "corrupt.gguf"
        bad_file.write_bytes(b"NOT_GGUF_DATA")
        with pytest.raises(ProviderError) as invalid_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="qwen3-0.6b",
                    messages=[],
                    model_path=str(bad_file),
                ),
            )
        assert invalid_exc.value.code == "invalid_local_model"


@pytest.mark.anyio
async def test_local_provider_streams_from_openai_compatible_local_endpoint() -> None:
    captured_body: dict = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal captured_body
        captured_body = json.loads(request.content.decode("utf-8"))
        sse = (
            'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n'
            'data: {"choices":[{"delta":{"content":"Qwen3!"},"finish_reason":"stop"}],'
            '"usage":{"prompt_tokens":12,"completion_tokens":4,"total_tokens":16}}\n\n'
            "data: [DONE]\n\n"
        )
        return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})

    transport = httpx.MockTransport(_handler)
    adapter = LocalProviderAdapter()
    deltas: list[str] = []

    async def _on_delta(text: str | None, _usage) -> None:
        if text:
            deltas.append(text)

    async with httpx.AsyncClient(transport=transport) as client:
        res = await adapter.stream_chat(
            client,
            "",
            ProviderChatRequest(
                model="qwen3-0.6b",
                messages=[],
                system_prompt="You are Aiko",
                temperature=0.45,
                max_tokens=256,
                top_p=0.8,
                top_k=20,
                repeat_penalty=1.12,
                base_url="http://127.0.0.1:18080",
            ),
            _on_delta,
        )

    assert res.content == "Hello Qwen3!"
    assert "".join(deltas) == "Hello Qwen3!"
    assert res.usage is not None and res.usage.totalTokens == 16
    assert captured_body["temperature"] == 0.45
    assert captured_body["top_p"] == 0.8
    assert captured_body["top_k"] == 20
    assert captured_body["repeat_penalty"] == 1.12


@pytest.mark.anyio
async def test_local_provider_runs_with_mocked_llama_cpp_and_synthetic_gguf(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gguf_file = tmp_path / "Qwen3-0.6B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")

    class FakeLlama:
        def __init__(
            self,
            model_path: str,
            n_ctx: int = 4096,
            n_threads: int | None = None,
            verbose: bool = False,
            **_kwargs,
        ):
            self.model_path = model_path
            self.n_ctx = n_ctx
            self.n_threads = n_threads

        def create_chat_completion(self, **kwargs):
            if kwargs.get("stream"):
                return iter(
                    [
                        {"choices": [{"delta": {"content": "Offline "}}]},
                        {"choices": [{"delta": {"content": "ok"}}]},
                    ]
                )
            return {
                "choices": [{"message": {"content": "Offline ok"}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 2, "total_tokens": 7},
            }

    monkeypatch.setitem(sys.modules, "llama_cpp", SimpleNamespace(Llama=FakeLlama))

    adapter = LocalProviderAdapter()
    deltas: list[str] = []

    async def _on_delta(text: str | None, _usage) -> None:
        if text:
            deltas.append(text)

    async with httpx.AsyncClient() as client:
        res = await adapter.stream_chat(
            client,
            "",
            ProviderChatRequest(
                model="qwen3-0.6b",
                messages=[],
                model_path=str(gguf_file),
                context_length=4096,
            ),
            _on_delta,
        )

    assert res.content == "Offline ok"
    assert deltas == ["Offline ", "ok"]


@pytest.mark.anyio
async def test_agent_runner_and_runtime_manager_execute_local_chat_end_to_end(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Regression test: RuntimeManager -> AgentRunner -> YcwProviderChatModel -> LocalProviderAdapter."""
    from ycw_runtime.protocol.ndjson import NdjsonTransport
    from ycw_runtime.runtime.manager import RuntimeManager

    gguf_file = tmp_path / "Qwen3-0.6B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")

    class FakeLlama:
        def __init__(
            self,
            model_path: str,
            n_ctx: int = 4096,
            n_threads: int | None = None,
            verbose: bool = False,
            **_kwargs,
        ):
            self.model_path = model_path
            self.n_ctx = n_ctx
            self.n_threads = n_threads

        def create_chat_completion(self, **kwargs):
            if kwargs.get("stream"):
                return iter(
                    [
                        {"choices": [{"delta": {"role": "assistant"}}]},
                        {"choices": [{"delta": {"content": "Hi "}}]},
                        {"choices": [{"delta": {"content": "from Qwen3"}}]},
                        # Final usage-only chunk with empty choices[] must not raise IndexError
                        {
                            "choices": [],
                            "usage": {
                                "prompt_tokens": 10,
                                "completion_tokens": 3,
                                "total_tokens": 13,
                            },
                        },
                    ]
                )
            return {"choices": [{"message": {"content": "Hi from Qwen3"}}]}

    monkeypatch.setitem(sys.modules, "llama_cpp", SimpleNamespace(Llama=FakeLlama))

    emitted: list[dict] = []

    class CaptureTransport(NdjsonTransport):
        async def emit(self, msg_type, request_id, correlation_id, payload):
            emitted.append(
                {
                    "type": msg_type,
                    "requestId": request_id,
                    "correlationId": correlation_id,
                    "payload": payload,
                }
            )

    manager = RuntimeManager(transport=CaptureTransport())
    try:
        envelope = {
            "protocolVersion": "1.0",
            "type": "chat_request",
            "requestId": "req_local_1",
            "correlationId": "corr_local_1",
            "timestamp": "2026-12-05T00:00:00Z",
            "payload": {
                "provider": "local",
                "model": "qwen3-0.6b",
                "apiKey": "",
                "modelPath": str(gguf_file),
                "userMessage": "Hello Qwen3",
                "history": [{"role": "user", "content": "Hello Qwen3"}],
                "agent": _sample_agent(),
                "stream": True,
                "temperature": 0.6,
                "maxTokens": 256,
                "topP": 0.85,
                "topK": 20,
                "repeatPenalty": 1.1,
                "contextLength": 4096,
            },
        }
        await manager._dispatch_raw_line(json.dumps(envelope))
        task = manager._active_tasks.get("req_local_1")
        if task is not None:
            await task

        types = [e["type"] for e in emitted]
        assert "error" not in types, f"Unexpected error frames: {emitted}"
        assert "chat_delta" in types
        assert "chat_complete" in types
        complete = next(e for e in emitted if e["type"] == "chat_complete")
        assert complete["payload"]["content"] == "Hi from Qwen3"
        assert complete["payload"]["model"] == "qwen3-0.6b"
        assert complete["payload"]["usage"]["totalTokens"] == 13
    finally:
        await manager.shutdown()


@pytest.mark.anyio
async def test_runtime_manager_reports_local_runtime_missing_not_internal_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from ycw_runtime.protocol.ndjson import NdjsonTransport
    from ycw_runtime.providers import local as local_mod
    from ycw_runtime.runtime.manager import RuntimeManager

    gguf_file = tmp_path / "Qwen3-1.7B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")
    monkeypatch.setattr(local_mod, "_has_llama_cpp", lambda: False)

    emitted: list[dict] = []

    class CaptureTransport(NdjsonTransport):
        async def emit(self, msg_type, request_id, correlation_id, payload):
            emitted.append({"type": msg_type, "payload": payload})

    manager = RuntimeManager(transport=CaptureTransport())
    try:
        envelope = {
            "protocolVersion": "1.0",
            "type": "chat_request",
            "requestId": "req_local_missing",
            "correlationId": "corr_local_missing",
            "timestamp": "2026-12-05T00:00:00Z",
            "payload": {
                "provider": "local",
                "model": "qwen3-1.7b",
                "apiKey": "",
                "modelPath": str(gguf_file),
                "userMessage": "Hello",
                "history": [{"role": "user", "content": "Hello"}],
                "agent": _sample_agent(),
                "stream": True,
            },
        }
        await manager._dispatch_raw_line(json.dumps(envelope))
        task = manager._active_tasks.get("req_local_missing")
        if task is not None:
            await task

        assert len(emitted) == 1
        assert emitted[0]["type"] == "error"
        assert emitted[0]["payload"]["code"] == "local_runtime_missing"
        assert emitted[0]["payload"]["httpStatus"] == 503
    finally:
        await manager.shutdown()


@pytest.mark.anyio
async def test_local_http_endpoint_maps_http_errors_cleanly() -> None:
    def _handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            500,
            json={"error": {"message": "Local server out of memory"}},
        )

    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as client:
        with pytest.raises(ProviderError) as exc_info:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="qwen3-0.6b",
                    messages=[],
                    base_url="http://127.0.0.1:18080",
                ),
                stream=True,
            )
    assert exc_info.value.code == "model_generation_failed"
    assert "Local server out of memory" in exc_info.value.message


@pytest.mark.anyio
async def test_local_provider_surfaces_illegal_instruction_on_backend_init_and_model_load(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gguf_file = tmp_path / "Qwen3-0.6B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")

    def _raise_illegal_instruction() -> None:
        raise OSError(22, "Windows Error 0xc000001d", None, -1073741795, None)

    monkeypatch.setitem(
        sys.modules,
        "llama_cpp",
        SimpleNamespace(llama_backend_init=_raise_illegal_instruction),
    )

    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        conn = await adapter.test_connection(client, "")
        assert conn["success"] is False
        assert "0xc000001d" in conn["errorMessage"]

        with pytest.raises(ProviderError) as init_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="qwen3-0.6b",
                    messages=[],
                    model_path=str(gguf_file),
                ),
            )
    assert init_exc.value.code == "local_runtime_incompatible"
    assert init_exc.value.http_status == 503
    assert "0xc000001d" in init_exc.value.message
    assert "0.3.36" in init_exc.value.message

    class FailingLoadLlama:
        def __init__(self, **_kwargs) -> None:
            raise OSError(22, "Windows Error 0xc000001d", None, -1073741795, None)

    monkeypatch.setitem(
        sys.modules,
        "llama_cpp",
        SimpleNamespace(llama_backend_init=lambda: None, Llama=FailingLoadLlama),
    )

    async with httpx.AsyncClient() as client:
        with pytest.raises(ProviderError) as load_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="qwen3-0.6b",
                    messages=[],
                    model_path=str(gguf_file),
                ),
            )
    assert load_exc.value.code == "local_runtime_incompatible"
    assert load_exc.value.http_status == 503
    assert "0xc000001d" in load_exc.value.message


@pytest.mark.anyio
async def test_local_provider_resource_saver_thread_clamp_and_idle_unload(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from ycw_runtime.protocol.ndjson import NdjsonTransport
    from ycw_runtime.runtime.manager import RuntimeManager

    gguf_file = tmp_path / "Qwen3-0.6B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")
    captured_threads: list[int | None] = []

    class FakeLlama:
        def __init__(self, model_path: str, n_ctx: int = 4096, n_threads: int | None = None, **_kw):
            captured_threads.append(n_threads)

        def create_chat_completion(self, **_kwargs):
            return {"choices": [{"message": {"content": "ok"}}]}

    monkeypatch.setitem(sys.modules, "llama_cpp", SimpleNamespace(Llama=FakeLlama))

    emitted: list[dict] = []

    class CaptureTransport(NdjsonTransport):
        async def emit(self, msg_type, request_id, correlation_id, payload):
            emitted.append({"type": msg_type, "payload": payload})

    manager = RuntimeManager(transport=CaptureTransport())
    try:
        chat_env = {
            "protocolVersion": "1.0",
            "type": "chat_request",
            "requestId": "req_rs_1",
            "correlationId": "corr_rs_1",
            "timestamp": "2026-12-08T00:00:00Z",
            "payload": {
                "provider": "local",
                "model": "qwen3-0.6b",
                "apiKey": "",
                "modelPath": str(gguf_file),
                "userMessage": "hi",
                "history": [],
                "agent": _sample_agent(),
                "stream": False,
                "maxLocalThreads": 2,
                "localIdleUnloadSeconds": 30,
            },
        }
        await manager._dispatch_raw_line(json.dumps(chat_env))
        task = manager._active_tasks.get("req_rs_1")
        if task is not None:
            await task

        assert captured_threads == [2]
        local_adapter = manager.router.get("local")
        assert len(local_adapter._loaded_models) == 1
        health_loaded = manager.get_health_payload()["loadedLocalModels"]
        assert len(health_loaded) == 1
        assert health_loaded[0]["contextLength"] == 4096
        assert health_loaded[0]["modelPath"] == str(gguf_file)

        # Idle sweep after TTL expires must unload the model
        unloaded_idle = local_adapter.unload_idle_models(
            now_monotonic=next(iter(local_adapter._last_used_at.values())) + 35.0
        )
        assert unloaded_idle == 1
        assert len(local_adapter._loaded_models) == 0

        # Reload and verify manual local_unload_model NDJSON command
        await manager._dispatch_raw_line(json.dumps({**chat_env, "requestId": "req_rs_2"}))
        task2 = manager._active_tasks.get("req_rs_2")
        if task2 is not None:
            await task2
        assert len(local_adapter._loaded_models) == 1

        unload_env = {
            "protocolVersion": "1.0",
            "type": "local_unload_model",
            "requestId": "req_unload_1",
            "correlationId": "corr_unload_1",
            "timestamp": "2026-12-08T00:00:00Z",
            "payload": {"reason": "test_release"},
        }
        await manager._dispatch_raw_line(json.dumps(unload_env))
        unload_res = next(e for e in emitted if e["type"] == "local_unload_result")
        assert unload_res["payload"]["unloadedCount"] == 1
        assert len(local_adapter._loaded_models) == 0
    finally:
        await manager.shutdown()


@pytest.mark.anyio
async def test_local_provider_retries_llama_context_failure_and_reports_clear_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gguf_file = tmp_path / "Qwen3-0.6B-Q4_K_M.gguf"
    gguf_file.write_bytes(b"GGUF\x03\x00\x00\x00test_weights")

    attempts: list[tuple[int, int | None]] = []

    class FallbackLlama:
        def __init__(self, **kwargs) -> None:
            n_ctx = kwargs.get("n_ctx")
            n_gpu_layers = kwargs.get("n_gpu_layers")
            attempts.append((n_ctx, n_gpu_layers))
            if n_ctx > 2048:
                raise RuntimeError("Failed to create llama_context")

        def create_chat_completion(self, **_kwargs):
            return {
                "choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 2, "completion_tokens": 1, "total_tokens": 3},
            }

    monkeypatch.setitem(
        sys.modules,
        "llama_cpp",
        SimpleNamespace(llama_backend_init=lambda: None, Llama=FallbackLlama),
    )

    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        res = await adapter.generate_chat(
            client,
            "",
            ProviderChatRequest(
                model="qwen3-0.6b",
                messages=[],
                model_path=str(gguf_file),
                context_length=4096,
            ),
            stream=False,
        )
    assert res.content == "ok"
    assert attempts == [(4096, None), (4096, 0), (2048, 0)]

    class AlwaysFailContextLlama:
        def __init__(self, **_kwargs) -> None:
            raise RuntimeError("Failed to create llama_context")

    monkeypatch.setitem(
        sys.modules,
        "llama_cpp",
        SimpleNamespace(llama_backend_init=lambda: None, Llama=AlwaysFailContextLlama),
    )

    adapter2 = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        with pytest.raises(ProviderError) as exc_info:
            await adapter2.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="qwen3-0.6b",
                    messages=[],
                    model_path=str(gguf_file),
                    context_length=4096,
                ),
                stream=False,
            )
    assert exc_info.value.code == "model_generation_failed"
    assert "Failed to create llama_context" in exc_info.value.message
    assert "insufficient RAM/VRAM or context length 4096 too large" in exc_info.value.message


@pytest.mark.anyio
async def test_local_provider_validates_safetensors_and_unsupported_extensions(
    tmp_path: Path,
) -> None:
    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        bad_ext = tmp_path / "weights.bin"
        bad_ext.write_bytes(b"12345678")
        with pytest.raises(ProviderError) as ext_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="custom-bin",
                    messages=[],
                    model_path=str(bad_ext),
                ),
            )
        assert ext_exc.value.code == "invalid_local_model"

        corrupt_st = tmp_path / "corrupt.safetensors"
        corrupt_st.write_bytes(b"NOT_SAFETENSORS")
        with pytest.raises(ProviderError) as st_exc:
            await adapter.generate_chat(
                client,
                "",
                ProviderChatRequest(
                    model="custom-st",
                    messages=[],
                    model_path=str(corrupt_st),
                ),
            )
        assert st_exc.value.code == "invalid_local_model"


@pytest.mark.anyio
async def test_local_provider_loads_and_streams_safetensors_with_mocked_transformers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import struct

    header_bytes = json.dumps({"__metadata__": {"format": "pt"}}).encode("utf-8")
    st_file = tmp_path / "model.safetensors"
    st_file.write_bytes(struct.pack("<Q", len(header_bytes)) + header_bytes)
    (tmp_path / "config.json").write_text('{"model_type": "qwen3"}', encoding="utf-8")

    class FakeTensor:
        def __init__(self, shape: tuple[int, ...]) -> None:
            self.shape = shape

    class FakeInputs(dict):
        def to(self, _device):
            return self

    class FakeTokenizer:
        @classmethod
        def from_pretrained(cls, _model_dir, **_kwargs):
            return cls()

        def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=True):
            return "\n".join(str(m.get("content") or "") for m in messages)

        def __call__(self, _text, **_kwargs):
            return FakeInputs({"input_ids": FakeTensor((1, 4))})

        def decode(self, ids, skip_special_tokens=True):
            return f"Safetensors reply ({len(ids)} tokens)"

    class FakeModel:
        device = "cpu"

        @classmethod
        def from_pretrained(cls, _model_dir, **kwargs):
            assert kwargs.get("use_safetensors") is True
            assert kwargs.get("local_files_only") is True
            return cls()

        def generate(self, **_kwargs):
            return [[10, 11, 12, 13, 14, 15]]

    class _NoGrad:
        def __enter__(self):
            return None

        def __exit__(self, *_args):
            return False

    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        no_grad=lambda: _NoGrad(),
    )
    fake_transformers = SimpleNamespace(
        AutoTokenizer=FakeTokenizer,
        AutoModelForCausalLM=FakeModel,
    )
    monkeypatch.setitem(sys.modules, "safetensors", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "transformers", fake_transformers)

    adapter = LocalProviderAdapter()
    deltas: list[str] = []

    async def _on_delta(text: str | None, _usage) -> None:
        if text:
            deltas.append(text)

    async with httpx.AsyncClient() as client:
        res = await adapter.stream_chat(
            client,
            "",
            ProviderChatRequest(
                model="qwen3-0.6b-st",
                messages=[],
                system_prompt="Be concise",
                model_path=str(st_file),
                context_length=2048,
            ),
            _on_delta,
        )

    assert res.content == "Safetensors reply (2 tokens)"
    assert deltas == ["Safetensors reply (2 tokens)"]
    assert res.usage is not None
    assert res.usage.promptTokens == 4
    assert res.usage.completionTokens == 2
    assert res.usage.totalTokens == 6
    assert len(adapter.get_loaded_models_info()) == 1
    assert adapter.unload_all() == 1


@pytest.mark.anyio
async def test_local_provider_safetensors_token_iterator_streaming(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import queue as py_queue
    import struct

    header_bytes = json.dumps({"__metadata__": {"format": "pt"}}).encode("utf-8")
    st_file = tmp_path / "model.safetensors"
    st_file.write_bytes(struct.pack("<Q", len(header_bytes)) + header_bytes)
    (tmp_path / "config.json").write_text('{"model_type": "qwen3"}', encoding="utf-8")

    class FakeTensor:
        def __init__(self, shape: tuple[int, ...]) -> None:
            self.shape = shape

    class FakeInputs(dict):
        def to(self, _device):
            return self

    class FakeTokenizer:
        pad_token_id = None
        eos_token_id = 151643

        @classmethod
        def from_pretrained(cls, _model_dir, **_kwargs):
            return cls()

        def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=True):
            return "\n".join(str(m.get("content") or "") for m in messages)

        def __call__(self, _text, **_kwargs):
            return FakeInputs({"input_ids": FakeTensor((1, 5))})

        def encode(self, text: str, add_special_tokens=False):
            return text.split()

    class FakeStreamer:
        def __init__(self, _tok, **_kwargs) -> None:
            self._q: py_queue.Queue[str | None] = py_queue.Queue()

        def push(self, piece: str) -> None:
            self._q.put(piece)

        def end(self) -> None:
            self._q.put(None)

        def __iter__(self):
            while True:
                item = self._q.get()
                if item is None:
                    return
                yield item

    class FakeStoppingCriteria:
        pass

    class FakeStoppingCriteriaList(list):
        pass

    class FakeModel:
        device = "cpu"

        @classmethod
        def from_pretrained(cls, _model_dir, *, dtype=None, local_files_only=False, use_safetensors=False, low_cpu_mem_usage=False):
            assert dtype == "auto"
            assert local_files_only is True
            assert use_safetensors is True
            assert low_cpu_mem_usage is True
            return cls()

        def generate(self, **kwargs):
            assert kwargs.get("pad_token_id") == 151643
            streamer = kwargs["streamer"]
            for tok in ("Hello ", "streamed ", "world!"):
                streamer.push(tok)
            streamer.end()

    class _NoGrad:
        def __enter__(self):
            return None

        def __exit__(self, *_args):
            return False

    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        no_grad=lambda: _NoGrad(),
    )
    fake_transformers = SimpleNamespace(
        AutoTokenizer=FakeTokenizer,
        AutoModelForCausalLM=FakeModel,
        TextIteratorStreamer=FakeStreamer,
        StoppingCriteria=FakeStoppingCriteria,
        StoppingCriteriaList=FakeStoppingCriteriaList,
    )
    monkeypatch.setitem(sys.modules, "safetensors", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "transformers", fake_transformers)

    adapter = LocalProviderAdapter()
    deltas: list[str] = []

    async def _on_delta(text: str | None, _usage) -> None:
        if text:
            deltas.append(text)

    async with httpx.AsyncClient() as client:
        res = await adapter.stream_chat(
            client,
            "",
            ProviderChatRequest(
                model="hf--Qwen--Qwen3-0.6B-Base",
                messages=[],
                system_prompt="Be concise",
                model_path=str(st_file),
                context_length=2048,
            ),
            _on_delta,
        )

    assert deltas == ["Hello ", "streamed ", "world!"]
    assert res.content == "Hello streamed world!"
    assert res.usage is not None
    assert res.usage.promptTokens == 5
    assert res.usage.completionTokens == 3
    assert res.usage.totalTokens == 8
    assert adapter.unload_all() == 1


@pytest.mark.anyio
async def test_local_provider_safetensors_strict_chat_template_and_empty_history(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """
    Regression test for Qwen3.5 chat_template ('No user query found in messages.')
    when history is empty or lacks a user message after budget trimming.
    """
    import struct

    from ycw_runtime.orchestration.agent_runner import AgentRunner
    from ycw_runtime.protocol.models import AgentSpec, ChatRequestPayload
    from ycw_runtime.protocol.ndjson import NdjsonTransport
    from ycw_runtime.providers.router import ProviderRouter
    from ycw_runtime.runtime.tool_bridge import ToolBridge

    model_dir = tmp_path / "hf--Qwen--Qwen3.5-0.8B-Base"
    model_dir.mkdir(parents=True, exist_ok=True)
    (model_dir / "config.json").write_text('{"architectures": ["Qwen3_5ForConditionalGeneration"]}')
    st_file = model_dir / "model.safetensors-00001-of-00001.safetensors"
    header = json.dumps({"__metadata__": {"format": "pt"}}).encode("utf-8")
    st_file.write_bytes(struct.pack("<Q", len(header)) + header + b"\x00" * 16)

    seen_template_messages: list[list[dict[str, str]]] = []

    class FakeTensor:
        def __init__(self, shape: tuple[int, ...]) -> None:
            self.shape = shape

        def __getitem__(self, item):
            return self

        def __len__(self) -> int:
            return self.shape[-1]

    class FakeInputs(dict):
        def to(self, _device):
            return self

    class StrictQwen35Tokenizer:
        pad_token_id = 248044
        eos_token_id = 248044

        @classmethod
        def from_pretrained(cls, _model_dir, **_kwargs):
            return cls()

        def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=True):
            seen_template_messages.append([dict(m) for m in messages])
            has_sys_after_first = any(
                i > 0 and m.get("role") == "system" for i, m in enumerate(messages)
            )
            if has_sys_after_first:
                raise RuntimeError("System message must be at the beginning.")
            has_user_query = any(
                m.get("role") == "user"
                and not (
                    str(m.get("content") or "").strip().startswith("<tool_response>")
                    and str(m.get("content") or "").strip().endswith("</tool_response>")
                )
                for m in messages
            )
            if not has_user_query:
                raise RuntimeError("No user query found in messages.")
            return "\n".join(f"{m['role']}:{m['content']}" for m in messages)

        def __call__(self, _text, **_kwargs):
            return FakeInputs({"input_ids": FakeTensor((1, 4))})

        def decode(self, _ids, skip_special_tokens=True):
            return "Hello from Qwen3.5!"

    class FakeModel:
        device = "cpu"

        @classmethod
        def from_pretrained(cls, _model_dir, **_kwargs):
            return cls()

        def generate(self, **kwargs):
            assert "top_p" not in kwargs  # greedy when temperature == 0.0
            assert "top_k" not in kwargs
            return [[1, 2, 3, 4, 10, 11]]

    class _NoGrad:
        def __enter__(self):
            return None

        def __exit__(self, *_args):
            return False

    fake_torch = SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: False),
        no_grad=lambda: _NoGrad(),
    )
    fake_transformers = SimpleNamespace(
        AutoTokenizer=StrictQwen35Tokenizer,
        AutoModelForCausalLM=FakeModel,
    )
    monkeypatch.setitem(sys.modules, "safetensors", SimpleNamespace())
    monkeypatch.setitem(sys.modules, "torch", fake_torch)
    monkeypatch.setitem(sys.modules, "transformers", fake_transformers)

    # 1. Direct adapter call with system-only messages must still inject a user turn
    adapter = LocalProviderAdapter()
    async with httpx.AsyncClient() as client:
        direct_res = await adapter.generate_chat(
            client,
            "",
            ProviderChatRequest(
                model="hf--Qwen--Qwen3.5-0.8B-Base",
                messages=[],
                system_prompt="Be helpful.",
                model_path=str(st_file),
                temperature=0.0,
            ),
            stream=False,
        )
    assert direct_res.content == "Hello from Qwen3.5!"
    assert any(m["role"] == "user" for m in seen_template_messages[-1])

    # 2. AgentRunner call when TS budget manager trimmed history=[] must preserve req.userMessage
    class CaptureTransport(NdjsonTransport):
        async def emit(self, _msg_type, _req_id, _corr_id, _payload):
            return None

    transport = CaptureTransport()
    router = ProviderRouter(adapters=[adapter])
    runner = AgentRunner(router, transport, ToolBridge(transport))
    req = ChatRequestPayload(
        provider="local",
        model="hf--Qwen--Qwen3.5-0.8B-Base",
        modelPath=str(st_file),
        userMessage="What is 2+2?",
        history=[],
        agent=AgentSpec(id="a1", name="Nerune"),
        stream=False,
        temperature=0.0,
    )
    out = await runner.run_chat("req-qwen35-1", "corr-qwen35-1", req)
    await router.aclose()

    assert out["content"] == "Hello from Qwen3.5!"
    assert any(
        m["role"] == "user" and "What is 2+2?" in m["content"]
        for m in seen_template_messages[-1]
    )







