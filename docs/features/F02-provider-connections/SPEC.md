---
id: FEAT-002
title: "F02 — Provider Connections and API Keys"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F02 — Provider Connections and API Keys

## 1. Functional Scope & Purpose
F02 manages third-party AI provider credentials (Google Gemini, OpenAI, Anthropic Claude). Users provide their own API keys, which are envelope-encrypted at rest and used only in privileged background runtime to communicate with remote LLM providers.

## 2. Current Implementation & Confirmed Defect Status
- **Envelope Encryption:** AES-256-GCM in `crypto.ts:84`.
- **Defect P0 (Remediated):** Formerly used a static fallback dev seed in `getMasterKey()`. Remediated to use Electron `safeStorage` (OS DPAPI/Keychain) to protect a dynamically generated 256-bit random master key in `userData/kms-master.enc`. Legacy decryption supported for non-destructive credential migration.
- **Defect P1 (Remediated):** Formerly passed the Gemini API key in `?key=` query parameters. Remediated to use standard `x-goog-api-key` HTTP header, preventing secret leakage in URLs and logs.
- **Provider Routers:** `GeminiAdapter`, `OpenAIAdapter`, and `AnthropicAdapter` in `provider-adapters.ts`.
- **UI Exposure:** Only masked key hints (e.g. `...1234`) are exposed to the Vue renderer in `user_secrets_vault`. Full keys never enter renderer memory.

## 3. Requirements & Acceptance Criteria
- AC-01: API keys must be encrypted with AES-256-GCM using an OS-backed master key.
- AC-02: If secure storage is unavailable and no master key is supplied via environment variable, the system must fail safely with a distinct error.
- AC-03: Provider API requests must transmit credentials strictly via HTTP headers (`x-goog-api-key`, `Authorization: Bearer`, `x-api-key`), never in query strings or request URLs.
- AC-04: Test connection endpoint (`/api/v1/providers/test`) must verify the key against the provider's model list and update connection status.
- AC-05: Key deletion must securely remove the encrypted secret from the database.

## 4. Verification & Test Traceability
- Unit tests: `apps/desktop/tests/provider-chat-runtime.spec.ts` (12 tests).
- Security tests: `apps/desktop/tests/crypto-security.spec.ts` (newly added test suite verifying safeStorage integration, tag verification, and URL query parameter exclusion).

## Traceability & Cross-References

- **Feature ID**: `F-002` — **AI Provider Connections & Key Vault**

### Related Diagrams
- **`D-SEC-002`** (API Key Envelope Encryption & Transient Sidecar Lifecycle) — [`diagrams/security/D-SEC-002-secret-vault-lifecycle.md`](../../../diagrams/security/D-SEC-002-secret-vault-lifecycle.md)
- **`D-AI-003`** (Provider SSE Delta Streaming & Error Normalization) — [`diagrams/ai-runtime/D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)

### Related Documents
- **`AI-PROVIDERS`** (Model Provider Adapters) — [`docs/ai/providers/provider-adapters.md`](../../ai/providers/provider-adapters.md)
- **`SEC-CONTROLS`** (Implemented Security Controls) — [`docs/security/security-controls.md`](../../security/security-controls.md)
- **`ARCH-AI-RUNTIME`** (Target AI Runtime Architecture) — [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../architecture/system/AI-RUNTIME-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/providers.routes.ts`](../../../apps/desktop/electron/server/routes/providers.routes.ts)
- **Code**: [`apps/desktop/electron/server/provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/gemini.py`](../../../services/ai-runtime/src/ycw_runtime/providers/gemini.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/openai.py`](../../../services/ai-runtime/src/ycw_runtime/providers/openai.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/anthropic.py`](../../../services/ai-runtime/src/ycw_runtime/providers/anthropic.py)
- **Code**: [`apps/desktop/src/workspace/views/ConnectionsView.vue`](../../../apps/desktop/src/workspace/views/ConnectionsView.vue)
- **Test**: [`apps/desktop/tests/provider-chat-runtime.spec.ts`](../../../apps/desktop/tests/provider-chat-runtime.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_provider_adapters_and_streaming.py`](../../../services/ai-runtime/tests/test_provider_adapters_and_streaming.py)
