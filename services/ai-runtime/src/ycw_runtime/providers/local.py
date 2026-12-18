from __future__ import annotations

import asyncio
import gc
import inspect
import json
import os
from pathlib import Path
import struct
import threading
import time
from typing import Any

import httpx

from ..logging_setup import ExecutionTrace
from ..protocol.models import TokenUsage
from .base import (
    DeltaCallback,
    ProviderAdapter,
    ProviderChatRequest,
    ProviderChatResponse,
    ProviderError,
    format_attachment_text_context,
    iter_sse_events,
    raise_mapped_http_error,
)

_GGUF_MAGIC = b"GGUF"
_SAFETENSORS_MAX_HEADER_BYTES = 100 * 1024 * 1024  # 100 MB sanity cap
_WIN_ILLEGAL_INSTRUCTION = -1073741795  # 0xC000001D (STATUS_ILLEGAL_INSTRUCTION)


def _normalize_template_messages(
    messages: list[dict[str, str]],
) -> list[dict[str, str]]:
    """
    Normalize messages for strict Jinja chat templates (such as Qwen3.5):
    - Consolidate system messages into one leading system entry at index 0.
    - Guarantee at least one non-tool-response user turn so strict templates
      never fail with 'No user query found in messages.'.
    """
    system_parts: list[str] = []
    other_messages: list[dict[str, str]] = []
    for msg in messages:
        role = str(msg.get("role") or "user").strip().lower()
        content = str(msg.get("content") or "")
        if role == "system":
            if content.strip():
                system_parts.append(content.strip())
        elif role in ("user", "assistant"):
            other_messages.append({"role": role, "content": content})
        else:
            other_messages.append({"role": "user", "content": content})

    normalized: list[dict[str, str]] = []
    if system_parts:
        normalized.append({"role": "system", "content": "\n\n".join(system_parts)})
    normalized.extend(other_messages)

    def _is_real_user_query(m: dict[str, str]) -> bool:
        if m.get("role") != "user":
            return False
        stripped = (m.get("content") or "").strip()
        return not (
            stripped.startswith("<tool_response>")
            and stripped.endswith("</tool_response>")
        )

    if not any(_is_real_user_query(m) for m in normalized):
        normalized.append({"role": "user", "content": "Continue."})
    return normalized


def _format_safetensors_prompt(
    tokenizer: Any,
    messages: list[dict[str, str]],
) -> str:
    """
    Format chat messages with tokenizer.apply_chat_template when available,
    falling back gracefully if a model template rejects system roles or layout.
    """
    normalized = _normalize_template_messages(messages)
    if not hasattr(tokenizer, "apply_chat_template"):
        return (
            "\n".join(f"{m['role']}: {m['content']}" for m in normalized)
            + "\nassistant:"
        )

    try:
        return str(
            tokenizer.apply_chat_template(
                normalized,
                tokenize=False,
                add_generation_prompt=True,
            )
        )
    except Exception:
        if normalized and normalized[0]["role"] == "system" and len(normalized) > 1:
            sys_content = normalized[0]["content"]
            folded = [dict(m) for m in normalized[1:]]
            for m in folded:
                if m["role"] == "user":
                    m["content"] = (
                        f"{sys_content}\n\n{m['content']}".strip()
                        if m["content"].strip()
                        else sys_content
                    )
                    break
            try:
                return str(
                    tokenizer.apply_chat_template(
                        folded,
                        tokenize=False,
                        add_generation_prompt=True,
                    )
                )
            except Exception:
                pass
        return (
            "\n".join(f"{m['role']}: {m['content']}" for m in normalized)
            + "\nassistant:"
        )


def _is_illegal_instruction_error(exc: BaseException) -> bool:
    if getattr(exc, "winerror", None) == _WIN_ILLEGAL_INSTRUCTION:
        return True
    msg = str(exc).lower()
    return "0xc000001d" in msg or str(_WIN_ILLEGAL_INSTRUCTION) in msg


def _is_llama_context_error(exc: BaseException) -> bool:
    return "failed to create llama_context" in str(exc).lower()


def _illegal_instruction_message() -> str:
    return (
        "Local GGUF inference failed with Windows Illegal Instruction (0xc000001d): "
        "the installed llama-cpp-python binary uses CPU instructions (such as AVX-512 or AVX2) "
        "unsupported by this processor. Use a cloud provider, configure an external "
        "YCW_LOCAL_LLM_URL server, or reinstall a compatible llama-cpp-python==0.3.36 CPU wheel."
    )


def _probe_llama_cpp() -> tuple[bool, str | None, str | None]:
    try:
        import llama_cpp  # type: ignore
    except Exception:
        return (
            False,
            "local_runtime_missing",
            "Local GGUF inference engine (llama-cpp-python) is not installed in the Python runtime, and no YCW_LOCAL_LLM_URL server is configured.",
        )

    backend_init = getattr(llama_cpp, "llama_backend_init", None)
    if callable(backend_init):
        try:
            backend_init()
        except Exception as exc:
            if _is_illegal_instruction_error(exc):
                return (
                    False,
                    "local_runtime_incompatible",
                    _illegal_instruction_message(),
                )
            return (
                False,
                "model_generation_failed",
                f"Local GGUF runtime initialization failed: {exc}",
            )

    return (True, None, None)


