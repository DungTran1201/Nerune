---
id: D-AI-003
title: Provider SSE Delta Streaming & Error Normalization
domain: ai-runtime
type: sequence
status: verified
owner: ai-engineer
related_docs:
  - docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md
  - docs/features/F02-provider-connections/SPEC.md
related_features:
  - F02-PROVIDERS
  - F06-CHAT
last_verified: 2026-11-29
---

# Provider SSE Delta Streaming & Error Normalization

## Purpose
Details token-level SSE parsing across `GeminiProviderAdapter` (`ChatGoogleGenerativeAI`), `OpenAIProviderAdapter`, and `AnthropicProviderAdapter`, and exact HTTP status error normalization across user and system failure paths.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    participant UI as Vue ChatView (store.ts)
    participant Node as chat.routes.ts
    participant Py as RuntimeManager / AgentRunner
    participant Adapter as Gemini (LangChain) / OpenAI / Anthropic
    participant API as Remote Provider API

    UI->>Node: POST /api/v1/chat/stream (Bearer + X-CSRF-Token)
    Node-->>UI: 200 text/event-stream -> event: meta
    Node->>Py: chat_request (stream=true, ephemeral apiKey)

    alt Validation / Model Error before Provider Call
        Py-->>Node: error (400 invalid_request: empty model name / malformed NDJSON frame)
        Node-->>UI: 400 / event: error
    else Call Provider API
        Py->>Adapter: astream() / generate_chat() (key in HTTP header only)
        Adapter->>API: HTTPS POST (SSE stream, no ?key= query param)
        alt 200 OK Stream Succeeded
            loop Token & Usage Chunks
                API-->>Adapter: SSE chunk (Gemini omits thought:true from text)
                Adapter-->>Py: chat_delta (text_delta / usage_delta)
                Py-->>Node: stdout chat_delta
                Node-->>UI: event: delta
            end
            Py-->>Node: chat_complete (200)
            Node->>Node: Persist assistant message in SQLite
            Node-->>UI: event: done
        else 400 Schema / Request Rejection (Non-Auth)
            API-->>Adapter: 400 INVALID_ARGUMENT (non-key message)
            Adapter-->>Py: ProviderError(invalid_request, 400)
            Py-->>Node: error (400 invalid_request)
            Node-->>UI: 400 / event: error (never misclassified as 401)
        else 401 / 403 Invalid Key or Auth Error
            API-->>Adapter: 401 / 403 or 400 ("API key not valid")
            Adapter-->>Py: ProviderError(provider_auth_error, 401)
            Py-->>Node: error (401 provider_auth_error)
            Node-->>UI: 401 / event: error
        else 429 Quota or Rate Limit Exceeded
            API-->>Adapter: 429 RESOURCE_EXHAUSTED
            Adapter-->>Py: ProviderError(rate_limit_exceeded, 429, retryable=true)
            Py-->>Node: error (429 rate_limit_exceeded)
            Node-->>UI: 429 / event: error
        else 499 Cancelled / 503 Overload / Crash / 504 Timeout
            Py-->>Node: error (499 request_cancelled | 503 runtime_overloaded/crashed | 504 provider_timeout)
            Node-->>UI: 499 / 503 / 504 / event: error
        else 500 Unhandled Python Error / Upstream 5xx
            Py-->>Node: error (500 internal_error | 502/503 provider_unavailable)
            Node-->>UI: 502 model_generation_failed / event: error
        end
    end
```

## Components
- `GeminiProviderAdapter`: Powered by `ChatGoogleGenerativeAI`, preserves `thoughtSignature` bytes/base64, skips internal `thought: true` reasoning blocks, enforces zero hardcoded `2.5/2.0` model fallbacks, and distinguishes HTTP `400` payload errors from `401` auth errors.
- `mapProviderFailure`: Normalizes runtime & provider exceptions into deterministic HTTP status codes (`400`, `401`, `429`, `499`, `502`, `503`, `504`) without leaking credentials.

## Traceability & Cross-References

### Related Features
- **`F-002`** (AI Provider Connections & Key Vault) — [`FEAT-002` | `docs/features/F02-provider-connections/SPEC.md`](../../docs/features/F02-provider-connections/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)

### Related Documents
- **`ARCH-TS-PY-PROTOCOL`** (TypeScript <-> Python NDJSON Protocol (v1.0)) — [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- **`FEAT-002`** (F02 — Provider Connections and API Keys) — [`docs/features/F02-provider-connections/SPEC.md`](../../docs/features/F02-provider-connections/SPEC.md)
- **`FEAT-006`** (F06 — Chat and Conversation Manager) — [`docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`AI-PROVIDERS`** (Model Provider Adapters) — [`docs/ai/providers/provider-adapters.md`](../../docs/ai/providers/provider-adapters.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/provider-adapters.ts`](../../apps/desktop/electron/server/provider-adapters.ts)
- **Code**: [`apps/desktop/electron/server/services/logger.ts`](../../apps/desktop/electron/server/services/logger.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/base.py`](../../services/ai-runtime/src/ycw_runtime/providers/base.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/gemini.py`](../../services/ai-runtime/src/ycw_runtime/providers/gemini.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/openai.py`](../../services/ai-runtime/src/ycw_runtime/providers/openai.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/anthropic.py`](../../services/ai-runtime/src/ycw_runtime/providers/anthropic.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/logging_setup.py`](../../services/ai-runtime/src/ycw_runtime/logging_setup.py)
- **Test**: [`apps/desktop/tests/provider-chat-runtime.spec.ts`](../../apps/desktop/tests/provider-chat-runtime.spec.ts)
- **Test**: [`apps/desktop/tests/provider-security-tool-loop.spec.ts`](../../apps/desktop/tests/provider-security-tool-loop.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_provider_adapters_and_streaming.py`](../../services/ai-runtime/tests/test_provider_adapters_and_streaming.py)
