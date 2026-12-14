from __future__ import annotations

import json
from typing import Any

import httpx

from ..protocol.models import StructuredToolCall, TokenUsage
from .base import (
    DeltaCallback,
    ProviderAdapter,
    ProviderChatRequest,
    ProviderChatResponse,
    format_attachment_text_context,
    iter_sse_events,
    raise_mapped_http_error,
    safe_json_object,
    sanitize_tool_name,
    to_json_schema_parameters,
)


class AnthropicProviderAdapter(ProviderAdapter):
    provider = "anthropic"
    default_base_url = "https://api.anthropic.com"

    def _build_payload(
        self, req: ProviderChatRequest, stream: bool
    ) -> dict[str, Any]:
        messages: list[dict[str, Any]] = []
        for msg in req.messages:
            if msg.role == "system":
                continue
            if msg.role == "tool":
                messages.append(
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "tool_result",
                                "tool_use_id": msg.toolCallId or "call_unknown",
                                "content": msg.content,
                            }
                        ],
                    }
                )
            elif msg.role == "assistant" and msg.toolCalls:
                blocks: list[dict[str, Any]] = []
                if msg.content:
                    blocks.append({"type": "text", "text": msg.content})
                for tc in msg.toolCalls:
                    blocks.append(
                        {
                            "type": "tool_use",
                            "id": tc.callId,
                            "name": sanitize_tool_name(tc.name),
                            "input": tc.arguments,
                        }
                    )
                messages.append({"role": "assistant", "content": blocks})
            else:
                att_text = format_attachment_text_context(
                    msg.attachments, include_binary_notes=True
                )
                combined_text = "\n\n".join(p for p in [msg.content, att_text] if p)
                media_blocks = [
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": att.mimeType,
                            "data": att.dataBase64,
                        },
                    }
                    for att in msg.attachments
                    if att.kind == "image" and att.dataBase64 and att.mimeType
                ]
                if media_blocks:
                    blocks = []
                    if combined_text:
                        blocks.append({"type": "text", "text": combined_text})
                    blocks.extend(media_blocks)
                    messages.append({"role": msg.role, "content": blocks})
                else:
                    messages.append({"role": msg.role, "content": combined_text})

        payload: dict[str, Any] = {
            "model": req.model or "claude-3-5-sonnet-20241022",
            "messages": messages,
            "max_tokens": req.max_tokens or 4096,
            "stream": stream,
        }
        if req.system_prompt:
            stable = (req.stable_prompt_prefix or "").strip()
            if (
                stable
                and len(stable) >= 1024
                and req.system_prompt.startswith(stable)
            ):
                remainder = req.system_prompt[len(stable) :].lstrip("\n")
                sys_blocks: list[dict[str, Any]] = [
                    {
                        "type": "text",
                        "text": stable,
                        "cache_control": {"type": "ephemeral"},
                    }
                ]
                if remainder:
                    sys_blocks.append({"type": "text", "text": remainder})
                payload["system"] = sys_blocks
            else:
                payload["system"] = req.system_prompt
        if req.temperature is not None:
            payload["temperature"] = req.temperature
        if req.top_p is not None:
            payload["top_p"] = req.top_p
        if req.top_k is not None:
            payload["top_k"] = req.top_k
        if req.tools:
            payload["tools"] = [
                {
                    "name": sanitize_tool_name(t.name),
                    "description": t.description,
                    "input_schema": to_json_schema_parameters(t),
                }
                for t in req.tools
            ]
        return payload

    async def test_connection(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        *,
        base_url: str | None = None,
        timeout_sec: float = 15.0,
    ) -> dict[str, Any]:
        if not api_key or len(api_key.strip()) < 8:
            return {
                "success": False,
                "errorMessage": "API key is missing or too short",
            }
        root = (base_url or self.default_base_url).rstrip("/")
        res = await client.get(
            f"{root}/v1/models",
            headers={
                "x-api-key": api_key.strip(),
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            timeout=timeout_sec,
        )
        if not res.is_success:
            msg = res.text[:250]
            try:
                msg = res.json().get("error", {}).get("message", msg)
            except Exception:
                pass
            if res.status_code == 401:
                return {
                    "success": False,
                    "errorMessage": f"Invalid Anthropic API Key: {msg}",
                }
            if res.status_code == 429:
                return {
                    "success": False,
                    "errorMessage": f"Anthropic rate limit exceeded: {msg}",
                }
            return {
                "success": False,
                "errorMessage": f"Anthropic verification failed: {msg}",
            }

        data = res.json()
        models = [
            str(m.get("id"))
            for m in data.get("data", [])
            if "claude" in str(m.get("id", ""))
        ]
        return {
            "success": True,
            "availableModels": models[:6]
            if models
            else ["claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"],
        }

    async def generate_chat(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        request: ProviderChatRequest,
        *,
        stream: bool = True,
        on_delta: DeltaCallback | None = None,
    ) -> ProviderChatResponse:
        model = request.model or "claude-3-5-sonnet-20241022"
        root = (request.base_url or self.default_base_url).rstrip("/")
        headers = {
            "x-api-key": api_key.strip(),
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }

        if not stream:
            res = await client.post(
                f"{root}/v1/messages",
                headers=headers,
                json=self._build_payload(request, False),
                timeout=request.timeout_sec,
            )
            if not res.is_success:
                raise_mapped_http_error(
                    "Anthropic", res.status_code, res.text, (401,)
                )
            data = res.json()
            blocks = data.get("content") or []
            text_parts = [
                str(b.get("text", "")) for b in blocks if b.get("type") == "text"
            ]
            tool_calls = [
                StructuredToolCall(
                    callId=str(b.get("id") or f"anthropic_call_{idx}"),
                    name=str(b.get("name", "")),
                    arguments=safe_json_object(b.get("input")),
                )
                for idx, b in enumerate(blocks)
                if b.get("type") == "tool_use" and b.get("name")
            ]
            u = data.get("usage") or {}
            in_tok = int(u.get("input_tokens") or 0)
            out_tok = int(u.get("output_tokens") or 0)
            cache_read = u.get("cache_read_input_tokens")
            cache_create = u.get("cache_creation_input_tokens")
            usage = (
                TokenUsage(
                    promptTokens=in_tok,
                    completionTokens=out_tok,
                    totalTokens=in_tok + out_tok,
                    cacheReadInputTokens=int(cache_read)
                    if cache_read is not None
                    else None,
                    cacheCreationInputTokens=int(cache_create)
                    if cache_create is not None
                    else None,
                )
                if u
                else None
            )
            return ProviderChatResponse(
                content="\n".join(text_parts),
                model=model,
                finish_reason=data.get("stop_reason"),
                tool_calls=tool_calls,
                usage=usage,
            )

        content_chunks: list[str] = []
        block_builders: dict[int, dict[str, str]] = {}
        finish_reason: str | None = None
        prompt_tokens = 0
        completion_tokens = 0
        cache_read_tokens: int | None = None
        cache_create_tokens: int | None = None

        async with client.stream(
            "POST",
            f"{root}/v1/messages",
            headers=headers,
            json=self._build_payload(request, True),
            timeout=request.timeout_sec,
        ) as res:
            if not res.is_success:
                body = (await res.aread()).decode("utf-8", errors="replace")
                raise_mapped_http_error("Anthropic", res.status_code, body, (401,))

            async for _evt, data_raw in iter_sse_events(res):
                if data_raw == "[DONE]":
                    break
                try:
                    data = json.loads(data_raw)
                except Exception:
                    continue
                ev_type = data.get("type")
                if ev_type == "message_start":
                    msg_usage = (data.get("message") or {}).get("usage", {})
                    prompt_tokens = int(msg_usage.get("input_tokens", 0))
                    if msg_usage.get("cache_read_input_tokens") is not None:
                        cache_read_tokens = int(msg_usage["cache_read_input_tokens"])
                    if msg_usage.get("cache_creation_input_tokens") is not None:
                        cache_create_tokens = int(
                            msg_usage["cache_creation_input_tokens"]
                        )
                elif ev_type == "content_block_start":
                    idx = int(data.get("index", 0))
                    cb = data.get("content_block") or {}
                    if cb.get("type") == "tool_use":
                        block_builders[idx] = {
                            "callId": str(cb.get("id") or f"anthropic_call_{idx}"),
                            "name": str(cb.get("name") or ""),
                            "rawJson": "",
                        }
                elif ev_type == "content_block_delta":
                    idx = int(data.get("index", 0))
                    delta = data.get("delta") or {}
                    if delta.get("type") == "text_delta" and delta.get("text"):
                        txt = str(delta["text"])
                        content_chunks.append(txt)
                        if on_delta:
                            await on_delta(txt, None)
                    elif delta.get("type") == "input_json_delta" and delta.get(
                        "partial_json"
                    ):
                        if idx in block_builders:
                            block_builders[idx]["rawJson"] += str(
                                delta["partial_json"]
                            )
                elif ev_type == "message_delta":
                    delta = data.get("delta") or {}
                    if delta.get("stop_reason"):
                        finish_reason = str(delta["stop_reason"])
                    if (data.get("usage") or {}).get("output_tokens"):
                        completion_tokens = int(data["usage"]["output_tokens"])

        usage_out = (
            TokenUsage(
                promptTokens=prompt_tokens,
                completionTokens=completion_tokens,
                totalTokens=prompt_tokens + completion_tokens,
                cacheReadInputTokens=cache_read_tokens,
                cacheCreationInputTokens=cache_create_tokens,
            )
            if (prompt_tokens or completion_tokens)
            else None
        )
        if usage_out and on_delta:
            await on_delta(None, usage_out)

        tool_calls_out = [
            StructuredToolCall(
                callId=entry["callId"],
                name=entry["name"],
                arguments=safe_json_object(entry["rawJson"]),
            )
            for entry in block_builders.values()
            if entry["name"]
        ]
        return ProviderChatResponse(
            content="".join(content_chunks),
            model=model,
            finish_reason=finish_reason,
            tool_calls=tool_calls_out,
            usage=usage_out,
        )