def _has_llama_cpp() -> bool:
    ok, _code, _msg = _probe_llama_cpp()
    return ok


def _validate_gguf_file(model_path: str) -> Path:
    path = Path(model_path)
    if not path.is_file():
        raise ProviderError(
            "local_model_not_found",
            f"Local model file not found: {model_path}",
            http_status=400,
            retryable=False,
        )
    with path.open("rb") as fh:
        header = fh.read(4)
    if header != _GGUF_MAGIC:
        raise ProviderError(
            "invalid_local_model",
            f"Local model file is not a valid GGUF archive: {path.name}",
            http_status=400,
            retryable=False,
        )
    return path


def _validate_safetensors_file(model_path: str) -> Path:
    path = Path(model_path)
    if not path.is_file():
        raise ProviderError(
            "local_model_not_found",
            f"Local model file not found: {model_path}",
            http_status=400,
            retryable=False,
        )
    try:
        file_size = path.stat().st_size
        with path.open("rb") as fh:
            prefix = fh.read(8)
            if len(prefix) < 8:
                raise ValueError("Truncated safetensors header length")
            (header_len,) = struct.unpack("<Q", prefix)
            if (
                header_len == 0
                or header_len > _SAFETENSORS_MAX_HEADER_BYTES
                or 8 + header_len > file_size
            ):
                raise ValueError(f"Invalid safetensors header length: {header_len}")
            raw_header = fh.read(header_len)
        parsed = json.loads(raw_header.decode("utf-8"))
        if not isinstance(parsed, dict):
            raise ValueError("Safetensors header must be a JSON object")
    except Exception as exc:
        raise ProviderError(
            "invalid_local_model",
            f"Local model file is not a valid safetensors archive: {path.name} ({exc})",
            http_status=400,
            retryable=False,
        ) from exc
    return path


def _validate_local_model_file(model_path: str) -> tuple[Path, str]:
    suffix = Path(model_path).suffix.lower()
    if suffix == ".gguf":
        return _validate_gguf_file(model_path), "gguf"
    if suffix == ".safetensors":
        return _validate_safetensors_file(model_path), "safetensors"
    raise ProviderError(
        "invalid_local_model",
        f"Unsupported local model weight format '{suffix or '<none>'}' for {Path(model_path).name}. Expected .gguf or .safetensors.",
        http_status=400,
        retryable=False,
    )


def _probe_safetensors_runtime() -> tuple[bool, str | None, str | None]:
    missing: list[str] = []
    for pkg in ("safetensors", "torch", "transformers"):
        try:
            __import__(pkg)
        except Exception:
            missing.append(pkg)
    if missing:
        return (
            False,
            "local_runtime_missing",
            (
                f"Local safetensors inference engine ({', '.join(missing)}) is not installed "
                "in the Python runtime, and no YCW_LOCAL_LLM_URL server is configured. "
                "Install it with `setup.bat --with-safetensors` (or `pip install -e ./services/ai-runtime[safetensors]`) "
                "or download a GGUF quantized model instead."
            ),
        )
    return (True, None, None)


