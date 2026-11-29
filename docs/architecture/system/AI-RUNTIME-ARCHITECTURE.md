---
id: ARCH-AI-RUNTIME
title: "Target AI Runtime Architecture"
domain: architecture
owner: system-architect
status: verified
last_updated: 2026-11-29
---

# Target AI Runtime Architecture

## 1. Architectural Principle: Two-Plane Separation
YourCustomWaifu separates **Security, Persistence & Desktop Authority** (TypeScript) from **AI Execution, Streaming & Inference** (Python):

1. **TypeScript Control Plane (`apps/desktop/electron/server/`)**:
   - Owns HTTP APIs, CORS/CSRF protection, sliding-window rate limiting, correlation IDs, authentication/sessions (`AuthService`), SQLite schema & queries (`CompanionRepository`, `database.ts`), encrypted secret vault (`crypto.ts`, Electron `safeStorage`), and tool authorization/confirmation (`ToolExecutor`).
   - Decomposed into cohesive modules:
     - `http/http-helpers.ts`: Security headers, CORS, JSON parsing, SSE emitter, rate limiting, domain error mapping.
     - `routes/*.routes.ts`: Domain-scoped HTTP handlers (`auth`, `users-secrets`, `providers`, `chat`, `companion`, `tools`, `runtime`, `health-assets`).
     - `services/`: `ContextComposerService`, `ConversationService`, `logger.ts` (secret-scrubbed stderr JSON logger).
     - `runtime/`: `AIRuntimeGateway`, `RequestRegistry`, `RuntimeLifecycleManager`, `LocalTSRuntimeGateway`, `PythonSidecarGateway`, `python-interpreter.ts`.
2. **Independent Python AI Runtime (`services/ai-runtime/`)**:
   - Long-lived `asyncio` sidecar process communicating via versioned NDJSON (`v1.0`) over `stdin`/`stdout`.
   - Zero direct access to SQLite, `kms-master.enc`, Electron APIs, or local filesystem tools.
   - Modules:
     - `runtime/manager.py` & `tool_bridge.py`: Lifecycle, handshake, health telemetry, bounded `Semaphore` + queue backpressure, isolated per-request `asyncio.Task` cancellation, mid-turn tool mediation.
     - `providers/`: `GeminiProviderAdapter` standardized on official LangChain `ChatGoogleGenerativeAI` (`langchain-google-genai`, zero manual payload/SSE code, zero hardcoded model fallbacks); OpenAI/Anthropic remain decoupled `ProviderAdapter`s ready for incremental migration.
     - `orchestration/`: `compose_system_prompt`, `to_langchain_messages`, `YcwProviderChatModel` (LangChain `BaseChatModel` with `tenacity` retry), and LangGraph `StateGraph`-based `AgentRunner` loop (`prepare_context -> call_model -> execute_tools -> finalize`).
     - `protocol/ndjson.py` & `logging_setup.py`: Fast `orjson` NDJSON framing on `stdout`, secret-redacted ANSI-colored concise logs on `stderr` passed cleanly through `PythonSidecarGateway` without double-wrapping.
     - `memory/`: Hybrid lexical + semantic vector scoring (`HashedBoWEmbeddingProvider` with ONNX/remote embedding interface) + `maxChars` context compression over TypeScript-supplied SQLite candidates.
     - `compute/backend.py`: Isolated math/tokenization protocol ready for future Rust **PyO3 + Maturin** acceleration (`ycw_native`) without modifying upstream orchestration.

## 2. Security Boundaries
- **API Keys**: Decrypted only inside TypeScript in-memory right before forwarding an individual request; never persisted to disk, environment variables, or logs inside Python.
- **Tool Authorization**: Python only emits `tool_call_request`. TypeScript enforces `enabled`, `permissionLevel`, `requiresConfirmation`, JSON parameter schema, 5s timeout, and 64 KB output ceiling.
- **Stream Separation**: `stdout` carries exclusively NDJSON protocol frames; logs emit to `stderr` after recursive regex + key redaction.

## Traceability & Cross-References

### Related Features
- **`F-002`** (AI Provider Connections & Key Vault) — [`FEAT-002` | `docs/features/F02-provider-connections/SPEC.md`](../../features/F02-provider-connections/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../features/F06-chat-conversation/SPEC.md)
- **`F-007`** (Memory Vault & Hybrid Retrieval) — [`FEAT-007` | `docs/features/F07-memory/SPEC.md`](../../features/F07-memory/SPEC.md)
- **`F-008`** (Tools Registry & Authorization Gate) — [`FEAT-008` | `docs/features/F08-tools-permissions/SPEC.md`](../../features/F08-tools-permissions/SPEC.md)

### Related Diagrams
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-004`** (Python Sidecar Process Lifecycle & Crash Recovery) — [`diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md`](../../../diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/server.ts`](../../../apps/desktop/electron/server/server.ts)
- **Code**: [`apps/desktop/electron/server/runtime/runtime-lifecycle.ts`](../../../apps/desktop/electron/server/runtime/runtime-lifecycle.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/runtime/manager.py`](../../../services/ai-runtime/src/ycw_runtime/runtime/manager.py)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py`](../../../services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py)
