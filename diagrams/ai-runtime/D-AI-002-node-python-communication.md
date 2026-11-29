---
id: D-AI-002
title: Node.js & Python NDJSON v1.0 Streaming & Tool Mediation
domain: ai-runtime
type: sequence
status: verified
owner: ai-engineer
related_docs:
  - docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md
  - docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md
related_features:
  - F06-CHAT
  - F08-TOOLS
last_verified: 2026-11-29
---

# Node.js & Python NDJSON v1.0 Streaming & Tool Mediation

## Purpose
Shows bidirectional NDJSON v1.0 streaming frames, mid-turn TypeScript `ToolExecutor` mediation, confirmation gate, and cancellation.

## Diagram

```mermaid
sequenceDiagram
  autonumber
  actor User as User
  participant UI as Vue ChatView & store.ts
  participant TS as Node Control Plane (TypeScript)
  participant ToolExec as ToolExecutor (TypeScript)
  participant Py as Python AI Sidecar (asyncio)
  participant LLM as Remote Provider API (SSE)

  User->>UI: Send chat message
  UI->>TS: POST /api/v1/chat/stream (Bearer + X-CSRF-Token)
  TS->>TS: Validate session, persist user msg, decrypt API key in memory
  TS->>Py: stdin NDJSON: chat_request (ephemeral apiKey, context, candidateMemories, tool specs)
  Py->>Py: Rank/compress memories & compose system prompt
  Py->>LLM: Async SSE POST (native structured tools, key in header)
  LLM-->>Py: SSE text chunks + structured tool call
  Py-->>TS: stdout NDJSON: chat_delta
  TS-->>UI: SSE event: delta (live text bubble)

  Py-->>TS: stdout NDJSON: tool_call_request (callId, toolNameOrId, arguments)
  TS->>ToolExec: execute(userId, toolId, { args, confirmed })
  alt Requires confirmation and unconfirmed
    ToolExec-->>TS: { success: false, error: "confirmation_required" }
    TS->>Py: stdin NDJSON: tool_call_result (confirmation_required)
    Py-->>TS: stdout NDJSON: chat_complete (finishReason: tool_confirmation_required)
    TS-->>UI: SSE event: tool_confirmation_required + done
  else Authorized & schema valid
    ToolExec-->>TS: { success: true, result }
    TS->>Py: stdin NDJSON: tool_call_result (success)
    Py->>LLM: Async SSE POST (append native tool result message)
    LLM-->>Py: Final streamed tokens
    Py-->>TS: stdout NDJSON: chat_delta + chat_complete
    TS-->>UI: SSE event: done (persist assistant msg, sync Avatar Stage if expression)
  end

  opt User clicks Stop
    UI->>TS: POST /api/v1/chat/cancel { requestId }
    TS->>Py: stdin NDJSON: cancel_request { targetRequestId }
    Py->>Py: Cancel target asyncio.Task only (concurrent chats unaffected)
    Py-->>TS: stdout NDJSON: error (request_cancelled)
  end
```

## Components
- stdin / stdout Pipes: Reserved strictly for NDJSON v1.0 frames (logs go exclusively to stderr).
- ToolBridge: Suspends Python turn until TypeScript returns `tool_call_result`.

## Related Documents
- [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- [`docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md`](../../docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md)
