---
title: "Chat, Streaming, Tool Calling & Runtime Lifecycle Sequences"
domain: ai
owner: ai-engineer
status: verified
last_updated: 2026-11-29
---

# Chat, Streaming, Tool Calling & Runtime Lifecycle Sequences

Mermaid diagram sources:
- [`D-AI-002-node-python-communication.md`](../../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)
- [`D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)
- [`D-AI-004-runtime-lifecycle.md`](../../../diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md)

## 1. Sidecar Startup & Handshake
1. Electron Main calls `createManagedServer({ db })` -> `AutoSelectAIRuntimeGateway` / `PythonSidecarGateway`.
2. `python-interpreter.ts` resolves Python `>= 3.11` (`YCW_PYTHON_BIN`, `.venv`, or `py -3.12`) and spawns `python -u -m ycw_runtime.main`.
3. Node sends `handshake` (`protocolVersion: "1.0"`, `maxConcurrentRequests`); Python responds with `handshake_ack` containing `runtimeVersion`, `pythonVersion`, `pid`, and `capabilities`.

## 2. Streaming Chat + Bidirectional Structured Tool Calling
1. Vue Workspace (`store.ts`) sends `POST /api/v1/chat/stream` with `X-CSRF-Token`, `Authorization: Bearer`, and `requestId`.
2. Node Control Plane authenticates session, persists user message in `vrm.db`, loads active agent/rules/skills/candidate memories/tool specs, decrypts API key in memory, and sends `chat_request` to Python over NDJSON `stdin`.
3. Python `MemoryRetriever` scores and compresses candidate memories within `maxChars`, composes prompt context, and streams the LLM provider via pooled `httpx.AsyncClient` SSE.
4. Text chunks emit `chat_delta` frames over `stdout` -> Node forwards SSE `delta` events to Vue Workspace live.
5. If LLM returns a structured tool call (`functionCall` / `tool_calls` / `tool_use`):
   - Python pauses turn and sends `tool_call_request` (`callId`, `toolNameOrId`, `arguments`) to Node.
   - Node runs `ToolExecutor.execute(userId, toolId, { args, confirmed })`.
   - If `requiresConfirmation` is enabled and unconfirmed, Node returns `confirmation_required`; Python finishes turn with `finishReason: "tool_confirmation_required"`, and Vue renders the `Allow` confirmation banner (`confirmToolExecution`).
   - Otherwise, Node executes the handler and returns `tool_call_result` to Python, which appends the native `tool` response turn and streams the final answer + `chat_complete`.
6. When `avatar_expression` succeeds, `store.ts` invokes `desktopAPI.stage.updateConfig` to update the independent Avatar Stage.

## 3. Cancellation & Crash Recovery
- Clicking **Stop** in ChatView aborts the browser `fetch` and posts `POST /api/v1/chat/cancel` -> Node sends `cancel_request` -> Python cancels the exact `asyncio.Task` (`request_cancelled`) without affecting concurrent chats.
- If the Python sidecar crashes unexpectedly (`exit` event while not disposed), Node rejects currently pending requests with `runtime_crashed` (`503`) and automatically spawns + handshakes a clean replacement sidecar on the next request.
- On `will-quit` (`SIGTERM`/`SIGINT`), Node sends `shutdown`, receives `shutdown_ack`, closes stdin, and runs `closeDatabase()`.
