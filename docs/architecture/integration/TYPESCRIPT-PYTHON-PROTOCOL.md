---
id: ARCH-TS-PY-PROTOCOL
title: "TypeScript <-> Python NDJSON Protocol (v1.0)"
domain: architecture
owner: system-architect
status: verified
last_updated: 2026-11-29
---

# TypeScript <-> Python NDJSON Protocol (`v1.0`)

Machine-readable JSON Schemas live in [`schemas/ai-runtime/`](../../../schemas/ai-runtime/README.md) and mirrored TypeScript types live in [`packages/platform-contracts/src/index.ts`](../../../packages/platform-contracts/src/index.ts).

## 1. Wire Framing
- **Transport**: Bidirectional UTF-8 **NDJSON** (one compact JSON object per `\n` line) over `stdin` (TypeScript -> Python) and `stdout` (Python -> TypeScript).
- **Network footprint**: Zero listening TCP ports opened on the desktop host.
- **Envelope (`protocol-envelope.schema.json`)**:
  ```json
  {
    "protocolVersion": "1.0",
    "type": "chat_request",
    "requestId": "chat_...",
    "correlationId": "corr-...",
    "timestamp": "2026-11-29T00:00:00Z",
    "payload": {}
  }
  ```

## 2. Frame Catalog
| Direction | Type | Purpose |
|---|---|---|
| TS -> Py | `handshake` | Negotiates client version & max concurrent request limit |
| Py -> TS | `handshake_ack` | Confirms runtime version, Python version, PID, capabilities |
| TS -> Py | `health_check` | Queries active/queued requests, RSS MB, CPU %, uptime |
| Py -> TS | `health_status` | Returns runtime health snapshot |
| TS -> Py | `provider_test_request` | Tests provider key connectivity inside Python `httpx` pool |
| Py -> TS | `provider_test_result` | Returns `{ success, availableModels, errorMessage, latencyMs }` |
| TS -> Py | `chat_request` | Carries ephemeral API key (empty allowed for `local` provider with `modelPath`), prompt context, history, candidate memories, tool specs, and per-model tuning parameters (`temperature`, `maxTokens`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `repeatPenalty`, `contextLength`) |
| Py -> TS | `chat_delta` | Streams `text_delta`, `tool_status`, and `usage_delta` increments |
| Py -> TS | `tool_call_request` | Pauses LLM turn and requests TypeScript `ToolExecutor` validation/execution |
| TS -> Py | `tool_call_result` | Returns execution outcome or `confirmation_required` rejection |
| Py -> TS | `chat_complete` | Final turn summary (`content`, `finishReason`, `usage`, `toolExecutions`, `pendingConfirmations`) |
| TS -> Py | `memory_rank_request` | Sends query + TypeScript SQLite memory candidates for hybrid ranking |
| Py -> TS | `memory_rank_result` | Returns scored items + compressed `maxChars` summary |
| TS -> Py | `vision_load_model` | Loads a single ONNX YOLO model into Python VisionEngine (unloads prior session first) |
| Py -> TS | `vision_load_result` | Confirms loaded model metadata, execution provider, and RAM footprint |
| TS -> Py | `vision_unload_model` | Explicitly releases active ONNX InferenceSession and triggers `gc.collect()` |
| Py -> TS | `vision_unload_result` | Confirms model unloaded and reports reclaimed RSS MB |
| TS -> Py | `vision_infer_frame` | Sends resized JPEG frame + per-model YOLO parameters (`detection` / `segmentation` / `pose`) |
| Py -> TS | `vision_infer_result` | Returns detections, compact polygon masks, 17 keypoints, timings, and RSS MB |
| TS -> Py | `cancel_request` | Cancels in-flight `targetRequestId` `asyncio.Task` immediately |
| Py -> TS | `error` | Isolated error scoped to a single `requestId` (`runtime_overloaded`, `provider_timeout`, `request_cancelled`, etc.) |
| TS -> Py / Py -> TS | `shutdown` / `shutdown_ack` | Drains active tasks, closes HTTP pool, cleanly exits PID (`code 0`) |

## 3. Tool Calling State Flow
1. Python calls LLM provider with native structured `tools` / `functionDeclarations`.
2. When LLM emits a tool call (`callId`, `name`, `arguments`), Python emits `tool_call_request` and awaits `tool_call_result` on `ToolBridge`.
3. TypeScript calls `ToolExecutor.execute(...)`:
   - If `requiresConfirmation` is true and `callId` is not in `confirmedToolCallIds`, TypeScript returns `confirmation_required`. Python pauses cleanly with `finishReason: "tool_confirmation_required"` and returns `pendingConfirmations` so Workspace UI prompts the user (`Allow` / dismiss).
   - Once allowed/authorized, TypeScript returns the tool result JSON; Python appends the structured `tool` turn and completes synthesis.

## Traceability & Cross-References

### Related Features
- **`F-002`** (AI Provider Connections & Key Vault) — [`FEAT-002` | `docs/features/F02-provider-connections/SPEC.md`](../../features/F02-provider-connections/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../features/F06-chat-conversation/SPEC.md)
- **`F-007`** (Memory Vault & Hybrid Retrieval) — [`FEAT-007` | `docs/features/F07-memory/SPEC.md`](../../features/F07-memory/SPEC.md)
- **`F-008`** (Tools Registry & Authorization Gate) — [`FEAT-008` | `docs/features/F08-tools-permissions/SPEC.md`](../../features/F08-tools-permissions/SPEC.md)

### Related Diagrams
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-002`** (Node.js & Python NDJSON v1.0 Streaming & Tool Mediation) — [`diagrams/ai-runtime/D-AI-002-node-python-communication.md`](../../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)
- **`D-AI-003`** (Provider SSE Delta Streaming & Error Normalization) — [`diagrams/ai-runtime/D-AI-003-streaming-sequence.md`](../../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md)

### Source Code & Tests
- **Code**: [`packages/platform-contracts/src/index.ts`](../../../packages/platform-contracts/src/index.ts)
- **Code**: [`apps/desktop/electron/server/runtime/python-sidecar-gateway.ts`](../../../apps/desktop/electron/server/runtime/python-sidecar-gateway.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/protocol/models.py`](../../../services/ai-runtime/src/ycw_runtime/protocol/models.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/protocol/ndjson.py`](../../../services/ai-runtime/src/ycw_runtime/protocol/ndjson.py)
- **Test**: [`apps/desktop/tests/ai-runtime-contracts.spec.ts`](../../../apps/desktop/tests/ai-runtime-contracts.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_ndjson_e2e_process.py`](../../../services/ai-runtime/tests/test_ndjson_e2e_process.py)
