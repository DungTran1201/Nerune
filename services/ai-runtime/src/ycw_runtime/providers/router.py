from __future__ import annotations

import httpx

from .anthropic import AnthropicProviderAdapter
from .base import ProviderAdapter, ProviderError
from .gemini import GeminiProviderAdapter
from .local import LocalProviderAdapter
from .openai import OpenAIProviderAdapter


class ProviderRouter:
    """Registry & pooled async HTTP client owner for model provider adapters."""

    def __init__(
        self,
        adapters: list[ProviderAdapter] | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._adapters: dict[str, ProviderAdapter] = {}
        if adapters is None:
            adapters = [
                GeminiProviderAdapter(),
                OpenAIProviderAdapter(),
                AnthropicProviderAdapter(),
                LocalProviderAdapter(),
            ]
        for adapter in adapters:
            self._adapters[adapter.provider] = adapter

        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            limits=httpx.Limits(
                max_keepalive_connections=20, max_connections=50
            ),
            http2=False,
        )

    @property
    def client(self) -> httpx.AsyncClient:
        return self._client

    def register(self, adapter: ProviderAdapter) -> None:
        self._adapters[adapter.provider] = adapter

    def get(self, provider: str) -> ProviderAdapter:
        adapter = self._adapters.get(provider)
        if adapter is None:
            raise ProviderError(
                "invalid_request",
                f"Unsupported model provider: '{provider}'",
                http_status=400,
                retryable=False,
            )
        return adapter

    async def aclose(self) -> None:
        if self._owns_client:
            await self._client.aclose()
