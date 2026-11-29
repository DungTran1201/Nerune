from __future__ import annotations

import json
import time
from typing import Any

import httpx

from ..protocol.models import StructuredToolCall, TokenUsage
from .base import (
    DeltaCallback,
    ProviderAdapter,
    ProviderChatRequest,
    ProviderChatResponse,
    iter_sse_events,
    raise_mapped_http_error,
    safe_json_object,
    sanitize_tool_name,
    to_json_schema_parameters,
)


class GeminiProviderAdapter(ProviderAdapter):
    provider = "gemini"
    default_base_url = "https://generativelanguage.googleapis.com"

    def _build_payload(self, req: ProviderChatRequest) -> dict[str, Any]:
        contents: list[dict[str, Any]] = []
        for msg in req.messages:
            if msg.role == "system":
                continue
            if msg.role == "tool":
                contents.append(
                    {
                        "role": "user",
                        "parts": [
                            {
                                "functionResponse": {
                                    "name": sanitize_tool_name(
                                        msg.toolName or "tool_action"
                                    ),
                                    "response": safe_json_object(msg.content),
                                }
                            }
                        ],
                    }
                )
                continue

            parts: list[dict[str, Any]] = []
            if msg.content:
                parts.append({"text": msg.content})
            if msg.role == "assistant" and msg.toolCalls:
                for tc in msg.toolCalls:
                    parts.append(
                        {
                            "functionCall": {
                                "name": sanitize_tool_name(tc.name),
                                "args": tc.arguments,
                            }
                        }
                    )
            contents.append(
                {
                    "role": "model" if msg.role == "assistant" else "user",
                    "parts": parts or [{"text": ""}],
                }
            )

        payload: dict[str, Any] = {"contents": contents}
        if req.system_prompt:
            payload["systemInstruction"] = {
                "parts": [{"text": req.system_prompt}]
            }
        if req.tools:
            payload["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": sanitize_tool_name(t.name),
                            "description": t.description,
                            "parameters": to_json_schema_parameters(t),
                        }
                        for t in req.tools
                    ]
                }
            ]
        gen_cfg: dict[str, Any] = {}
        if req.temperature is not None:
            gen_cfg["temperature"] = req.temperature
        if req.max_tokens is not None:
            gen_cfg["maxOutputTokens"] = req.max_tokens
        if gen_cfg:
            payload["generationConfig"] = gen_cfg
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
            f"{root}/v1beta/models",
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": api_key.strip(),
            },
            timeout=timeout_sec,
        )
        if not res.is_success:
            msg = res.text[:250]
            try:
                msg = res.json().get("error", {}).get("message", msg)
            except Exception:
                pass
            if res.status_code in (400, 403):
                return {
                    "success": False,
                    "errorMessage": f"Invalid Gemini API Key: {msg}",
                }
            if res.status_code == 429:
                return {
                    "success": False,
                    "errorMessage": f"Gemini quota exceeded: {msg}",
                }
            return {
                "success": False,
                "errorMessage": f"Gemini verification failed: {msg}",
            }

        data = res.json()
        models = [
            str(m.get("name", "")).removeprefix("models/")
            for m in data.get("models", [])
            if "gemini" in str(m.get("name", ""))
        ]
        return {
            "success": True,
            "availableModels": models
            or ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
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
        clean_model = (request.model or "gemini-2.5-flash").removeprefix(
            "models/"
        )
        root = (request.base_url or self.default_base_url).rstrip("/")
        payload = self._build_payload(request)
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": api_key.strip(),
        }

        if not stream:
            res = await client.post(
                f"{root}/v1beta/models/{clean_model}:generateContent",
                headers=headers,
                json=payload,
                timeout=request.timeout_sec,
            )
            if not res.is_success:
                raise_mapped_http_error(
                    "Gemini", res.status_code, res.text, (400, 403)
                )
            data = res.json()
            candidate = (data.get("candidates") or [{}])[0]
            parts = candidate.get("content", {}).get("parts") or []
            text_chunks: list[str] = []
            tool_calls: list[StructuredToolCall] = []
            for idx, part in enumerate(parts):
                if isinstance(part.get("text"), str):
                    text_chunks.append(part["text"])
                fc = part.get("functionCall")
                if fc and fc.get("name"):
                    tool_calls.append(
                        StructuredToolCall(
                            callId=f"gemini_call_{idx}_{int(time.time() * 1000)}",
                            name=str(fc["name"]),
                            arguments=safe_json_object(fc.get("args")),
                        )
                    )
            um = data.get("usageMetadata") or {}
            usage = (
                TokenUsage(
                    promptTokens=um.get("promptTokenCount"),
                    completionTokens=um.get("candidatesTokenCount"),
                    totalTokens=um.get("totalTokenCount"),
                )
                if um
                else None
            )
            return ProviderChatResponse(
                content="".join(text_chunks),
                model=clean_model,
                finish_reason=candidate.get("finishReason"),
                tool_calls=tool_calls,
                usage=usage,
            )

        content_chunks: list[str] = []
        tool_calls_stream: list[StructuredToolCall] = []
        finish_reason: str | None = None
        usage_stream: TokenUsage | None = None

        async with client.stream(
            "POST",
            f"{root}/v1beta/models/{clean_model}:streamGenerateContent?alt=sse",
            headers=headers,
            json=payload,
            timeout=request.timeout_sec,
        ) as res:
            if not res.is_success:
                body = (await res.aread()).decode("utf-8", errors="replace")
                raise_mapped_http_error("Gemini", res.status_code, body, (400, 403))

            async for _evt, data_raw in iter_sse_events(res):
                if data_raw == "[DONE]":
                    continue
                try:
                    data = json.loads(data_raw)
                except Exception:
                    continue
                candidate = (data.get("candidates") or [{}])[0]
                if candidate.get("finishReason"):
                    finish_reason = str(candidate["finishReason"])
                for part in candidate.get("content", {}).get("parts") or []:
                    txt = part.get("text")
                    if isinstance(txt, str) and txt:
                        content_chunks.append(txt)
                        if on_delta:
                            await on_delta(txt, None)
                    fc = part.get("functionCall")
                    if fc and fc.get("name"):
                        tool_calls_stream.append(
                            StructuredToolCall(
                                callId=f"gemini_call_{len(tool_calls_stream)}_{int(time.time() * 1000)}",
                                name=str(fc["name"]),
                                arguments=safe_json_object(fc.get("args")),
                            )
                        )
                um = data.get("usageMetadata")
                if um:
                    usage_stream = TokenUsage(
                        promptTokens=um.get("promptTokenCount"),
                        completionTokens=um.get("candidatesTokenCount"),
                        totalTokens=um.get("totalTokenCount"),
                    )
                    if on_delta:
                        await on_delta(None, usage_stream)

        return ProviderChatResponse(
            content="".join(content_chunks),
            model=clean_model,
            finish_reason=finish_reason,
            tool_calls=tool_calls_stream,
            usage=usage_stream,
        )
