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
Shows bidirectional NDJSON v1.0 streaming frames, inline prompt URL enrichment, LangGraph multi-turn orchestration (`thoughtSignature` round-trips), mid-turn TypeScript `ToolExecutor` mediation, confirmation gates, and full HTTP status codes across user and system edge cases.

## Diagram

```mermaid
sequenceDiagram
  autonumber
  actor User as User
  participant UI as Vue ChatView & store.ts
  participant TS as Node Control Plane (chat.routes.ts)
  participant URL as UrlContextService (SSRF Guard)
  participant ToolExec as ToolExecutor (TypeScript)
  participant Py as Python AI Sidecar (LangGraph)
  participant LLM as Gemini / OpenAI / Anthropic

  User->>UI: Send prompt (with files, images, or inline https:// links)
  UI->>TS: POST /api/v1/chat/stream (Bearer + X-CSRF-Token)

  alt Control Plane Pre-Check Failure (User / Auth / Config)
    TS-->>UI: 400 empty_message | 400 missing_provider_key | 401 unauthorized | 403 csrf_invalid | 404 agent_not_found | 429 rate_limit_exceeded | 503 runtime_overloaded
  else Pre-Checks Passed
    opt Inline http(s):// URLs detected in prompt
      TS->>URL: fetchWebsiteAttachment(url, 3.5s, SSRF check)
      URL-->>TS: Attach webpage excerpt (or silent skip if SSRF/offline)
    end
    TS->>TS: Persist user message & attachments in SQLite, decrypt key in memory
    TS-->>UI: 200 text/event-stream -> event: meta
    TS->>Py: stdin NDJSON: chat_request (ephemeral apiKey, history, attachments, tool specs)
    Py->>Py: LangGraph node prepare_context (null-safe toolCalls/attachments + MemoryRetriever)
    Py->>LLM: LangChain ChatGoogleGenerativeAI .astream() / adapter SSE

    alt Provider / Runtime Failure
      LLM-->>Py: 400 schema | 401/403 bad key | 429 quota | 5xx outage
      Py-->>TS: stdout NDJSON: error (400 / 401 / 429 / 500 internal_error / 502 / 504 timeout)
      TS-->>UI: SSE event: error (or 400/401/429/502/503/504 JSON on /completions)
    else Stream Active
      LLM-->>Py: SSE text chunks (skipping thought:true) + structured tool call + thoughtSignature
      Py-->>TS: stdout NDJSON: chat_delta
      TS-->>UI: SSE event: delta (render safe clickable hyperlinks)

      opt Model requests Structured Tool Call
        Py-->>TS: stdout NDJSON: tool_call_request (callId, toolNameOrId, arguments)
        TS->>ToolExec: execute(userId, toolId, { args, confirmed })
        alt Requires confirmation and unconfirmed
          ToolExec-->>TS: { success: false, error: "confirmation_required" }
          TS->>Py: stdin NDJSON: tool_call_result (confirmation_required)
          Py-->>TS: stdout NDJSON: chat_complete (finishReason: tool_confirmation_required)
          TS-->>UI: SSE event: tool_confirmation_required + done (Allow banner)
        else Tool validation / execution error (unknown_tool | invalid_arguments | execution_timeout)
          ToolExec-->>TS: { success: false, error }
          TS->>Py: stdin NDJSON: tool_call_result (error)
          Py->>LLM: LangGraph Turn 2 (ToolMessage + thoughtSignature preserved)
        else Authorized & schema valid
          ToolExec-->>TS: { success: true, result }
          TS->>Py: stdin NDJSON: tool_call_result (success)
          Py->>LLM: LangGraph Turn 2 (ToolMessage + thoughtSignature preserved)
          LLM-->>Py: Final streamed tokens
          Py-->>TS: stdout NDJSON: chat_delta + chat_complete
          TS-->>UI: 200 SSE event: done (persist assistant msg, sync Avatar Stage if expression)
        end
      end
    end
  end

  opt User clicks Stop or disconnects
    UI->>TS: POST /api/v1/chat/cancel { requestId }
    TS->>Py: stdin NDJSON: cancel_request { targetRequestId }
    Py->>Py: Cancel target asyncio.Task only (concurrent chats unaffected)
    Py-->>TS: stdout NDJSON: error (499 request_cancelled)
    TS-->>UI: Cancel resolved cleanly (499 / stream aborted)
  end
```

## Components
- `stdin / stdout Pipes`: Reserved strictly for NDJSON v1.0 frames (`16 MB` line budget; redacted colored logs emit solely to `stderr`).
- `LangGraph StateGraph`: `prepare_context -> call_model -> execute_tools -> finalize`, retaining `AIMessage.__gemini_function_call_thought_signatures__` cleanly across turns.
- `ToolBridge`: Suspends Python turn until TypeScript `ToolExecutor` enforces permission gates and returns `tool_call_result`.

## Traceability & Cross-References

### Related Features
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`F-008`** (Tools Registry & Authorization Gate) — [`FEAT-008` | `docs/features/F08-tools-permissions/SPEC.md`](../../docs/features/F08-tools-permissions/SPEC.md)

### Related Documents
- **`ARCH-TS-PY-PROTOCOL`** (TypeScript <-> Python NDJSON Protocol (v1.0)) — [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- **`AI-CHAT-LIFECYCLE`** (Chat, Streaming, Tool Calling & Runtime Lifecycle Sequences) — [`docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md`](../../docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md)
- **`AI-TOOLS`** (Structured Tool Calling Security Boundary) — [`docs/ai/tools/tool-calling-boundary.md`](../../docs/ai/tools/tool-calling-boundary.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/runtime/python-sidecar-gateway.ts`](../../apps/desktop/electron/server/runtime/python-sidecar-gateway.ts)
- **Code**: [`apps/desktop/electron/server/tool-executor.ts`](../../apps/desktop/electron/server/tool-executor.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/protocol/ndjson.py`](../../services/ai-runtime/src/ycw_runtime/protocol/ndjson.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/protocol/langchain_codec.py`](../../services/ai-runtime/src/ycw_runtime/protocol/langchain_codec.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/runtime/tool_bridge.py`](../../services/ai-runtime/src/ycw_runtime/runtime/tool_bridge.py)
- **Test**: [`apps/desktop/tests/ai-runtime-contracts.spec.ts`](../../apps/desktop/tests/ai-runtime-contracts.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_ndjson_e2e_process.py`](../../services/ai-runtime/tests/test_ndjson_e2e_process.py)
- **Test**: [`services/ai-runtime/tests/test_multimodal_attachments.py`](../../services/ai-runtime/tests/test_multimodal_attachments.py)
