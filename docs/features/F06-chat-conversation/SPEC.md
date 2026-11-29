---
id: FEAT-006
title: "F06 — Chat and Conversation Manager"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F06 — Chat and Conversation Manager

## 1. Functional Scope & Purpose
F06 manages multi-conversation lifecycles, pinned conversations, automatic question-based titling, multimodal attachments (text, image, audio, website URLs), provider-filtered model switching, deterministic prompt composition, SSE streaming, cancellation, and SQLite persistence.

## 2. Conversation Manager Capabilities (As-Built Target)
- **Chat Panel Menubar (`ChatConversationSidebar`)**: Collapsible left drawer inside Workspace Chat Panel with:
  - **New Conversation** action creating a fresh thread and switching context cleanly.
  - **Pinned Section (`isPinned = true`)**: Quick-access list of user-pinned threads.
  - **Conversations List**: Ordered by `updatedAt DESC` displaying auto-generated titles from the user's first question/prompt (until manually renamed via `titleCustomized`).
  - **Inline Actions**: Pin / Unpin, Rename, Delete (deleting active thread selects next available thread or opens a clean new thread).
- **Multimodal & Inline Prompt Links (`text`, `image`, `audio`, `url`)**:
  - Text, image, and audio files are added via **File Picker**, **Drag & Drop**, or **Clipboard Image Paste**.
  - Website links (`http://` / `https://`) are pasted/typed **directly inside the chat prompt** (zero separate attach-link modal required). The UI displays live clickable link pills (`#chat-detected-links`), renders URLs in all chat bubbles as safe clickable hyperlinks (`target="_blank"`, `rel="noopener noreferrer"` delegated to `shell.openExternal`, blocking `javascript:`/`data:`), and the backend automatically extracts up to 3 public URLs per message via `UrlContextService` (SSRF-guarded, 3.5s timeout, graceful fallback if remote host refuses automated fetch).
  - Routed seamlessly through `PythonSidecarGateway` (`LangGraph StateGraph` + `ChatGoogleGenerativeAI` with null-safe `toolCalls`/`attachments` coercion and 16 MB NDJSON pipe) and `LocalTSRuntimeGateway`.
- **Context Bounds, Streaming & Cancellation**:
  - Conversation history window bounded cleanly to the last 12 turns; 30s default timeout; client/UI `Stop` cancellation (`POST /api/v1/chat/cancel`).

## 3. REST Endpoints & HTTP Status Matrix
- `GET /api/v1/conversations` — `200 OK` (or `401` unauthenticated). List user conversations (`isPinned` / `updatedAt DESC`).
- `POST /api/v1/conversations` — `201 Created` (`200 OK`), `400` invalid payload, `401` unauthenticated.
- `PATCH /api/v1/conversations/:id` — `200 OK`, `404 conversation_not_found`, `400` invalid payload.
- `DELETE /api/v1/conversations/:id` — `200 OK`, `404 conversation_not_found`.
- `POST /api/v1/chat/fetch-url` — `200 OK`, `400 missing_url | url_fetch_failed` (SSRF private/loopback IP or non-HTTP(S) rejected).
- `POST /api/v1/chat/stream` / `POST /api/v1/chat/completions` — `200 OK` (SSE stream or JSON completion), `400 empty_message | missing_provider_key | invalid_request`, `401 unauthorized | provider_auth_error`, `403 csrf_invalid`, `404 agent_not_found`, `429 rate_limit_exceeded`, `499 request_cancelled`, `502 model_generation_failed`, `503 runtime_overloaded | runtime_crashed | runtime_unavailable`, `504 provider_timeout`.
- `POST /api/v1/chat/cancel` — `200 OK`, `400 missing_request_id`, `404` / no active request.
- `GET /api/v1/chat/messages?conversationId=...` & `POST /api/v1/chat/clear` — `200 OK` thread-scoped history & clear.

