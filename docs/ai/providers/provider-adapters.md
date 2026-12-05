---
id: AI-PROVIDERS
title: Model Provider Adapters
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-12-05
---

# Provider Adapters (`Gemini`, `OpenAI`, `Anthropic`, `Local`)

- **`GeminiProviderAdapter` (Python Sidecar — `services/ai-runtime/src/ycw_runtime/providers/gemini.py`)**: Standardized on official LangChain `ChatGoogleGenerativeAI` (`langchain-google-genai`) and `google-genai` SDK (`models.list()`). Enforces strict model requirement (raises `400 invalid_request` if empty, **zero stale `2.5/2.0` fallbacks**), preserves multi-turn `thoughtSignature` (`__gemini_function_call_thought_signatures__`), filters internal `thought: true` blocks from user-visible text, and distinguishes non-auth HTTP `400` payload errors from `401`/`403` auth errors.
- **`OpenAIProviderAdapter` & `AnthropicProviderAdapter`**: Wrapped via `YcwProviderChatModel(BaseChatModel)` cleanly under LangGraph `AgentRunner`, forwarding per-model parameters (`temperature`, `maxTokens`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`).
- **`LocalProviderAdapter` (`services/ai-runtime/src/ycw_runtime/providers/local.py`)**: Executes offline GGUF inference (`Qwen3-0.6B`, `Qwen3-1.7B`) without requiring an API key. Validates model file existence and GGUF header magic bytes, supports `llama_cpp` (`llama-cpp-python`) streaming or a configured local OpenAI-compatible runtime URL (`baseUrl`), and fails explicitly with `local_runtime_missing` or `local_model_not_found` if no local inference backend or GGUF weight is present.
- **Control Plane Fallback Adapters ([`provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts))**: Enforce header-only API key transmission (`x-goog-api-key`, `Authorization: Bearer`, `x-api-key`), zero `?key=` query params, `thoughtSignature` preservation, zero stale Gemini `2.5/2.0` defaults, local OpenAI-compatible runtime support (`LocalAdapter`), and deterministic error normalization (`400`, `401`, `422`, `429`, `499`, `502`, `503`, `504`).
