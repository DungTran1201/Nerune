---
id: AI-PROVIDERS
title: Model Provider Adapters
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Provider Adapters (`Gemini`, `OpenAI`, `Anthropic`)

- **`GeminiProviderAdapter` (Python Sidecar — `services/ai-runtime/src/ycw_runtime/providers/gemini.py`)**: Standardized on official LangChain `ChatGoogleGenerativeAI` (`langchain-google-genai`) and `google-genai` SDK (`models.list()`). Enforces strict model requirement (raises `400 invalid_request` if empty, **zero stale `2.5/2.0` fallbacks**), preserves multi-turn `thoughtSignature` (`__gemini_function_call_thought_signatures__`), filters internal `thought: true` blocks from user-visible text, and distinguishes non-auth HTTP `400` payload errors from `401`/`403` auth errors.
- **`OpenAIProviderAdapter` & `AnthropicProviderAdapter`**: Wrapped via `YcwProviderChatModel(BaseChatModel)` cleanly under LangGraph `AgentRunner` (pending incremental migration to dedicated LangChain packages).
- **Control Plane Fallback Adapters ([`provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts))**: Enforce header-only API key transmission (`x-goog-api-key`, `Authorization: Bearer`, `x-api-key`), zero `?key=` query params, `thoughtSignature` preservation, zero stale Gemini `2.5/2.0` defaults, and deterministic error normalization (`400`, `401`, `429`, `499`, `502`, `503`, `504`).
