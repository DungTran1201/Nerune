from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from langchain_core.callbacks import (
    AsyncCallbackManagerForLLMRun,
    CallbackManagerForLLMRun,
)
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.messages.ai import UsageMetadata
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import PrivateAttr
from tenacity import AsyncRetrying, retry_if_exception, stop_after_attempt, wait_exponential

from ..protocol.models import TokenUsage, ToolSpec
from ..providers.base import (
    ProviderAdapter,
    ProviderChatRequest,
    ProviderChatResponse,
    ProviderError,
)
from .context import from_langchain_messages

DeltaEmitter = Callable[[str | None, TokenUsage | None], Awaitable[None]]


class YcwProviderChatModel(BaseChatModel):
    """
    LangChain BaseChatModel adapter backed by YCW's typed ProviderAdapter router.
    Keeps credentials in PrivateAttr (never serialized) and preserves multimodal attachments,
    streaming deltas, retryable fault resilience, and Gemini thoughtSignature tokens.
    """

    model_name: str
    provider_name: str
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
    streaming_enabled: bool = True
    request_id: str | None = None
    correlation_id: str | None = None

    _adapter: ProviderAdapter = PrivateAttr()
    _client: httpx.AsyncClient = PrivateAttr()
    _api_key: str = PrivateAttr()
    _tools: list[ToolSpec] = PrivateAttr(default_factory=list)
    _on_delta: DeltaEmitter | None = PrivateAttr(default=None)

    def __init__(
        self,
        *,
        adapter: ProviderAdapter,
        client: httpx.AsyncClient,
        api_key: str,
        model_name: str,
        provider_name: str,
        tools: list[ToolSpec] | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        top_p: float | None = None,
        top_k: int | None = None,
        presence_penalty: float | None = None,
        frequency_penalty: float | None = None,
        repeat_penalty: float | None = None,
        context_length: int | None = None,
        max_local_threads: int | None = None,
        model_path: str | None = None,
        timeout_sec: float = 180.0,
        base_url: str | None = None,
        stable_prompt_prefix: str | None = None,
        streaming_enabled: bool = True,
        request_id: str | None = None,
        correlation_id: str | None = None,
        on_delta: DeltaEmitter | None = None,
    ) -> None:
        super().__init__(
            model_name=model_name,
            provider_name=provider_name,
            temperature=temperature,
            max_tokens=max_tokens,
            top_p=top_p,
            top_k=top_k,
            presence_penalty=presence_penalty,
            frequency_penalty=frequency_penalty,
            repeat_penalty=repeat_penalty,
            context_length=context_length,
            max_local_threads=max_local_threads,
            model_path=model_path,
            timeout_sec=timeout_sec,
            base_url=base_url,
            stable_prompt_prefix=stable_prompt_prefix,
            streaming_enabled=streaming_enabled,
            request_id=request_id,
            correlation_id=correlation_id,
        )
        self._adapter = adapter
        self._client = client
        self._api_key = api_key
        self._tools = list(tools or [])
        self._on_delta = on_delta

    @property
    def _llm_type(self) -> str:
        return f"ycw-{self.provider_name}"

    @property
    def _identifying_params(self) -> dict[str, Any]:
        return {
            "provider": self.provider_name,
            "model_name": self.model_name,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        raise NotImplementedError(
            "YcwProviderChatModel is async-only inside asyncio sidecar; use ainvoke()."
        )

    async def _agenerate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: AsyncCallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        system_prompt, history_items = from_langchain_messages(messages)
        provider_req = ProviderChatRequest(
            model=self.model_name,
            messages=history_items,
            system_prompt=system_prompt,
            tools=self._tools,
            temperature=self.temperature,
            max_tokens=self.max_tokens,
            top_p=self.top_p,
            top_k=self.top_k,
            presence_penalty=self.presence_penalty,
            frequency_penalty=self.frequency_penalty,
            repeat_penalty=self.repeat_penalty,
            context_length=self.context_length,
            max_local_threads=self.max_local_threads,
            model_path=self.model_path,
            timeout_sec=self.timeout_sec,
            base_url=self.base_url,
            stable_prompt_prefix=self.stable_prompt_prefix,
            request_id=self.request_id,
            correlation_id=self.correlation_id,
        )

        emitted_text = False

        async def _guarded_delta(
            text: str | None, usage: TokenUsage | None
        ) -> None:
            nonlocal emitted_text
            if text:
                emitted_text = True
            if self._on_delta is not None:
                await self._on_delta(text, usage)

        def _should_retry(exc: BaseException) -> bool:
            return (
                isinstance(exc, ProviderError)
                and exc.retryable
                and not emitted_text
                and exc.http_status in (429, 500, 502, 503, 504)
            )

        response: ProviderChatResponse | None = None
        try:
            async for attempt in AsyncRetrying(
                reraise=True,
                stop=stop_after_attempt(2),
                wait=wait_exponential(multiplier=0.2, min=0.2, max=0.8),
                retry=retry_if_exception(_should_retry),
            ):
                with attempt:
                    response = await self._adapter.generate_chat(
                        self._client,
                        self._api_key,
                        provider_req,
                        stream=self.streaming_enabled,
                        on_delta=_guarded_delta if self.streaming_enabled else None,
                    )
        except (asyncio.TimeoutError, TimeoutError, httpx.TimeoutException) as exc:
            raise ProviderError(
                "provider_timeout",
                f"{self.provider_name.capitalize()} request timed out",
                http_status=504,
                retryable=False,
            ) from exc

        assert response is not None
        lc_tool_calls = [
            {
                "id": tc.callId,
                "name": tc.name,
                "args": tc.arguments,
                "type": "tool_call",
            }
            for tc in response.tool_calls
        ]
        thought_signatures = {
            tc.callId: tc.thoughtSignature
            for tc in response.tool_calls
            if tc.thoughtSignature
        }

        usage_meta: UsageMetadata | None = None
        usage_dict: dict[str, int] | None = None
        if response.usage is not None:
            in_tok = response.usage.promptTokens or 0
            out_tok = response.usage.completionTokens or 0
            tot_tok = response.usage.totalTokens or (in_tok + out_tok)
            usage_meta = UsageMetadata(
                input_tokens=in_tok,
                output_tokens=out_tok,
                total_tokens=tot_tok,
            )
            usage_dict = response.usage.model_dump(exclude_none=True)

        additional_kwargs: dict[str, Any] = {
            "model": response.model or self.model_name,
            "finish_reason": response.finish_reason,
        }
        if thought_signatures:
            additional_kwargs["thought_signatures"] = thought_signatures
        if usage_dict:
            additional_kwargs["usage_raw"] = usage_dict

        ai_message = AIMessage(
            content=response.content,
            tool_calls=lc_tool_calls,
            additional_kwargs=additional_kwargs,
            usage_metadata=usage_meta,
        )
        return ChatResult(generations=[ChatGeneration(message=ai_message)])

    def clear_credentials(self) -> None:
        self._api_key = ""
