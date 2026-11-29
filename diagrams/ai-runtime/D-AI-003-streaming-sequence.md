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
Details token-level SSE parsing across Gemini, OpenAI, and Anthropic and HTTP status error normalization back to the UI.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    participant UI as Vue ChatView (store.ts)
    participant Node as chat.routes.ts
    participant Py as ProviderRouter (httpx pool)
    participant API as Gemini / OpenAI / Anthropic

    UI->>Node: POST /api/v1/chat/stream (Bearer + X-CSRF-Token)
    Node-->>UI: 200 text/event-stream -> event: meta
    Node->>Py: chat_request (stream=true, ephemeral apiKey)
    Py->>API: HTTPS POST (SSE stream, key in header)
    alt Stream Succeeded
        loop Token & Usage Chunks
            API-->>Py: SSE chunk
            Py-->>Node: chat_delta (text_delta / usage_delta)
            Node-->>UI: event: delta
        end
        Py-->>Node: chat_complete
        Node->>Node: Persist assistant message in SQLite
        Node-->>UI: event: done
    else Provider Error / Timeout / Cancelled
        Py-->>Node: error (provider_timeout=504 | rate_limit=429 | auth=401 | cancelled=499)
        Node-->>UI: event: error
    end
```

## Components
- GeminiProviderAdapter / OpenAIProviderAdapter / AnthropicProviderAdapter: Stream native SSE + tool call deltas.
- mapProviderFailure: Normalizes failures into deterministic codes without leaking credentials.

## Related Documents
- [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- [`docs/features/F02-provider-connections/SPEC.md`](../../docs/features/F02-provider-connections/SPEC.md)
