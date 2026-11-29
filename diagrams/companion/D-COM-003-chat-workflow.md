---
id: D-COM-003
title: Companion Chat Request & Closed-Loop Tool Execution
domain: companion
type: sequence
status: verified
owner: ai-engineer
related_docs:
  - docs/features/F06-chat-conversation/SPEC.md
  - docs/features/F08-tools-permissions/SPEC.md
related_features:
  - F06-CHAT
  - F08-TOOLS
last_verified: 2026-11-29
---

# Companion Chat Request & Closed-Loop Tool Execution

## Purpose
End-to-end companion chat turn sequence including inline prompt URL detection, multimodal file ingestion, LangGraph execution through `PythonSidecarGateway`, bidirectional `ToolExecutor` authorization, clickable safe hyperlinks, and full HTTP error status mapping.

## Diagram

```mermaid
sequenceDiagram
  autonumber
  actor User as User
  participant UI as Workspace Chat UI (ChatView.vue)
  participant Store as Pinia Store (store.ts)
  participant Server as Control Plane (chat.routes.ts)
  participant URL as UrlContextService
  participant Repo as CompanionRepository (SQLite)
  participant ToolExec as ToolExecutor (tool-executor.ts)
  participant Runtime as Python Sidecar (LangGraph) / TS Gateway
  participant Provider as Remote AI Provider

  User->>UI: Type prompt (with inline URLs) / Drop images, audio, text
  UI->>UI: Live-detect inline http(s):// links (clickable preview pills)
  User->>UI: Press Enter or Send
  UI->>Store: sendChatMessage(content)
  Store->>UI: Render optimistic user bubble (URLs as clickable hyperlinks)
  Store->>Server: POST /api/v1/chat/stream { message, attachments, model, provider, conversationId }

  alt Validation / Session / Rate-Limit Rejection
    Server-->>Store: 400 empty_message | 400 missing_provider_key | 401 unauthorized | 403 csrf_invalid | 404 agent_not_found | 429 rate_limit_exceeded | 503 runtime_overloaded
    Store->>UI: Display dismissible error banner
  else Authorized Request
    opt Inline http(s):// URLs present in prompt
      Server->>URL: fetchWebsiteAttachment(url, 3.5s, SSRF check)
      URL-->>Server: Attach title + sanitized text excerpt (skip gracefully if blocked/unreachable)
    end
    Server->>Repo: Persist User Message + attachments; auto-title conversation if default
    Server->>Repo: Fetch active Agent, Skills, Rules, Memories & bounded history (last 12 msgs)
    Server->>ToolExec: Enrich active Tool schemas
    Server-->>Store: 200 text/event-stream -> event: meta

    Server->>Runtime: executeChatTurn (LangGraph StateGraph + ChatGoogleGenerativeAI)
    Runtime->>Provider: HTTPS POST (key in header, finite timeout)

    alt Provider / Runtime Failure
      Provider-->>Runtime: 400 schema | 401/403 bad key | 429 quota | timeout | crash
      Runtime-->>Server: Mapped error (400 / 401 / 429 / 499 / 500->502 / 503 / 504)
      Server-->>Store: SSE event: error (mapped HTTP status & code)
      Store->>UI: Render error banner cleanly without losing user prompt
    else 200 Stream & Tool Loop Succeeded
      Provider-->>Runtime: Tokens + optional structured tool call (+ thoughtSignature)
      opt Model requests Tool Call
        Runtime-->>Server: tool_call_request
        Server->>ToolExec: execute(userId, toolId, { args, confirmed })
        alt confirmation_required
          ToolExec-->>Server: { success: false, code: "confirmation_required" }
          Server-->>Store: SSE event: tool_confirmation_required
          Store->>UI: Render Allow confirmation banner
        else Authorized & valid args
          ToolExec-->>Server: { success: true, result }
          Server-->>Runtime: tool_call_result
          Runtime->>Provider: Turn 2 (ToolMessage + thoughtSignature)
          Provider-->>Runtime: Final synthesized reply
        end
      end
      Server->>Repo: Persist Assistant Message to SQLite
      Server-->>Store: 200 SSE event: done { message, conversation, usage, toolExecutions }
      Store->>UI: Update bubble (render clickable safe hyperlinks) & sync Avatar Stage expression
    end
  end
```

## Components
- `ChatView.vue`: Tokenizes `http(s)://` URLs via `tokenizeMessageLinks` without `v-html` (blocking `javascript:` / `data:` XSS); opens links via Electron `setWindowOpenHandler` (`shell.openExternal`).
- `chat.routes.ts`: Enforces session/CSRF/rate-limit checks, extracts inline prompt URLs safely via `UrlContextService`, and maps runtime failures deterministically.

## Traceability & Cross-References

### Related Features
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`F-008`** (Tools Registry & Authorization Gate) — [`FEAT-008` | `docs/features/F08-tools-permissions/SPEC.md`](../../docs/features/F08-tools-permissions/SPEC.md)

### Related Documents
- **`FEAT-006`** (F06 — Chat and Conversation Manager) — [`docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`FEAT-006-CONV-DESIGN`** (F06 Design & Implementation Plan — Conversation Manager & Multimodal Chat) — [`docs/features/F06-chat-conversation/CONVERSATION-MANAGER-DESIGN.md`](../../docs/features/F06-chat-conversation/CONVERSATION-MANAGER-DESIGN.md)

### Source Code & Tests
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../apps/desktop/src/workspace/views/ChatView.vue)
- **Code**: [`apps/desktop/src/workspace/components/ChatConversationSidebar.vue`](../../apps/desktop/src/workspace/components/ChatConversationSidebar.vue)
- **Code**: [`apps/desktop/src/stores/store.ts`](../../apps/desktop/src/stores/store.ts)
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/conversations.routes.ts`](../../apps/desktop/electron/server/routes/conversations.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/url-context.service.ts`](../../apps/desktop/electron/server/services/url-context.service.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../apps/desktop/tests/conversation-manager.spec.ts)
- **Test**: [`apps/desktop/tests/companion-ui.spec.ts`](../../apps/desktop/tests/companion-ui.spec.ts)
