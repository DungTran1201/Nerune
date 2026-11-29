---
id: ADR-0004
title: "ADR-0004: Hybrid TypeScript Control Plane and Python AI Sidecar Runtime"
domain: architecture
owner: system-architect
status: verified
last_updated: 2026-11-29
---

# ADR-0004: Hybrid TypeScript Control Plane and Python AI Sidecar Runtime

- **Status**: Accepted (Supersedes AI execution portions of ADR-0002; preserves ADR-0002 SQLite & Auth Control Plane)
- **Date**: 2026-11-29
- **Owners**: System Architect, Backend Engineer, Python AI Engineer, Security Reviewer

---

## Context

`apps/desktop/electron/server/server.ts` has grown into a monolithic 1,421-line HTTP handler combining authentication, CRUD domain persistence, multi-layer prompt composition, lexical memory lookup, provider REST calls, and a regex-based Markdown ` ```tool_call``` ` loop. Scaling YourCustomWaifu toward multi-turn structured tool calling, token-level streaming, semantic/vector memory retrieval, local ONNX/PyTorch models, and future Rust/PyO3 compute kernels directly inside Electron's Node process risks blocking desktop lifecycle paths and tangling security boundaries.

At the same time, security invariants require that authentication, SQLite persistence (`node:sqlite`), OS credential vault (`safeStorage` + AES-256-GCM), tool authorization/confirmation, and Electron/Avatar Stage APIs remain strictly inside TypeScript.

## Decision

Adopt a **two-plane desktop runtime architecture**:

1. **TypeScript Control Plane (`apps/desktop/electron/server/`)**:
   - Owns HTTP transport, CORS, CSRF, rate limiting, `AuthService`, `CompanionRepository`, `node:sqlite` migrations, `crypto.ts` secret vault, `ToolExecutor` authorization/confirmation gates, and `AIRuntimeGateway`.
   - Exposes `POST /api/v1/chat/stream` (SSE), `POST /api/v1/chat/cancel`, and backward-compatible `POST /api/v1/chat/completions`.
2. **Independent Python AI Runtime (`services/ai-runtime/`)**:
   - Runs as a **long-lived `asyncio` sidecar process** managed by Node/Electron over **versioned NDJSON (`v1.0`) on `stdin`/`stdout`**, with zero listening TCP ports by default (`stderr` reserved for secret-redacted structured logs).
   - Executes provider streaming & structured tool calling (OpenAI, Gemini, Anthropic), multi-turn agent orchestration, hybrid memory ranking/compression, and local/multimodal inference.
   - Operates statelessly with zero direct SQLite, filesystem tool, or Electron access. Decrypted provider API keys are forwarded ephemerally per request over stdin and scrubbed immediately after completion.
   - Any tool proposed by an LLM flows back to TypeScript via `tool_call_request`, where `ToolExecutor` enforces permissions, argument validation, and user confirmation before returning `tool_call_result`.
3. **Compute Acceleration Seam (`PyO3` + `Maturin`)**:
   - Isolate hot vector similarity and chunking behind a Python compute interface (`ycw_runtime.compute`) ready for future Rust acceleration without adding Rust build complexity in Phase 01–02.

## Options considered

1. **Keep 100% TypeScript Node backend**:
   - *Rejected*: Weak ecosystem for ONNX Runtime, PyTorch, embeddings, RAG chunking, and Python AI pipelines; mixes heavy AI execution with auth/SQLite process memory.
2. **Run Python FastAPI over localhost HTTP port**:
   - *Deferred as secondary option*: Opens a desktop TCP port (firewall prompts, port conflicts, local SSRF attack surface) and complicates mid-turn synchronous `tool_call_request` pauses. Pydantic core models remain transport-agnostic so a FastAPI wrapper can still be mounted standalone if needed.
3. **Long-lived Python Sidecar over NDJSON `stdin`/`stdout` (Selected)**:
   - Zero open ports, clean parent-child lifecycle binding, native bidirectional multiplexing by `requestId`/`correlationId`, sub-millisecond framing via `orjson`/`json`, and clean crash isolation.

## Consequences

### Positive
- Clean domain decoupling and small cohesive modules in `apps/desktop/electron/server/`.
- True concurrent streaming (`asyncio`), structured tool calling, and per-request cancellation.
- Strict enforcement of TypeScript control over credentials, SQLite, and OS/Stage tools.

### Trade-offs & Risks
- Requires Python `>= 3.11` (explicitly resolving `.venv` / `py -3.12` / `YCW_PYTHON_BIN` rather than legacy system `python 3.8`).
- Packaging `electron-builder` must ship or locate the Python runtime cleanly; mitigated via `LocalTSRuntimeGateway` fallback toggle and explicit diagnostics reporting.

## Verification

- **Phase 01 Gate**: All `apps/desktop/electron/server/` refactored modules compile, pass `pnpm lint`, `pnpm typecheck`, `pnpm test` (existing + new contract/streaming/structured-tool specs), `pnpm build`, `pnpm test:smoke`, and `pnpm test:guest`.
- **Phase 02 Gate**: Standalone `pytest` suite (`services/ai-runtime`), real Node <-> Python NDJSON integration tests (streaming, concurrency, cancellation, tool confirmation, crash/restart, secret-redaction check), and benchmark measurements (`docs/testing/`).
