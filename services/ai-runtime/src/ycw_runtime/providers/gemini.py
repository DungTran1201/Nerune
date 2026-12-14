from __future__ import annotations

import asyncio
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types
import httpx
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.runnables import Runnable
from langchain_google_genai import ChatGoogleGenerativeAI

from ..protocol.langchain_codec import (
    extract_tool_calls_from_ai_message,
    extract_visible_text,
    to_langchain_messages,
)
from ..protocol.models import TokenUsage, ToolSpec
from .base import (
    DeltaCallback,
    ProviderAdapter,
    ProviderChatRequest,
    ProviderChatResponse,
    ProviderError,
    sanitize_tool_name,
    to_json_schema_parameters,
)

_AUTH_ERR_KEYWORDS = (
    "api key",
    "api_key",
    "invalid key",
    "permission",
    "unauthorized",
    "unauthenticated",
    "authentication",
    "credential",
)


def _require_model_name(model: str) -> str:
    clean = (model or "").strip().removeprefix("models/")
    if not clean:
        raise ProviderError(
            "invalid_request",
            "Gemini model name is required",
            http_status=400,
            retryable=False,
        )
    return clean


def _extract_http_transport(client: httpx.AsyncClient | None) -> Any | None:
    if client is None:
        return None
    transport = getattr(client, "_transport", None)
    if isinstance(transport, httpx.MockTransport):
        return transport
    return None


def map_gemini_exception(exc: BaseException) -> ProviderError:
    """Normalize LangChain / google-genai exceptions into typed ProviderError without misclassifying 400s."""
    if isinstance(exc, ProviderError):
        return exc

    cause = exc.__cause__ if exc.__cause__ is not None else exc
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException)) or isinstance(
        cause, (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException)
    ):
        return ProviderError(
            "provider_timeout",
            f"Gemini request timed out: {exc}",
            http_status=504,
            retryable=False,
        )

    status_code = getattr(cause, "code", None)
    if not isinstance(status_code, int):
        status_code = getattr(exc, "status_code", None)

    msg = str(getattr(cause, "message", None) or str(exc) or "Gemini request failed")
    lower = msg.lower()

    if status_code in (408, 504) or "timed out" in lower or "timeout" in lower:
        return ProviderError(
            "provider_timeout",
            f"Gemini request timed out ({status_code or 504}): {msg}",
            http_status=504,
            retryable=False,
        )

    if status_code in (401, 403):
        return ProviderError(
            "provider_auth_error",
            f"Gemini authentication error ({status_code}): {msg}",
            http_status=401,
            retryable=False,
        )
    if status_code == 400:
        if any(k in lower for k in _AUTH_ERR_KEYWORDS):
            return ProviderError(
                "provider_auth_error",
                f"Gemini authentication error (400): {msg}",
                http_status=401,
                retryable=False,
            )
        return ProviderError(
            "invalid_request",
            f"Gemini rejected request (400): {msg}",
            http_status=400,
            retryable=False,
        )
    if status_code == 429 or "quota" in lower or "rate limit" in lower:
        return ProviderError(
            "rate_limit_exceeded",
            f"Gemini rate limit exceeded ({status_code or 429}): {msg}",
            http_status=429,
            retryable=True,
        )
    if isinstance(status_code, int) and status_code >= 500:
        return ProviderError(
            "provider_unavailable",
            f"Gemini provider unavailable ({status_code}): {msg}",
            http_status=status_code,
            retryable=True,
        )
    if any(k in lower for k in _AUTH_ERR_KEYWORDS):
        return ProviderError(
            "provider_auth_error",
            f"Gemini authentication error: {msg}",
            http_status=401,
            retryable=False,
        )
    return ProviderError(
        "provider_unavailable",
        f"Gemini request failed: {msg}",
        http_status=502,
        retryable=True,
    )


