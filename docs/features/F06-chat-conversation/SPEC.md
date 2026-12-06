---
id: FEAT-006
title: "F06 — Chat and Conversation Manager"
domain: features
owner: application-developer
status: verified
last_updated: 2026-12-06
---

# F06 — Chat and Conversation Manager

## 1. Functional Scope & Purpose
F06 manages multi-conversation lifecycles, pinned conversations, automatic question-based titling, multimodal attachments (text, image, audio, website URLs), provider-filtered model switching, deterministic prompt composition, SSE streaming, cancellation, SQLite persistence, and an **Interactive Code Artifact & Direct Compilation Side Pane** for runnable code returned in conversation (`html`, `svg`, `javascript`, `python`).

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
- **Interactive Code Artifact Side Pane & Direct Compilation (`ChatCodeSandboxPane`)**:
  - **Automatic Code Detection (`code-artifact-parser.ts`)**: Parses fenced Markdown code blocks (` ```lang ... ``` `) in assistant replies using a bounded LRU cache so streaming updates remain fast and low-allocation.
  - **Right-Side Split Drawer**: When an assistant message completes (or the user clicks any code block card's `Open & Run` action), a dedicated Liquid Glass code viewer/editor + live execution pane opens to the right of the chat column.
  - **HTML / SVG / JS Direct Live Preview**: Renders inside an isolated `<iframe sandbox="allow-scripts">` (opaque `null` origin, zero `allow-same-origin`, `connect-src 'none'` sandbox CSP in Electron) backed by a bounded ephemeral preview cache (`POST /api/v1/code/preview` -> `GET /api/v1/code/preview/:token`, with `srcdoc` fallback when offline/testing) plus a bounded `postMessage` console ring buffer (`<= 100` entries).
  - **Python Direct Compile & Execute**: Compiles and runs simple Python snippets (`python` / `py`) via an **ephemeral isolated one-shot process** (`python -I -B -u`, scrubbed environment, ephemeral temp cwd deleted immediately on exit, `compile()` syntax check + bounded `exec()`, 5s default timeout, 64 KB output cap, single-flight per user) via `POST /api/v1/code/execute`, keeping **0 MB idle RAM** when not executing.
  - **RAM & Memory Optimization**: Single shared pane & single `<iframe>` instance mounted lazily with `v-if`, immediate resource/process cleanup on Close, Conversation switch, Chat clear, or unmount.
- **Unified Top Header, Custom Display Studio & Horizontal Edge Resizing (`chat-layout-prefs.ts`)**:
  - **Unified Top Header (`.chat-unified-header`)**: Full-width header spanning above the Conversation List, Chat Stream, and Code Runner modules, keeping clear of top-right floating window controls.
  - **Sidebar Footer Display & Layout Studio**: Expandable control panel at the bottom of `ChatConversationSidebar` featuring:
    - Highlighted **Custom Display** controls: **Center Code on Code Reply** (`centerCodeOnArtifact` — automatically places the Compiler & Preview pane in the center slot when code is returned), quick layout presets (`Side Runner` / `Center Runner`), and interactive **Module Order** customization (drag-and-drop or step arrows across `conversations`, `chat`, `sandbox` using CSS `order` without remounting DOM/iframe).
    - Conversation & density toggles: `Auto-Open Code Runner`, `Conversation Previews`, `Compact Chat Density`, and `Reset Layout & Widths`.
  - **Interactive Horizontal Edge Drag-to-Resize**: Hovering and dragging the facing border of the Conversation Sidebar (`200px`–`440px`) or Code Runner Pane (`280px`–`760px`) smoothly resizes widths (with pointer-event shielding over `<iframe>` during drag and double-click/keyboard reset).

## 3. REST Endpoints & HTTP Status Matrix
- `GET /api/v1/conversations` — `200 OK` (or `401` unauthenticated). List user conversations (`isPinned` / `updatedAt DESC`).
- `POST /api/v1/conversations` — `201 Created` (`200 OK`), `400` invalid payload, `401` unauthenticated.
- `PATCH /api/v1/conversations/:id` — `200 OK`, `404 conversation_not_found`, `400` invalid payload.
- `DELETE /api/v1/conversations/:id` — `200 OK`, `404 conversation_not_found`.
- `POST /api/v1/chat/fetch-url` — `200 OK`, `400 missing_url | url_fetch_failed` (SSRF private/loopback IP or non-HTTP(S) rejected).
- `POST /api/v1/chat/stream` / `POST /api/v1/chat/completions` — `200 OK` (SSE stream or JSON completion), `400 empty_message | missing_provider_key | invalid_request`, `401 unauthorized | provider_auth_error`, `403 csrf_invalid`, `404 agent_not_found`, `429 rate_limit_exceeded`, `499 request_cancelled`, `502 model_generation_failed`, `503 runtime_overloaded | runtime_crashed | runtime_unavailable`, `504 provider_timeout`.
- `POST /api/v1/chat/cancel` — `200 OK`, `400 missing_request_id`, `404` / no active request.
- `GET /api/v1/chat/messages?conversationId=...` & `POST /api/v1/chat/clear` — `200 OK` thread-scoped history & clear.
- `POST /api/v1/code/preview` — `200 OK`, `400 invalid_code_preview`, `401 unauthorized`, `413 payload_too_large` (ephemeral isolated HTML/SVG/JS preview token, max 128 KB, 5 min TTL).
- `GET /api/v1/code/preview/:token` — `200 OK` (`text/html; charset=utf-8`), `404 preview_not_found`.
- `DELETE /api/v1/code/preview/:token` — `200 OK` (immediate RAM eviction on pane close).
- `POST /api/v1/code/execute` — `200 OK` (`CodeExecutionResult`), `400 invalid_code_execution`, `401 unauthorized`, `503 python_unavailable`.

## 4. Requirements & Acceptance Criteria
- AC-01: Users can create, rename, pin/unpin, switch, and delete conversations from the Chat Panel menubar; changes persist across SQLite restarts.
- AC-02: Uncustomized conversations automatically derive a concise title from the first user question or attachment submitted.
- AC-03: Users can attach text, image, and audio files via picker, drag-and-drop, or clipboard paste, and paste `http(s)://` links directly in the prompt; URLs render as safe clickable hyperlinks and enrich AI context automatically.
- AC-04: Website URL fetcher rejects non-HTTP(S), localhost, and private-network targets; blocked links inside prompts degrade gracefully without failing chat turns.
- AC-05: Users can switch among live provider-supported models in the Chat header dropdown without stale model fallbacks polluting live catalogs.
- AC-06: Stalled provider calls abort within timeout (`504`) and UI Stop cancellation (`499`) resolves cleanly without cancelling concurrent chats.
- AC-07: Assistant replies containing runnable `html`, `svg`, `javascript`, or `python` fenced code blocks automatically open the right-hand Code Artifact Pane (and users can open any message's code block on demand).
- AC-08: Users can edit code directly in the side pane and compile/run HTML/SVG/JS in an isolated `<iframe sandbox="allow-scripts">` or compile/run Python via `POST /api/v1/code/execute` (`compile` syntax-check mode and `run` execution mode) with live output, console/stderr diagnostics, duration, and peak traced memory.
- AC-09: Untrusted HTML/JS snippets cannot access parent `window.desktopAPI`, session cookies, CSRF tokens, or localhost/external network APIs (`sandbox="allow-scripts"` without `allow-same-origin` + `connect-src 'none'`), and Python snippets run with `-I -B`, scrubbed env, temp dir cleanup, timeout kill, and 64 KB stream caps.
- AC-10: Closing the side pane, switching conversations, or clearing chat immediately unmounts the `<iframe>`, evicts server preview RAM, and aborts any running Python child process.
- AC-11: Chat Panel renders a unified top header above all active modules, a bottom-of-sidebar Display & Custom Layout Studio supporting module reordering and Auto-Center Code mode, and horizontal drag-to-resize handles on the Conversation Sidebar and Code Runner borders.

## Traceability & Cross-References

- **Feature ID**: `F-006` — **Chat, Conversation Manager & Multimodal Runtime**

### Related Diagrams
- **`D-COM-003`** (Companion Chat Request & Closed-Loop Tool Execution) — [`diagrams/companion/D-COM-003-chat-workflow.md`](../../../diagrams/companion/D-COM-003-chat-workflow.md)
- **`D-COM-005`** (Chat Code Artifact Side Pane & Isolated Compilation) — [`diagrams/companion/D-COM-005-chat-code-sandbox.md`](../../../diagrams/companion/D-COM-005-chat-code-sandbox.md)
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-002`** (Node.js & Python NDJSON v1.0 Streaming & Tool Mediation) — [`diagrams/ai-runtime/D-AI-002-node-python-communication.md`](../../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)
- **`D-AI-003`** (Provider SSE Delta Streaming & Error Normalization) — [`diagrams/ai-runtime/D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)
- **`D-AI-004`** (Python Sidecar Process Lifecycle & Crash Recovery) — [`diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md`](../../../diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md)

### Related Documents
- **`FEAT-006-CONV-DESIGN`** (F06 Design & Implementation Plan — Conversation Manager & Multimodal Chat) — [`docs/features/F06-chat-conversation/CONVERSATION-MANAGER-DESIGN.md`](CONVERSATION-MANAGER-DESIGN.md)
- **`ADR-0017`** (ADR-0017: Chat Code Sandbox Side Pane & Zero-Idle-RAM Execution Budget) — [`docs/architecture/decisions/ADR-0017-chat-code-sandbox-and-memory-budget.md`](../../architecture/decisions/ADR-0017-chat-code-sandbox-and-memory-budget.md)
- **`AI-CHAT-LIFECYCLE`** (Chat, Streaming, Tool Calling & Runtime Lifecycle Sequences) — [`docs/ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md`](../../ai/runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md)
- **`ARCH-TS-PY-PROTOCOL`** (TypeScript <-> Python NDJSON Protocol (v1.0)) — [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
- **`ADR-0004`** (ADR-0004: Hybrid TypeScript Control Plane and Python AI Sidecar Runtime) — [`docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md`](../../architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/conversations.routes.ts`](../../../apps/desktop/electron/server/routes/conversations.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/code-sandbox.routes.ts`](../../../apps/desktop/electron/server/routes/code-sandbox.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/conversation.service.ts`](../../../apps/desktop/electron/server/services/conversation.service.ts)
- **Code**: [`apps/desktop/electron/server/services/url-context.service.ts`](../../../apps/desktop/electron/server/services/url-context.service.ts)
- **Code**: [`apps/desktop/electron/server/services/code-sandbox.service.ts`](../../../apps/desktop/electron/server/services/code-sandbox.service.ts)
- **Code**: [`apps/desktop/electron/server/runtime/python-sidecar-gateway.ts`](../../../apps/desktop/electron/server/runtime/python-sidecar-gateway.ts)
- **Code**: [`apps/desktop/electron/server/provider-adapters.ts`](../../../apps/desktop/electron/server/provider-adapters.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../../apps/desktop/src/workspace/views/ChatView.vue)
- **Code**: [`apps/desktop/src/workspace/components/ChatConversationSidebar.vue`](../../../apps/desktop/src/workspace/components/ChatConversationSidebar.vue)
- **Code**: [`apps/desktop/src/workspace/components/ChatCodeSandboxPane.vue`](../../../apps/desktop/src/workspace/components/ChatCodeSandboxPane.vue)
- **Code**: [`apps/desktop/src/workspace/chat/attachment-processor.ts`](../../../apps/desktop/src/workspace/chat/attachment-processor.ts)
- **Code**: [`apps/desktop/src/workspace/chat/code-artifact-parser.ts`](../../../apps/desktop/src/workspace/chat/code-artifact-parser.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../../apps/desktop/tests/conversation-manager.spec.ts)
- **Test**: [`apps/desktop/tests/chat-code-sandbox.spec.ts`](../../../apps/desktop/tests/chat-code-sandbox.spec.ts)
- **Test**: [`apps/desktop/tests/chat-streaming-tools.spec.ts`](../../../apps/desktop/tests/chat-streaming-tools.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`apps/desktop/tests/ai-evaluation-suite.spec.ts`](../../../apps/desktop/tests/ai-evaluation-suite.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_multimodal_attachments.py`](../../../services/ai-runtime/tests/test_multimodal_attachments.py)
