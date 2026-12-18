from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
import json
import re
from typing import Any, Awaitable, Callable

import httpx

from ..protocol.models import (
    ChatAttachmentItem,
    ChatMessageItem,
    ProviderId,
    StructuredToolCall,
    TokenUsage,
    ToolParameterSchema,
    ToolSpec,
)

_SAFE_TOOL_RE = re.compile(r"[^a-z0-9_-]+")


def sanitize_tool_name(name_or_id: str) -> str:
    cleaned = _SAFE_TOOL_RE.sub("_", name_or_id.strip().lower()).strip("_")
    if not cleaned:
        return "tool_action"
    if not ("a" <= cleaned[0] <= "z" or cleaned[0] == "_"):
        cleaned = f"tool_{cleaned}"
    return cleaned[:64]


def _serialize_param_schema(
    param_def: ToolParameterSchema, *, include_default: bool = True
) -> dict[str, Any]:
    desc = param_def.description
    if not include_default and param_def.default is not None:
        desc = f"{desc} (default: {param_def.default})".strip()
    prop: dict[str, Any] = {
        "type": param_def.type,
        "description": desc,
    }
    if param_def.enum is not None:
        prop["enum"] = list(param_def.enum)
    if include_default and param_def.default is not None:
        prop["default"] = param_def.default
    if param_def.type == "array":
        prop["items"] = (
            _serialize_param_schema(param_def.items, include_default=include_default)
            if param_def.items is not None
            else {"type": "string"}
        )
    return prop


def to_json_schema_parameters(
    tool: ToolSpec, *, include_default: bool = True
) -> dict[str, Any]:
    properties: dict[str, Any] = {}
    required: list[str] = []
    for param_name, param_def in tool.parameters.items():
        properties[param_name] = _serialize_param_schema(
            param_def, include_default=include_default
        )
        if param_def.required:
            required.append(param_name)
    return {
        "type": "object",
        "properties": properties,
        "required": required,
    }


def safe_json_object(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            return {}
    return {}


def format_attachment_text_context(
    attachments: list[ChatAttachmentItem],
    *,
    include_binary_notes: bool = True,
) -> str:
    if not attachments:
        return ""
    sections: list[str] = []
    for att in attachments:
        if att.kind == "text" and att.textContent:
            sections.append(f"[Attached Text File: {att.name}]\n{att.textContent}")
        elif att.kind == "url" and att.url:
            snippet = f"\n{att.excerpt}" if att.excerpt else ""
            sections.append(f"[Referenced Website: {att.name} ({att.url})]{snippet}")
        elif include_binary_notes and att.kind == "audio":
            size_kb = f", {round(att.sizeBytes / 1024)} KB" if att.sizeBytes is not None else ""
            mime = f" ({att.mimeType})" if att.mimeType else ""
            sections.append(f"[Attached Audio File: {att.name}{mime}{size_kb}]")
        elif not att.dataBase64 and att.kind in ("image", "audio"):
            sections.append(f"[Attached {att.kind}: {att.name}]")
    return "\n\n".join(sections)


class ProviderError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        *,
        http_status: int = 502,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = http_status
        self.retryable = retryable


@dataclass
class ProviderChatRequest:
    model: str
    messages: list[ChatMessageItem]
    system_prompt: str = ""
    tools: list[ToolSpec] = field(default_factory=list)
    temperature: float | None = None
    max_tokens: int | None = None
    top_p: float | None = None
    top_k: int | None = None
    presence_penalty: float | None = None
    frequency_penalty: float | None = None
    repeat_penalty: float | None = None
    context_length: int | None = None
    max_local_threads: int | None = None
    model_path: str | None = None
    timeout_sec: float = 180.0
    base_url: str | None = None
    stable_prompt_prefix: str | None = None
    request_id: str | None = None
    correlation_id: str | None = None


@dataclass
class ProviderChatResponse:
    content: str
    model: str
    finish_reason: str | None = None
    tool_calls: list[StructuredToolCall] = field(default_factory=list)
    usage: TokenUsage | None = None


DeltaCallback = Callable[[str | None, TokenUsage | None], Awaitable[None]]


async def iter_sse_events(response: httpx.Response):
    """Parses Server-Sent Events lines cleanly from a streaming httpx.Response."""
    event_name: str | None = None
    data_lines: list[str] = []

    async for raw_line in response.aiter_lines():
        if raw_line == "":
            if data_lines:
                yield event_name, "\n".join(data_lines)
                event_name = None
                data_lines = []
            continue
        if raw_line.startswith(":"):
            continue
        if raw_line.startswith("event:"):
            event_name = raw_line[6:].strip()
        elif raw_line.startswith("data:"):
            data_lines.append(raw_line[5:].lstrip())

    if data_lines:
        yield event_name, "\n".join(data_lines)


_AUTH_ERROR_HINT_RE = re.compile(
    r"(api[_\s-]*key|invalid[_\s-]*key|key[_\s-]*expired|permission|unauthorized|unauthenticated|forbidden|credential)",
    re.IGNORECASE,
)


def raise_mapped_http_error(
    provider_label: str,
    status_code: int,
    body_text: str,
    auth_statuses: tuple[int, ...],
) -> None:
    msg = f"HTTP {status_code}"
    err_status = ""
    try:
        parsed = json.loads(body_text)
        err_obj = parsed.get("error", {}) if isinstance(parsed, dict) else {}
        err_msg = err_obj.get("message")
        err_status = str(err_obj.get("status") or "")
        if err_msg:
            msg = str(err_msg)
    except Exception:
        if body_text:
            msg = body_text[:300]

    is_explicit_auth = status_code in (401, 403)
    is_400_auth_hint = (
        status_code == 400
        and status_code in auth_statuses
        and (
            bool(_AUTH_ERROR_HINT_RE.search(msg))
            or err_status.upper() in ("PERMISSION_DENIED", "UNAUTHENTICATED")
        )
    )

    if is_explicit_auth or is_400_auth_hint:
        raise ProviderError(
            "provider_auth_error",
            f"{provider_label} authentication error: {msg}",
            http_status=401,
            retryable=False,
        )
    if status_code == 400:
        raise ProviderError(
            "invalid_request",
            f"{provider_label} rejected request (400): {msg}",
            http_status=400,
            retryable=False,
        )
    if status_code == 429:
        raise ProviderError(
            "rate_limit_exceeded",
            f"{provider_label} rate limit or quota exceeded: {msg}",
            http_status=429,
            retryable=True,
        )
    raise ProviderError(
        "model_generation_failed",
        f"{provider_label} API error ({status_code}): {msg}",
        http_status=502,
        retryable=status_code >= 500,
    )


class ProviderAdapter(ABC):
    provider: ProviderId

    @abstractmethod
    async def test_connection(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        *,
        base_url: str | None = None,
        timeout_sec: float = 15.0,
    ) -> dict[str, Any]: ...

    @abstractmethod
    async def generate_chat(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        request: ProviderChatRequest,
        *,
        stream: bool = True,
        on_delta: DeltaCallback | None = None,
    ) -> ProviderChatResponse: ...
