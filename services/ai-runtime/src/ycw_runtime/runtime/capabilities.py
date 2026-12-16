from __future__ import annotations

import importlib.util
from functools import lru_cache
from typing import Any

from ..compute.backend import get_compute_backend


def _has_module(module_name: str) -> bool:
    try:
        return importlib.util.find_spec(module_name) is not None
    except Exception:
        return False


@lru_cache(maxsize=1)
def get_dependency_matrix() -> dict[str, Any]:
    """
    Lightweight, side-effect-free probe of core and optional sidecar capabilities.
    Uses `importlib.util.find_spec` so missing or incompatible optional wheels
    never crash startup or `--health-check`.
    """
    core_modules = {
        "pydantic": _has_module("pydantic"),
        "httpx": _has_module("httpx"),
        "langchain_core": _has_module("langchain_core"),
        "langchain": _has_module("langchain"),
        "langgraph": _has_module("langgraph"),
        "tenacity": _has_module("tenacity"),
        "orjson": _has_module("orjson"),
    }

    has_numpy = _has_module("numpy")
    has_pillow = _has_module("PIL")
    has_onnxruntime = _has_module("onnxruntime")
    has_llama_cpp = _has_module("llama_cpp")
    has_safetensors = _has_module("safetensors")
    has_transformers = _has_module("transformers")
    has_torch = _has_module("torch")
    has_accelerate = _has_module("accelerate")
    has_psutil = _has_module("psutil")

    vision_ready = has_numpy and has_pillow and has_onnxruntime
    local_gguf_ready = has_llama_cpp
    local_safetensors_ready = has_safetensors and has_transformers and has_torch

    optional_groups = {
        "vision": {
            "available": vision_ready,
            "modules": {
                "numpy": has_numpy,
                "pillow": has_pillow,
                "onnxruntime": has_onnxruntime,
            },
        },
        "local_gguf": {
            "available": local_gguf_ready,
            "modules": {"llama_cpp": has_llama_cpp},
        },
        "local_safetensors": {
            "available": local_safetensors_ready,
            "modules": {
                "safetensors": has_safetensors,
                "transformers": has_transformers,
                "torch": has_torch,
                "accelerate": has_accelerate,
            },
        },
        "perf": {
            "available": has_psutil and core_modules["orjson"],
            "modules": {
                "psutil": has_psutil,
                "orjson": core_modules["orjson"],
            },
        },
    }

    degraded_reasons: list[str] = []
    if not vision_ready:
        missing = [
            k for k, ok in optional_groups["vision"]["modules"].items() if not ok
        ]
        degraded_reasons.append(
            f"optional_vision_unavailable (missing: {', '.join(missing)})"
        )
    if not local_gguf_ready:
        degraded_reasons.append(
            "optional_local_gguf_unavailable (llama-cpp-python not installed; HTTP local endpoint still supported)"
        )
    if not local_safetensors_ready:
        degraded_reasons.append(
            "optional_local_safetensors_unavailable (safetensors/transformers/torch not installed)"
        )
    if not has_psutil:
        degraded_reasons.append(
            "optional_psutil_unavailable (process RSS/CPU telemetry disabled)"
        )

    return {
        "coreReady": all(core_modules.values()),
        "core": core_modules,
        "optional": optional_groups,
        "computeBackend": get_compute_backend().backend_name,
        "degradedReasons": degraded_reasons,
    }


def build_advertised_capabilities() -> list[str]:
    """
    Returns dynamically verified runtime capability tags for handshake_ack
    and health checks so unavailable optional extras are never falsely advertised.
    """
    matrix = get_dependency_matrix()
    caps = [
        "chat_streaming",
        "structured_tools",
        "concurrent_requests",
        "hybrid_memory_rank",
        "neural_memory_extract",
        "autonomous_memory_router",
        "document_ingestion_v1",
        "provider_test",
        "langchain_models",
        "langgraph_orchestration",
        "local_http_endpoint",
        "resource_saver_local_unload",
    ]
    optional = matrix["optional"]
    if optional["vision"]["available"]:
        caps.append("agent_vision_yolo_onnx")
    if optional["local_gguf"]["available"]:
        caps.append("local_gguf_inference")
    if optional["local_safetensors"]["available"]:
        caps.append("local_safetensors_inference")
    if optional["perf"]["modules"]["psutil"]:
        caps.append("process_telemetry")
    return caps