def _tool_specs_to_lc_tools(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": sanitize_tool_name(t.name),
                "description": t.description,
                # Strip JSON Schema "default" because Gemini FunctionDeclaration rejects it
                "parameters": to_json_schema_parameters(t, include_default=False),
            },
        }
        for t in tools
    ]


class GeminiProviderAdapter(ProviderAdapter):
    """
    Standardized LangChain Gemini Adapter powered by `langchain-google-genai` (`ChatGoogleGenerativeAI`).
    Eliminates manual REST payload builders, manual SSE parsers, and stale hardcoded model fallbacks.
    """

    provider = "gemini"

    def create_chat_model(
        self,
        *,
        api_key: str,
        model: str,
        temperature: float | None = None,
        max_tokens: int | None = None,
        top_p: float | None = None,
        top_k: int | None = None,
        timeout_sec: float = 180.0,
        base_url: str | None = None,
        streaming: bool = True,
        client: httpx.AsyncClient | None = None,
        tools: list[ToolSpec] | None = None,
    ) -> tuple[ChatGoogleGenerativeAI, Runnable[Any, Any]]:
        clean_model = _require_model_name(model)
        transport = _extract_http_transport(client)

        kwargs: dict[str, Any] = {
            "model": clean_model,
            "google_api_key": api_key.strip(),
            "streaming": streaming,
            "timeout": timeout_sec,
            "max_retries": 0,
        }
        lower_model = clean_model.lower()
        # Keep fast/flash Gemini 2.5 models responsive during chat & multi-turn tool calls
        # instead of spending dozens of seconds on unbounded internal thinking.
        if "gemini-2.5-flash-lite" in lower_model:
            kwargs["thinking_budget"] = 0
        elif "gemini-2.5-flash" in lower_model:
            kwargs["thinking_budget"] = 1024
        if temperature is not None:
            kwargs["temperature"] = temperature
        if max_tokens is not None:
            kwargs["max_output_tokens"] = max_tokens
        if top_p is not None:
            kwargs["top_p"] = top_p
        if top_k is not None:
            kwargs["top_k"] = top_k
        if base_url:
            kwargs["base_url"] = base_url.rstrip("/")
        if transport is not None:
            kwargs["client_args"] = {"transport": transport}

        llm = ChatGoogleGenerativeAI(**kwargs)
        if tools:
            return llm, llm.bind_tools(_tool_specs_to_lc_tools(tools))
        return llm, llm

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

        transport = _extract_http_transport(client)
        http_opts_kwargs: dict[str, Any] = {"timeout": int(timeout_sec * 1000)}
        if base_url:
            http_opts_kwargs["base_url"] = base_url.rstrip("/")
        if transport is not None:
            http_opts_kwargs["client_args"] = {"transport": transport}
            http_opts_kwargs["async_client_args"] = {"transport": transport}

        genai_client = genai.Client(
            api_key=api_key.strip(),
            http_options=genai_types.HttpOptions(**http_opts_kwargs),
        )
        try:
            models: list[str] = []
            pager = await genai_client.aio.models.list()
            async for item in pager:
                raw_name = str(getattr(item, "name", "") or "")
                if "gemini" in raw_name.lower():
                    models.append(raw_name.removeprefix("models/"))
            return {
                "success": True,
                "availableModels": models,
            }
        except genai_errors.APIError as exc:
            status = exc.code or 0
            msg = str(exc.message or exc)[:250]
            if status in (400, 403, 401):
                return {
                    "success": False,
                    "errorMessage": f"Invalid Gemini API Key: {msg}",
                }
            if status == 429:
                return {
                    "success": False,
                    "errorMessage": f"Gemini quota exceeded: {msg}",
                }
            return {
                "success": False,
                "errorMessage": f"Gemini verification failed: {msg}",
            }
        except Exception as exc:
            return {
                "success": False,
                "errorMessage": f"Gemini verification failed: {str(exc)[:250]}",
            }
        finally:
            try:
                await genai_client.aio.aclose()
            except Exception:
                pass
            try:
                genai_client.close()
            except Exception:
                pass

    async def generate_chat(
        self,
        client: httpx.AsyncClient,
        api_key: str,
        request: ProviderChatRequest,
        *,
        stream: bool = True,
        on_delta: DeltaCallback | None = None,
    ) -> ProviderChatResponse:
        llm, runnable = self.create_chat_model(
            api_key=api_key,
            model=request.model,
            temperature=request.temperature,
            max_tokens=request.max_tokens,
            timeout_sec=request.timeout_sec,
            base_url=request.base_url,
            streaming=stream,
            client=client,
            tools=request.tools,
        )
        lc_messages = to_langchain_messages(request.system_prompt, request.messages)

        try:
            final_ai: AIMessage
            if stream:
                merged: AIMessageChunk | None = None
                async for chunk in runnable.astream(lc_messages):
                    assert isinstance(chunk, AIMessageChunk)
                    merged = chunk if merged is None else merged + chunk
                    if on_delta is not None:
                        delta_text = chunk.text or extract_visible_text(chunk.content)
                        delta_usage: TokenUsage | None = None
                        if chunk.usage_metadata:
                            in_details = (
                                chunk.usage_metadata.get("input_token_details") or {}
                            )
                            cached_tok = (
                                in_details.get("cache_read")
                                if isinstance(in_details, dict)
                                else None
                            )
                            if cached_tok is None:
                                cached_tok = chunk.usage_metadata.get(
                                    "cached_content_token_count"
                                )
                            delta_usage = TokenUsage(
                                promptTokens=chunk.usage_metadata.get("input_tokens"),
                                completionTokens=chunk.usage_metadata.get("output_tokens"),
                                totalTokens=chunk.usage_metadata.get("total_tokens"),
                                cachedPromptTokens=cached_tok,
                            )
                        if delta_text or delta_usage is not None:
                            await on_delta(delta_text or None, delta_usage)

                if merged is None:
                    final_ai = AIMessage(content="")
                else:
                    final_ai = AIMessage(
                        content=merged.content,
                        tool_calls=merged.tool_calls,
                        additional_kwargs=merged.additional_kwargs,
                        response_metadata=merged.response_metadata,
                        usage_metadata=merged.usage_metadata,
                    )
            else:
                res = await runnable.ainvoke(lc_messages)
                assert isinstance(res, AIMessage)
                final_ai = res

            usage: TokenUsage | None = None
            if final_ai.usage_metadata:
                in_details = final_ai.usage_metadata.get("input_token_details") or {}
                cached_tok = (
                    in_details.get("cache_read")
                    if isinstance(in_details, dict)
                    else None
                )
                if cached_tok is None:
                    cached_tok = final_ai.usage_metadata.get(
                        "cached_content_token_count"
                    )
                usage = TokenUsage(
                    promptTokens=final_ai.usage_metadata.get("input_tokens"),
                    completionTokens=final_ai.usage_metadata.get("output_tokens"),
                    totalTokens=final_ai.usage_metadata.get("total_tokens"),
                    cachedPromptTokens=cached_tok,
                )

            finish_reason = None
            if isinstance(final_ai.response_metadata, dict):
                raw_fr = final_ai.response_metadata.get("finish_reason")
                if raw_fr:
                    finish_reason = str(raw_fr)

            visible_text = final_ai.text or extract_visible_text(final_ai.content)
            return ProviderChatResponse(
                content=visible_text,
                model=llm.model.removeprefix("models/"),
                finish_reason=finish_reason,
                tool_calls=extract_tool_calls_from_ai_message(final_ai),
                usage=usage,
            )
        except Exception as exc:
            raise map_gemini_exception(exc) from exc
        finally:
            try:
                if llm.client is not None:
                    await llm.client.aio.aclose()
                    llm.client.close()
            except Exception:
                pass
