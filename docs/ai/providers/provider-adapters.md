---
id: AI-PROVIDERS
title: Model Provider Adapters
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Provider Adapters (`Gemini`, `OpenAI`, `Anthropic`)

Both the TypeScript fallback adapters ([`provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts)) and Python sidecar adapters ([`services/ai-runtime/src/ycw_runtime/providers/`](../../../services/ai-runtime/src/ycw_runtime/providers/router.py)) enforce:
- Header-only API key transmission (`x-goog-api-key`, `Authorization: Bearer`, `x-api-key`); zero `?key=` query params.
- Native structured `tools` / `functionDeclarations` and delta accumulation (`functionCall`, `tool_calls`, `tool_use`).
- Real SSE streaming parsers mapped to uniform errors (`401` auth, `429` quota/rate limit, `504` timeout, `499` cancelled).
