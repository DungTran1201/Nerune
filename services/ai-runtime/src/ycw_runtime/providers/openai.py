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


class OpenAIProviderAdapter(ProviderAdapter):
    provider = "openai"
    default_base_url = "https://api.openai.com"

    def _build_payload(
        self, req: ProviderChatRequest, stream: bool
    ) -> dict[str, Any]:
        messages: list[dict[str, Any]] = []
        if req.system_prompt:
            messages.append({"role": "system", "content": req.system_prompt})

        for msg in req.messages:
            if msg.role == "tool":
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": msg.toolCallId or "call_unknown",
                        "content": msg.content,
                    }
                )
            elif msg.role == "assistant" and msg.toolCalls:
                messages.append(
                    {
                        "role": "assistant",
                        "content": msg.content or None,
                        "tool_calls": [
                            {
                                "id": tc.callId,
                                "type": "function",
                                "function": {
                                    "name": sanitize_tool_name(tc.name),
                                    "arguments": json.dumps(tc.arguments),
                                },
                            }
                            for tc in msg.toolCalls
                        ],
                    }
                )
            else:
                att_text = format_attachment_text_context(
                    msg.attachments, include_binary_notes=True
                )
                combined_text = "\n\n".join(p for p in [msg.content, att_text] if p)
                media_blocks = [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:{att.mimeType};base64,{att.dataBase64}"},
                    }
                    for att in msg.attachments
                    if att.kind == "image" and att.dataBase64 and att.mimeType
                ]
                if media_blocks:
                    blocks: list[dict[str, Any]] = []
                    if combined_text:
                        blocks.append({"type": "text", "text": combined_text})
                    blocks.extend(media_blocks)
                    messages.append({"role": msg.role, "content": blocks})
                else:
                    messages.append({"role": msg.role, "content": combined_text})

        payload: dict[str, Any] = {
            "model": req.model or "gpt-4o",
            "messages": messages,
            "temperature": req.temperature if req.temperature is not None else 0.7,
            "stream": stream,
        }
        if stream:
            payload["stream_options"] = {"include_usage": True}
        if req.max_tokens is not None:
            payload["max_tokens"] = req.max_tokens
        if req.top_p is not None:
            payload["top_p"] = req.top_p
        if req.presence_penalty is not None:
            payload["presence_penalty"] = req.presence_penalty
        if req.frequency_penalty is not None:
            payload["frequency_penalty"] = req.frequency_penalty
        if req.tools:
            payload["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": sanitize_tool_name(t.name),
                        "description": t.description,
                        "parameters": to_json_schema_parameters(t),
                    },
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
                "Authorization": f"Bearer {api_key.strip()}",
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
                    "errorMessage": f"Invalid OpenAI API Key: {msg}",
                }
            if res.status_code == 429:
                return {
                    "success": False,
                    "errorMessage": f"OpenAI quota or rate limit exceeded: {msg}",
                }
            return {
                "success": False,
                "errorMessage": f"OpenAI verification failed: {msg}",
            }

        data = res.json()
        models = [
            str(m.get("id"))
            for m in data.get("data", [])
            if str(m.get("id", "")).startswith(("gpt-", "o1", "o3"))
        ]
        return {
            "success": True,
            "availableModels": models[:8] if models else ["gpt-4o", "gpt-4o-mini"],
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
        model = request.model or "gpt-4o"
        root = (request.base_url or self.default_base_url).rstrip("/")
        headers = {
            "Authorization": f"Bearer {api_key.strip()}",
            "Content-Type": "application/json",
        }

        if not stream:
            res = await client.post(
                f"{root}/v1/chat/completions",
                headers=headers,
                json=self._build_payload(request, False),
                timeout=request.timeout_sec,
            )
            if not res.is_success:
                raise_mapped_http_error("OpenAI", res.status_code, res.text, (401,))
            data = res.json()
            choice = (data.get("choices") or [{}])[0]
            msg = choice.get("message") or {}
            tool_calls = [
                StructuredToolCall(
                    callId=str(tc.get("id") or f"openai_call_{idx}"),
                    name=str(tc.get("function", {}).get("name", "")),
                    arguments=safe_json_object(
                        tc.get("function", {}).get("arguments")
                    ),
                )
                for idx, tc in enumerate(msg.get("tool_calls") or [])
                if tc.get("function", {}).get("name")
            ]
            u = data.get("usage") or {}
            prompt_details = u.get("prompt_tokens_details") or {}
            cached_tok = (
                prompt_details.get("cached_tokens")
                if isinstance(prompt_details, dict)
                else None
            )
            usage = (
                TokenUsage(
                    promptTokens=u.get("prompt_tokens"),
                    completionTokens=u.get("completion_tokens"),
                    totalTokens=u.get("total_tokens"),
                    cachedPromptTokens=cached_tok,
                )
                if u
                else None
            )
            return ProviderChatResponse(
                content=str(msg.get("content") or ""),
                model=model,
                finish_reason=choice.get("finish_reason"),
                tool_calls=tool_calls,
                usage=usage,
            )

        content_chunks: list[str] = []
        partial_calls: dict[int, dict[str, str]] = {}
        finish_reason: str | None = None
        usage_stream: TokenUsage | None = None

        async with client.stream(
            "POST",
            f"{root}/v1/chat/completions",
            headers=headers,
            json=self._build_payload(request, True),
            timeout=request.timeout_sec,
        ) as res:
            if not res.is_success:
                body = (await res.aread()).decode("utf-8", errors="replace")
                raise_mapped_http_error("OpenAI", res.status_code, body, (401,))

            async for _evt, data_raw in iter_sse_events(res):
                if data_raw == "[DONE]":
                    break
                try:
                    data = json.loads(data_raw)
                except Exception:
                    continue
                choice = (data.get("choices") or [{}])[0]
                if choice.get("finish_reason"):
                    finish_reason = str(choice["finish_reason"])
                delta = choice.get("delta") or {}
                txt = delta.get("content")
                if isinstance(txt, str) and txt:
                    content_chunks.append(txt)
                    if on_delta:
                        await on_delta(txt, None)
                for tc in delta.get("tool_calls") or []:
                    idx = int(tc.get("index", 0))
                    entry = partial_calls.setdefault(
                        idx,
                        {
                            "callId": str(tc.get("id") or f"openai_call_{idx}"),
                            "name": "",
                            "rawArgs": "",
                        },
                    )
                    if tc.get("id"):
                        entry["callId"] = str(tc["id"])
                    fn = tc.get("function") or {}
                    if fn.get("name"):
                        entry["name"] += str(fn["name"])
                    if fn.get("arguments"):
                        entry["rawArgs"] += str(fn["arguments"])
                u = data.get("usage")
                if u:
                    prompt_details = u.get("prompt_tokens_details") or {}
                    cached_tok = (
                        prompt_details.get("cached_tokens")
                        if isinstance(prompt_details, dict)
                        else None
                    )
                    usage_stream = TokenUsage(
                        promptTokens=u.get("prompt_tokens"),
                        completionTokens=u.get("completion_tokens"),
                        totalTokens=u.get("total_tokens"),
                        cachedPromptTokens=cached_tok,
                    )
                    if on_delta:
                        await on_delta(None, usage_stream)

        tool_calls_out = [
            StructuredToolCall(
                callId=entry["callId"],
                name=entry["name"],
                arguments=safe_json_object(entry["rawArgs"]),
            )
            for entry in partial_calls.values()
            if entry["name"]
        ]
        return ProviderChatResponse(
            content="".join(content_chunks),
            model=model,
            finish_reason=finish_reason,
            tool_calls=tool_calls_out,
            usage=usage_stream,
        )