class LocalProviderAdapter(ProviderAdapter):
    """
    Offline local inference adapter for downloaded GGUF models (Qwen3-0.6B / Qwen3-1.7B / Qwen3-4B-Instruct-2507).
    Supports:
      1. OpenAI-compatible local server (`base_url` / `YCW_LOCAL_LLM_URL`)
      2. In-process `llama-cpp-python` (`llama_cpp`) GGUF inference when installed
    """

    provider = "local"
    default_base_url = os.environ.get("YCW_LOCAL_LLM_URL", "").strip()

    def __init__(self) -> None:
        self._loaded_models: dict[str, Any] = {}
        self._last_used_at: dict[str, float] = {}
        self._idle_unload_seconds: int = 0
        self._unloaded_count: int = 0

    def set_idle_unload_seconds(self, seconds: int | None) -> None:
        if seconds is None:
            return
        self._idle_unload_seconds = max(0, min(3600, int(seconds)))

    def _release_device_cache(self) -> None:
        gc.collect()
        try:
            import sys

            torch_mod = sys.modules.get("torch")
            if torch_mod is not None:
                cuda = getattr(torch_mod, "cuda", None)
                if cuda is not None and cuda.is_available():
                    cuda.empty_cache()
        except Exception:
            pass

    def unload_all(self) -> int:
        count = len(self._loaded_models)
        if count <= 0:
            return 0
        self._loaded_models.clear()
        self._last_used_at.clear()
        self._unloaded_count += count
        self._release_device_cache()
        return count

    def unload_idle_models(self, now_monotonic: float | None = None) -> int:
        if self._idle_unload_seconds <= 0 or not self._loaded_models:
            return 0
        now = time.monotonic() if now_monotonic is None else now_monotonic
        expired = [
            key
            for key, last_ts in self._last_used_at.items()
            if (now - last_ts) >= self._idle_unload_seconds
        ]
        if not expired:
            return 0
        for key in expired:
            self._loaded_models.pop(key, None)
            self._last_used_at.pop(key, None)
        self._unloaded_count += len(expired)
        self._release_device_cache()
        return len(expired)

    def get_loaded_models_info(
        self, now_monotonic: float | None = None
    ) -> list[dict[str, Any]]:
        if not self._loaded_models:
            return []
        now = time.monotonic() if now_monotonic is None else now_monotonic
        info: list[dict[str, Any]] = []
        for key in self._loaded_models:
            model_path, _, ctx_str = key.rpartition("::")
            try:
                ctx_len = int(ctx_str)
            except ValueError:
                ctx_len = 0
            last_ts = self._last_used_at.get(key, now)
            info.append(
                {
                    "key": key,
                    "modelPath": model_path or key,
                    "contextLength": ctx_len,
                    "idleSeconds": round(max(0.0, now - last_ts), 1),
                }
            )
        return info

    def _build_messages(self, req: ProviderChatRequest) -> list[dict[str, str]]:
        messages: list[dict[str, str]] = []
        if req.system_prompt:
            messages.append({"role": "system", "content": req.system_prompt})
        for msg in req.messages:
            if msg.role == "tool":
                messages.append(
                    {
                        "role": "user",
                        "content": f"[Tool Result: {msg.toolName or 'tool'}]\n{msg.content}",
                    }
                )
            else:
                att_text = format_attachment_text_context(
                    msg.attachments, include_binary_notes=True
                )
                combined = "\n\n".join(p for p in [msg.content, att_text] if p)
                messages.append(
                    {
                        "role": "assistant" if msg.role == "assistant" else "user",
                        "content": combined,
                    }
                )
        return messages

    async def test_connection(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        *,
        base_url: str | None = None,
        timeout_sec: float = 15.0,
    ) -> dict[str, Any]:
        endpoint = (base_url or self.default_base_url).rstrip("/")
        if endpoint:
            try:
                res = await client.get(f"{endpoint}/v1/models", timeout=timeout_sec)
                if res.is_success:
                    return {
                        "success": True,
                        "availableModels": [
                            "qwen3-0.6b",
                            "qwen3-0.6b-base",
                            "qwen3-1.7b",
                            "qwen3-4b-instruct-2507",
                        ],
                    }
                return {
                    "success": False,
                    "errorMessage": f"Local inference server returned HTTP {res.status_code}",
                }
            except Exception as exc:
                return {
                    "success": False,
                    "errorMessage": f"Local inference server unreachable: {exc}",
                }

        ok, err_code, err_msg = _probe_llama_cpp()
        if not ok:
            st_ok, _, _ = _probe_safetensors_runtime()
            if err_code == "local_runtime_incompatible" and err_msg:
                return {
                    "success": False,
                    "errorMessage": err_msg,
                }
            if not st_ok:
                return {
                    "success": False,
                    "errorMessage": err_msg
                    or "No local inference backend (llama-cpp-python or safetensors/torch) is installed, and YCW_LOCAL_LLM_URL is not configured.",
                }

        return {
            "success": True,
            "availableModels": [
                "qwen3-0.6b",
                "qwen3-0.6b-base",
                "qwen3-1.7b",
                "qwen3-4b-instruct-2507",
            ],
        }

    def _get_or_load_llama(
        self,
        model_path: Path,
        context_length: int,
        max_local_threads: int | None = None,
    ) -> Any:
        key = f"{model_path}::{context_length}"
        if key in self._loaded_models:
            self._last_used_at[key] = time.monotonic()
            return self._loaded_models[key]
        from llama_cpp import Llama  # type: ignore

        default_threads = max(1, min(8, (os.cpu_count() or 4) // 2 or 2))
        n_threads = (
            max(1, min(16, int(max_local_threads)))
            if max_local_threads is not None
            else min(default_threads, 8)
        )
        # Keep at most 1 model loaded in memory to protect desktop RAM; unload
        # before allocating the new model/context so peak memory stays bounded.
        if self._loaded_models:
            self.unload_all()

        try:
            llm = Llama(
                model_path=str(model_path),
                n_ctx=context_length,
                n_threads=n_threads,
                verbose=False,
            )
        except Exception as exc:
            if not _is_llama_context_error(exc):
                raise
            # Retry with CPU-only (n_gpu_layers=0) and progressively smaller
            # context lengths in case KV-cache or VRAM allocation failed.
            fallback_attempts: list[tuple[int, int]] = [(context_length, 0)]
            for candidate_ctx in (2048, 1024, 512):
                if candidate_ctx < context_length:
                    fallback_attempts.append((candidate_ctx, 0))

            llm = None
            last_exc: Exception = exc
            for ctx_try, gpu_layers in fallback_attempts:
                gc.collect()
                try:
                    llm = Llama(
                        model_path=str(model_path),
                        n_ctx=ctx_try,
                        n_threads=n_threads,
                        n_gpu_layers=gpu_layers,
                        verbose=False,
                    )
                    break
                except Exception as retry_exc:
                    last_exc = retry_exc
                    if not _is_llama_context_error(retry_exc):
                        raise
            if llm is None:
                raise RuntimeError(
                    f"{last_exc} (insufficient RAM/VRAM or context length {context_length} too large; "
                    "try lowering context length in Settings or closing other memory-heavy apps)"
                ) from last_exc

        self._loaded_models[key] = llm
        self._last_used_at[key] = time.monotonic()
        return llm

    async def _run_llama_cpp(
        self,
        req: ProviderChatRequest,
        model_path: Path,
        *,
        stream: bool,
        on_delta: DeltaCallback | None,
    ) -> ProviderChatResponse:
        messages = self._build_messages(req)
        n_ctx = req.context_length or 4096
        temperature = req.temperature if req.temperature is not None else 0.7
        max_tokens = req.max_tokens or 1024
        top_p = req.top_p if req.top_p is not None else 0.85
        top_k = req.top_k if req.top_k is not None else 20
        repeat_penalty = req.repeat_penalty if req.repeat_penalty is not None else 1.1
        use_stream = bool(stream and on_delta is not None)

        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        cancel_event = threading.Event()
        trace = ExecutionTrace(
            "LocalProvider",
            system="PY-AIRuntime",
            request_id=req.request_id,
            correlation_id=req.correlation_id,
        )

        def _worker() -> None:
            try:
                cache_key = f"{model_path}::{n_ctx}"
                cache_hit = cache_key in self._loaded_models
                llm = self._get_or_load_llama(
                    model_path, n_ctx, req.max_local_threads
                )
                trace.step(
                    "load_model",
                    service="LocalProvider.llama_cpp",
                    output_data={
                        "model": req.model,
                        "cacheHit": cache_hit,
                        "contextLength": n_ctx,
                    },
                )
                if use_stream:
                    gen_start = time.perf_counter()
                    first_token_logged = False
                    token_stream = llm.create_chat_completion(
                        messages=messages,
                        temperature=temperature,
                        max_tokens=max_tokens,
                        top_p=top_p,
                        top_k=top_k,
                        repeat_penalty=repeat_penalty,
                        stream=True,
                    )
                    full_text: list[str] = []
                    usage_obj: TokenUsage | None = None
                    finish_reason = "stop"
                    for chunk in token_stream:
                        if cancel_event.is_set():
                            finish_reason = "cancelled"
                            break
                        if not isinstance(chunk, dict):
                            continue
                        u = chunk.get("usage")
                        if isinstance(u, dict):
                            usage_obj = TokenUsage(
                                promptTokens=u.get("prompt_tokens"),
                                completionTokens=u.get("completion_tokens"),
                                totalTokens=u.get("total_tokens"),
                            )
                        choices = chunk.get("choices") or []
                        first_choice = (
                            choices[0] if choices and isinstance(choices[0], dict) else {}
                        )
                        if first_choice.get("finish_reason"):
                            finish_reason = str(first_choice["finish_reason"])
                        delta_obj = first_choice.get("delta") or {}
                        delta_text = (
                            delta_obj.get("content")
                            if isinstance(delta_obj, dict)
                            else None
                        )
                        if isinstance(delta_text, str) and delta_text:
                            if not first_token_logged:
                                first_token_logged = True
                                trace.step(
                                    "first_token",
                                    service="LocalProvider.llama_cpp",
                                    output_data={
                                        "ttftMs": round((time.perf_counter() - gen_start) * 1000.0)
                                    },
                                )
                            full_text.append(delta_text)
                            loop.call_soon_threadsafe(
                                queue.put_nowait, ("delta", delta_text)
                            )
                    full_text_str = "".join(full_text)
                    if usage_obj is None:
                        try:
                            prompt_str = "\n".join(
                                str(m.get("content") or "") for m in messages
                            )
                            if hasattr(llm, "tokenize"):
                                p_tok = len(llm.tokenize(prompt_str.encode("utf-8")))
                                c_tok = len(llm.tokenize(full_text_str.encode("utf-8")))
                            else:
                                p_tok = max(1, len(prompt_str) // 4) if prompt_str else 0
                                c_tok = max(1, len(full_text_str) // 4) if full_text_str else 0
                            usage_obj = TokenUsage(
                                promptTokens=p_tok,
                                completionTokens=c_tok,
                                totalTokens=p_tok + c_tok,
                            )
                        except Exception:
                            pass
                    gen_sec = max(0.001, time.perf_counter() - gen_start)
                    c_count = usage_obj.completionTokens if usage_obj else 0
                    trace.step(
                        "generation_completed",
                        service="LocalProvider.llama_cpp",
                        duration_ms=gen_sec * 1000.0,
                        output_data={
                            "completionTokens": c_count,
                            "tokPerSec": round((c_count or 0) / gen_sec, 1),
                            "finish": finish_reason,
                        },
                    )
                    loop.call_soon_threadsafe(
                        queue.put_nowait,
                        (
                            "done",
                            {
                                "content": full_text_str,
                                "finish_reason": finish_reason,
                                "usage": usage_obj,
                            },
                        ),
                    )
                else:
                    gen_start = time.perf_counter()
                    res = llm.create_chat_completion(
                        messages=messages,
                        temperature=temperature,
                        max_tokens=max_tokens,
                        top_p=top_p,
                        top_k=top_k,
                        repeat_penalty=repeat_penalty,
                        stream=False,
                    )
                    choices = res.get("choices") or []
                    first_choice = (
                        choices[0] if choices and isinstance(choices[0], dict) else {}
                    )
                    msg_obj = first_choice.get("message") or {}
                    content = (
                        msg_obj.get("content", "")
                        if isinstance(msg_obj, dict)
                        else ""
                    )
                    usage_raw = res.get("usage") or {}
                    usage_obj = (
                        TokenUsage(
                            promptTokens=usage_raw.get("prompt_tokens"),
                            completionTokens=usage_raw.get("completion_tokens"),
                            totalTokens=usage_raw.get("total_tokens"),
                        )
                        if isinstance(usage_raw, dict) and usage_raw
                        else None
                    )
                    if usage_obj is None:
                        try:
                            prompt_str = "\n".join(
                                str(m.get("content") or "") for m in messages
                            )
                            if hasattr(llm, "tokenize"):
                                p_tok = len(llm.tokenize(prompt_str.encode("utf-8")))
                                c_tok = len(llm.tokenize(str(content).encode("utf-8")))
                            else:
                                p_tok = max(1, len(prompt_str) // 4) if prompt_str else 0
                                c_tok = max(1, len(str(content)) // 4) if content else 0
                            usage_obj = TokenUsage(
                                promptTokens=p_tok,
                                completionTokens=c_tok,
                                totalTokens=p_tok + c_tok,
                            )
                        except Exception:
                            pass
                    gen_sec = max(0.001, time.perf_counter() - gen_start)
                    c_count = usage_obj.completionTokens if usage_obj else 0
                    trace.step(
                        "generation_completed",
                        service="LocalProvider.llama_cpp",
                        duration_ms=gen_sec * 1000.0,
                        output_data={
                            "completionTokens": c_count,
                            "tokPerSec": round((c_count or 0) / gen_sec, 1),
                            "finish": first_choice.get("finish_reason") or "stop",
                        },
                    )
                    loop.call_soon_threadsafe(
                        queue.put_nowait,
                        (
                            "done",
                            {
                                "content": content,
                                "finish_reason": first_choice.get("finish_reason")
                                or "stop",
                                "usage": usage_obj,
                            },
                        ),
                    )
            except Exception as exc:
                loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

        worker_task = asyncio.create_task(asyncio.to_thread(_worker))
        content = ""
        finish_reason = "stop"
        usage: TokenUsage | None = None
        try:
            while True:
                kind, payload = await queue.get()
                if kind == "delta" and on_delta is not None:
                    await on_delta(payload, None)
                elif kind == "done":
                    content = str(payload.get("content") or "")
                    finish_reason = str(payload.get("finish_reason") or "stop")
                    usage = payload.get("usage")
                    break
                elif kind == "error":
                    await worker_task
                    if isinstance(payload, BaseException) and _is_illegal_instruction_error(
                        payload
                    ):
                        raise ProviderError(
                            "local_runtime_incompatible",
                            _illegal_instruction_message(),
                            http_status=503,
                            retryable=False,
                        )
                    raise ProviderError(
                        "model_generation_failed",
                        f"Local GGUF inference failed: {payload}",
                        http_status=500,
                        retryable=False,
                    )
        except asyncio.CancelledError:
            cancel_event.set()
            raise
        await worker_task
        return ProviderChatResponse(
            content=content,
            model=req.model,
            finish_reason=finish_reason,
            usage=usage,
        )

    async def _run_http_endpoint(
        self,
        client: httpx.AsyncClient,
        endpoint: str,
        req: ProviderChatRequest,
        *,
        stream: bool,
        on_delta: DeltaCallback | None = None,
    ) -> ProviderChatResponse:
        payload: dict[str, Any] = {
            "model": req.model,
            "messages": self._build_messages(req),
            "temperature": req.temperature if req.temperature is not None else 0.7,
            "stream": stream,
        }
        if req.max_tokens is not None:
            payload["max_tokens"] = req.max_tokens
        if req.top_p is not None:
            payload["top_p"] = req.top_p
        if req.top_k is not None:
            payload["top_k"] = req.top_k
        if req.repeat_penalty is not None:
            payload["repeat_penalty"] = req.repeat_penalty

        if not stream:
            res = await client.post(
                f"{endpoint}/v1/chat/completions",
                headers={"Content-Type": "application/json"},
                json=payload,
                timeout=req.timeout_sec,
            )
            if not res.is_success:
                raise_mapped_http_error("Local Runtime", res.status_code, res.text, ())
            data = res.json()
            choice = (data.get("choices") or [{}])[0]
            usage_raw = data.get("usage") or {}
            return ProviderChatResponse(
                content=str((choice.get("message") or {}).get("content") or ""),
                model=req.model,
                finish_reason=choice.get("finish_reason") or "stop",
                usage=(
                    TokenUsage(
                        promptTokens=usage_raw.get("prompt_tokens"),
                        completionTokens=usage_raw.get("completion_tokens"),
                        totalTokens=usage_raw.get("total_tokens"),
                    )
                    if usage_raw
                    else None
                ),
            )

        async with client.stream(
            "POST",
            f"{endpoint}/v1/chat/completions",
            headers={"Content-Type": "application/json"},
            json=payload,
            timeout=req.timeout_sec,
        ) as res:
            if not res.is_success:
                body = (await res.aread()).decode("utf-8", errors="replace")
                raise_mapped_http_error("Local Runtime", res.status_code, body, ())

            content_parts: list[str] = []
            usage: TokenUsage | None = None
            finish_reason = "stop"
            async for _event, data_raw in iter_sse_events(res):
                if data_raw == "[DONE]":
                    continue
                try:
                    data = json.loads(data_raw)
                except Exception:
                    continue
                if data.get("usage"):
                    u = data["usage"]
                    usage = TokenUsage(
                        promptTokens=u.get("prompt_tokens"),
                        completionTokens=u.get("completion_tokens"),
                        totalTokens=u.get("total_tokens"),
                    )
                choice = (data.get("choices") or [{}])[0]
                if choice.get("finish_reason"):
                    finish_reason = str(choice["finish_reason"])
                text = (choice.get("delta") or {}).get("content")
                if isinstance(text, str) and text:
                    content_parts.append(text)
                    if on_delta is not None:
                        await on_delta(text, None)
            return ProviderChatResponse(
                content="".join(content_parts),
                model=req.model,
                finish_reason=finish_reason,
                usage=usage,
            )

    def _get_or_load_safetensors(
        self,
        model_path: Path,
        context_length: int,
    ) -> tuple[Any, Any]:
        key = f"{model_path}::{context_length}"
        if key in self._loaded_models:
            self._last_used_at[key] = time.monotonic()
            return self._loaded_models[key]

        import torch  # type: ignore
        from transformers import AutoModelForCausalLM, AutoTokenizer  # type: ignore

        if self._loaded_models:
            self.unload_all()

        model_dir_path = model_path.parent
        if not (model_dir_path / "config.json").is_file():
            raise ProviderError(
                "local_model_config_missing",
                f"Missing config.json beside {model_path.name}. Please re-download this safetensors model from Model Manager so its config & tokenizer files are fetched.",
                http_status=400,
                retryable=False,
            )

        model_dir = str(model_dir_path)
        tokenizer = AutoTokenizer.from_pretrained(model_dir, local_files_only=True)
        load_kwargs: dict[str, Any] = {
            "local_files_only": True,
            "use_safetensors": True,
        }
        try:
            sig = inspect.signature(AutoModelForCausalLM.from_pretrained)
            if "dtype" in sig.parameters:
                load_kwargs["dtype"] = "auto"
            else:
                load_kwargs["torch_dtype"] = "auto"
            if "low_cpu_mem_usage" in sig.parameters:
                load_kwargs["low_cpu_mem_usage"] = True
        except Exception:
            load_kwargs["torch_dtype"] = "auto"
        has_cuda = bool(getattr(torch, "cuda", None) and torch.cuda.is_available())
        if has_cuda:
            try:
                __import__("accelerate")
                load_kwargs["device_map"] = "auto"
            except Exception:
                pass
        model = AutoModelForCausalLM.from_pretrained(model_dir, **load_kwargs)
        if has_cuda and "device_map" not in load_kwargs and hasattr(model, "to"):
            model = model.to("cuda")
        bundle = (tokenizer, model)
        self._loaded_models[key] = bundle
        self._last_used_at[key] = time.monotonic()
        return bundle

    async def _run_safetensors(
        self,
        req: ProviderChatRequest,
        model_path: Path,
        *,
        stream: bool,
        on_delta: DeltaCallback | None,
    ) -> ProviderChatResponse:
        messages = self._build_messages(req)
        n_ctx = req.context_length or 4096
        temperature = req.temperature if req.temperature is not None else 0.7
        max_tokens = req.max_tokens or 1024
        top_p = req.top_p if req.top_p is not None else 0.85
        top_k = req.top_k if req.top_k is not None else 20
        repeat_penalty = req.repeat_penalty if req.repeat_penalty is not None else 1.1
        use_stream = bool(stream and on_delta is not None)

        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        cancel_event = threading.Event()
        trace = ExecutionTrace(
            "LocalProvider",
            system="PY-AIRuntime",
            request_id=req.request_id,
            correlation_id=req.correlation_id,
        )

        def _worker() -> None:
            try:
                import torch  # type: ignore
                import transformers  # type: ignore

                cache_key = f"{model_path}::{n_ctx}"
                cache_hit = cache_key in self._loaded_models
                tokenizer, model = self._get_or_load_safetensors(model_path, n_ctx)
                device = getattr(model, "device", None)
                trace.step(
                    "load_model",
                    service="LocalProvider.safetensors",
                    output_data={
                        "model": req.model,
                        "cacheHit": cache_hit,
                        "device": str(device or "cpu"),
                        "contextLength": n_ctx,
                    },
                )
                prompt_text = _format_safetensors_prompt(tokenizer, messages)

                inputs = tokenizer(
                    prompt_text,
                    return_tensors="pt",
                    truncation=True,
                    max_length=n_ctx,
                )
                if device is not None and hasattr(inputs, "to"):
                    inputs = inputs.to(device)

                gen_kwargs: dict[str, Any] = {
                    "max_new_tokens": max_tokens,
                    "do_sample": temperature > 0,
                    "repetition_penalty": repeat_penalty,
                }
                if temperature > 0:
                    gen_kwargs["temperature"] = temperature
                    gen_kwargs["top_p"] = top_p
                    gen_kwargs["top_k"] = top_k
                pad_id = getattr(tokenizer, "pad_token_id", None)
                if pad_id is None:
                    pad_id = getattr(tokenizer, "eos_token_id", None)
                if pad_id is not None:
                    gen_kwargs["pad_token_id"] = pad_id

                stopping_cls = getattr(transformers, "StoppingCriteria", None)
                stopping_list_cls = getattr(transformers, "StoppingCriteriaList", None)
                if stopping_cls is not None and stopping_list_cls is not None:
                    class _CancelStopping(stopping_cls):  # type: ignore[misc,valid-type]
                        def __call__(self, *_args: Any, **_kw: Any) -> bool:
                            return cancel_event.is_set()

                    gen_kwargs["stopping_criteria"] = stopping_list_cls(
                        [_CancelStopping()]
                    )

                streamer_cls = (
                    getattr(transformers, "TextIteratorStreamer", None)
                    if use_stream
                    else None
                )
                prompt_len = int(inputs["input_ids"].shape[-1])
                trace.step(
                    "tokenize_prompt",
                    service="LocalProvider.safetensors",
                    output_data={
                        "promptTokens": prompt_len,
                        "promptChars": len(prompt_text),
                    },
                )

                if streamer_cls is not None:
                    streamer = streamer_cls(
                        tokenizer, skip_prompt=True, skip_special_tokens=True
                    )
                    gen_kwargs["streamer"] = streamer
                    gen_error: list[BaseException] = []
                    gen_start = time.perf_counter()
                    first_token_logged = False

                    def _run_generate() -> None:
                        try:
                            with torch.no_grad():
                                model.generate(**inputs, **gen_kwargs)
                        except Exception as exc:  # pragma: no cover - defensive
                            gen_error.append(exc)
                            try:
                                streamer.end()
                            except Exception:
                                pass

                    gen_thread = threading.Thread(target=_run_generate, daemon=True)
                    gen_thread.start()

                    chunks: list[str] = []
                    for piece in streamer:
                        if cancel_event.is_set():
                            break
                        if piece:
                            if not first_token_logged:
                                first_token_logged = True
                                trace.step(
                                    "first_token",
                                    service="LocalProvider.safetensors",
                                    output_data={
                                        "ttftMs": round((time.perf_counter() - gen_start) * 1000.0)
                                    },
                                )
                            chunks.append(piece)
                            loop.call_soon_threadsafe(
                                queue.put_nowait, ("delta", piece)
                            )
                    gen_thread.join()
                    if gen_error:
                        raise gen_error[0]

                    full_text = "".join(chunks)
                    finish_reason = "cancelled" if cancel_event.is_set() else "stop"
                    c_tok = 0
                    if full_text and hasattr(tokenizer, "encode"):
                        try:
                            c_tok = len(
                                tokenizer.encode(full_text, add_special_tokens=False)
                            )
                        except Exception:
                            c_tok = max(1, len(full_text) // 4)
                    elif full_text:
                        c_tok = max(1, len(full_text) // 4)

                    gen_sec = max(0.001, time.perf_counter() - gen_start)
                    trace.step(
                        "generation_completed",
                        service="LocalProvider.safetensors",
                        duration_ms=gen_sec * 1000.0,
                        output_data={
                            "completionTokens": c_tok,
                            "tokPerSec": round(c_tok / gen_sec, 1),
                            "finish": finish_reason,
                        },
                    )
                    usage = TokenUsage(
                        promptTokens=prompt_len,
                        completionTokens=c_tok,
                        totalTokens=prompt_len + c_tok,
                    )
                    loop.call_soon_threadsafe(
                        queue.put_nowait,
                        (
                            "done",
                            {
                                "content": full_text,
                                "finish_reason": finish_reason,
                                "usage": usage,
                            },
                        ),
                    )
                    return

                gen_start = time.perf_counter()
                with torch.no_grad():
                    output_ids = model.generate(**inputs, **gen_kwargs)

                generated_ids = output_ids[0][prompt_len:]
                text = str(tokenizer.decode(generated_ids, skip_special_tokens=True))
                c_tok = int(len(generated_ids))
                gen_sec = max(0.001, time.perf_counter() - gen_start)
                trace.step(
                    "generation_completed",
                    service="LocalProvider.safetensors",
                    duration_ms=gen_sec * 1000.0,
                    output_data={
                        "completionTokens": c_tok,
                        "tokPerSec": round(c_tok / gen_sec, 1),
                        "finish": "cancelled" if cancel_event.is_set() else "stop",
                    },
                )
                usage = TokenUsage(
                    promptTokens=prompt_len,
                    completionTokens=c_tok,
                    totalTokens=prompt_len + c_tok,
                )
                if use_stream and text and not cancel_event.is_set():
                    loop.call_soon_threadsafe(queue.put_nowait, ("delta", text))
                loop.call_soon_threadsafe(
                    queue.put_nowait,
                    (
                        "done",
                        {
                            "content": text,
                            "finish_reason": "cancelled"
                            if cancel_event.is_set()
                            else "stop",
                            "usage": usage,
                        },
                    ),
                )
            except Exception as exc:
                loop.call_soon_threadsafe(queue.put_nowait, ("error", exc))

        worker_task = asyncio.create_task(asyncio.to_thread(_worker))
        content = ""
        finish_reason = "stop"
        usage: TokenUsage | None = None
        try:
            while True:
                kind, payload = await queue.get()
                if kind == "delta" and on_delta is not None:
                    await on_delta(payload, None)
                elif kind == "done":
                    content = str(payload.get("content") or "")
                    finish_reason = str(payload.get("finish_reason") or "stop")
                    usage = payload.get("usage")
                    break
                elif kind == "error":
                    await worker_task
                    if isinstance(payload, ProviderError):
                        raise payload
                    raise ProviderError(
                        "model_generation_failed",
                        f"Local safetensors inference failed: {payload}",
                        http_status=500,
                        retryable=False,
                    )
        except asyncio.CancelledError:
            cancel_event.set()
            raise
        await worker_task
        return ProviderChatResponse(
            content=content,
            model=req.model,
            finish_reason=finish_reason,
            usage=usage,
        )

    async def generate_chat(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        req: ProviderChatRequest,
        *,
        stream: bool = False,
        on_delta: DeltaCallback | None = None,
    ) -> ProviderChatResponse:
        endpoint = (req.base_url or self.default_base_url).rstrip("/")
        if endpoint:
            return await self._run_http_endpoint(
                client, endpoint, req, stream=stream, on_delta=on_delta
            )

        if not req.model_path:
            raise ProviderError(
                "local_model_not_found",
                f"Local model '{req.model}' is not downloaded yet. Open Model Manager to download it.",
                http_status=400,
                retryable=False,
            )

        model_path, weight_format = _validate_local_model_file(req.model_path)
        if weight_format == "safetensors":
            ok, err_code, err_msg = _probe_safetensors_runtime()
            if not ok and err_code and err_msg:
                raise ProviderError(
                    err_code,
                    err_msg,
                    http_status=503,
                    retryable=False,
                )
            return await self._run_safetensors(
                req, model_path, stream=stream, on_delta=on_delta
            )

        if not _has_llama_cpp():
            ok, err_code, err_msg = _probe_llama_cpp()
            if not ok and err_code and err_msg:
                raise ProviderError(
                    err_code,
                    err_msg,
                    http_status=503,
                    retryable=False,
                )
            raise ProviderError(
                "local_runtime_missing",
                "Local GGUF inference engine (llama-cpp-python) is not installed in the Python runtime, and no YCW_LOCAL_LLM_URL server is configured.",
                http_status=503,
                retryable=False,
            )
        return await self._run_llama_cpp(
            req, model_path, stream=stream, on_delta=on_delta
        )

    async def stream_chat(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        req: ProviderChatRequest,
        on_delta: DeltaCallback,
    ) -> ProviderChatResponse:
        return await self.generate_chat(
            client, api_key, req, stream=True, on_delta=on_delta
        )