## 4. Requirements & Acceptance Criteria
- AC-01: Users can create, rename, pin/unpin, switch, and delete conversations from the Chat Panel menubar; changes persist across SQLite restarts.
- AC-02: Uncustomized conversations automatically derive a concise title from the first user question or attachment submitted.
- AC-03: Users can attach text, image, and audio files via picker, drag-and-drop, or clipboard paste, and paste `http(s)://` links directly in the prompt; URLs render as safe clickable hyperlinks and enrich AI context automatically.
- AC-04: Website URL fetcher rejects non-HTTP(S), localhost, and private-network targets; blocked links inside prompts degrade gracefully without failing chat turns.
- AC-05: Users can switch among live provider-supported models in the Chat header dropdown without stale model fallbacks polluting live catalogs.
- AC-06: Stalled provider calls abort within timeout (`504`) and UI Stop cancellation (`499`) resolves cleanly without cancelling concurrent chats.

## Traceability & Cross-References

- **Feature ID**: `F-006` — **Chat, Conversation Manager & Multimodal Runtime**

### Related Diagrams
- **`D-COM-003`** (Companion Chat Request & Closed-Loop Tool Execution) — [`diagrams/companion/D-COM-003-chat-workflow.md`](../../../diagrams/companion/D-COM-003-chat-workflow.md)
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-002`** (Node.js & Python NDJSON v1.0 Streaming & Tool Mediation) — [`diagrams/ai-runtime/D-AI-002-node-python-communication.md`](../../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)
- **`D-AI-003`** (Provider SSE Delta Streaming & Error Normalization) — [`diagrams/ai-runtime/D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)
- **`D-AI-004`** (Python Sidecar Process Lifecycle & Crash Recovery) — [`diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md`](../../../diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md)

### Related Documents
- **`FEAT-006-CONV-DESIGN`** (F06 Design & Implementation Plan — Conversation Manager & Multimodal Chat) — [`docs/features/F06-chat-conversation/CONVERSATION-MANAGER-DESIGN.md`](CONVERSATION-MANAGER-DESIGN.md)
- **`AI-CHAT-LIFECYCLE`** (Chat, Streaming, Tool Calling & Runtime Lifecycle Sequences) — [`docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md`](../../ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md)
- **`ARCH-TS-PY-PROTOCOL`** (TypeScript <-> Python NDJSON Protocol (v1.0)) — [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- **`ADR-0004`** (ADR-0004: Hybrid TypeScript Control Plane and Python AI Sidecar Runtime) — [`docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md`](../../architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/conversations.routes.ts`](../../../apps/desktop/electron/server/routes/conversations.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/conversation.service.ts`](../../../apps/desktop/electron/server/services/conversation.service.ts)
- **Code**: [`apps/desktop/electron/server/services/url-context.service.ts`](../../../apps/desktop/electron/server/services/url-context.service.ts)
- **Code**: [`apps/desktop/electron/server/runtime/python-sidecar-gateway.ts`](../../../apps/desktop/electron/server/runtime/python-sidecar-gateway.ts)
- **Code**: [`apps/desktop/electron/server/provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../../apps/desktop/src/workspace/views/ChatView.vue)
- **Code**: [`apps/desktop/src/workspace/components/ChatConversationSidebar.vue`](../../../apps/desktop/src/workspace/components/ChatConversationSidebar.vue)
- **Code**: [`apps/desktop/src/workspace/chat/attachment-processor.ts`](../../../apps/desktop/src/workspace/chat/attachment-processor.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../../apps/desktop/tests/conversation-manager.spec.ts)
- **Test**: [`apps/desktop/tests/chat-streaming-tools.spec.ts`](../../../apps/desktop/tests/chat-streaming-tools.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`apps/desktop/tests/ai-evaluation-suite.spec.ts`](../../../apps/desktop/tests/ai-evaluation-suite.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_multimodal_attachments.py`](../../../services/ai-runtime/tests/test_multimodal_attachments.py)
