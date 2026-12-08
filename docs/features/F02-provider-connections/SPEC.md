---
id: FEAT-002
title: "F02 — Model Manager, Provider Connections & Local Fallback"
domain: features
owner: application-developer
status: verified
last_updated: 2026-12-05
---

# F02 — Model Manager, Provider Connections & Local Fallback

## 1. Functional Scope & Purpose
F02 evolves from passive API-key storage into **Model Manager**, orchestrating both third-party cloud providers (Google Gemini, OpenAI, Anthropic Claude) and offline local open-weight models (`local` provider: `Qwen3-0.6B`, `Qwen3-1.7B`) so chat never stalls when API keys are absent or provider quotas (`429`) are exhausted.

## 2. Current Implementation & Architecture
- **Envelope Encryption**: AES-256-GCM in `crypto.ts` backed by Electron `safeStorage` (OS DPAPI/Keychain) protecting `userData/kms-master.enc`.
- **Header-Only Credentials**: Provider requests transmit keys strictly via HTTP headers (`x-goog-api-key`, `Authorization: Bearer`, `x-api-key`), never in query strings or URLs.
- **UI Exposure**: Only masked key hints (`...1234`) enter the Vue renderer (`user_secrets_vault`).
- **Cloud + Local Provider Routing**: `gemini`, `openai`, `anthropic`, and `local` (`LocalProviderAdapter`).
- **Automatic Local Fallback**: When `autoFallbackToLocal` is enabled and a cloud provider lacks a key or fails with `429 rate_limit_exceeded` before streaming output, `chat.routes.ts` seamlessly routes the turn to the user's ready local Qwen3 model (`preferredFallbackModelId` or first ready local model).

## 3. Requirements & Acceptance Criteria
- AC-01: API keys must be encrypted with AES-256-GCM using an OS-backed master key.
- AC-02: If secure storage is unavailable and no master key is supplied via environment variable, the system must fail safely with a distinct error.
- AC-03: Provider API requests must transmit credentials strictly via HTTP headers, never in query strings or request URLs.
- AC-04: Test connection endpoint (`/api/v1/providers/test`) verifies the key against the provider's model list and updates connection status.
- AC-05: Key deletion removes the encrypted secret from the database cleanly.
- AC-06: When a cloud provider key is missing or returns `429` quota/rate limit and `autoFallbackToLocal` is enabled with a ready local model, chat falls back automatically without dropping the user's message.
- AC-07: Local model inference (`provider: "local"`) operates without an API key and validates that the target GGUF path stays strictly inside the managed `modelsDir`.

## 4. Verification & Test Traceability
- Unit & integration tests: `apps/desktop/tests/provider-chat-runtime.spec.ts`, `apps/desktop/tests/model-manager.spec.ts`, `apps/desktop/tests/crypto-security.spec.ts`, `services/ai-runtime/tests/test_local_provider_and_protocol.py`.

## Traceability & Cross-References

- **Feature ID**: `F-002` — **Model Manager, Provider Connections & Local Fallback**

### Related Diagrams
- **`D-SEC-002`** (API Key Envelope Encryption & Transient Sidecar Lifecycle) — [`diagrams/security/D-SEC-002-secret-vault-lifecycle.md`](../../../diagrams/security/D-SEC-002-secret-vault-lifecycle.md)
- **`D-AI-003`** (Provider SSE Delta Streaming & Error Normalization) — [`diagrams/ai-runtime/D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-005`** (Model Manager Hardware Evaluation & Local Qwen3 Fallback) — [`diagrams/ai-runtime/D-AI-005-model-manager-and-local-fallback.md`](../../../diagrams/ai-runtime/D-AI-005-model-manager-and-local-fallback.md)

### Related Documents
- **`FEAT-003`** (F03 — Model Catalog, Parameters, Resource Saver & Local Qwen3 Gate) — [`docs/features/F03-model-catalog/SPEC.md`](../F03-model-catalog/SPEC.md)
- **`ADR-0019`** (Removal of Model Quota/Token Limits and Introduction of Resource Saver Mode) — [`docs/architecture/decisions/ADR-0019-model-manager-resource-saver.md`](../../architecture/decisions/ADR-0019-model-manager-resource-saver.md)
- **`AI-PROVIDERS`** (Model Provider Adapters) — [`docs/ai/providers/provider-adapters.md`](../../ai/providers/provider-adapters.md)
- **`SEC-CONTROLS`** (Implemented Security Controls) — [`docs/security/security-controls.md`](../../security/security-controls.md)
- **`ARCH-AI-RUNTIME`** (Target AI Runtime Architecture) — [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../architecture/system/AI-RUNTIME-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/providers.routes.ts`](../../../apps/desktop/electron/server/routes/providers.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/gemini.py`](../../../services/ai-runtime/src/ycw_runtime/providers/gemini.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/openai.py`](../../../services/ai-runtime/src/ycw_runtime/providers/openai.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/anthropic.py`](../../../services/ai-runtime/src/ycw_runtime/providers/anthropic.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/local.py`](../../../services/ai-runtime/src/ycw_runtime/providers/local.py)
- **Code**: [`apps/desktop/src/workspace/views/ConnectionsView.vue`](../../../apps/desktop/src/workspace/views/ConnectionsView.vue)
- **Test**: [`apps/desktop/tests/provider-chat-runtime.spec.ts`](../../../apps/desktop/tests/provider-chat-runtime.spec.ts)
- **Test**: [`apps/desktop/tests/model-manager.spec.ts`](../../../apps/desktop/tests/model-manager.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_provider_adapters_and_streaming.py`](../../../services/ai-runtime/tests/test_provider_adapters_and_streaming.py)
