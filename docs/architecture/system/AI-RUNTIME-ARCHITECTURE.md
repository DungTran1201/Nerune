---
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
     - `providers/`: Shared pooled `httpx.AsyncClient` adapters (`GeminiProviderAdapter`, `OpenAIProviderAdapter`, `AnthropicProviderAdapter`) supporting SSE streaming and native structured tool declarations.
     - `orchestration/`: `compose_system_prompt` and multi-turn `AgentRunner` loop.
     - `memory/`: Hybrid lexical + semantic vector scoring (`HashedBoWEmbeddingProvider` with ONNX/remote embedding interface) + `maxChars` context compression over TypeScript-supplied SQLite candidates.
     - `compute/backend.py`: Isolated math/tokenization protocol ready for future Rust **PyO3 + Maturin** acceleration (`ycw_native`) without modifying upstream orchestration.

## 2. Security Boundaries
- **API Keys**: Decrypted only inside TypeScript in-memory right before forwarding an individual request; never persisted to disk, environment variables, or logs inside Python.
- **Tool Authorization**: Python only emits `tool_call_request`. TypeScript enforces `enabled`, `permissionLevel`, `requiresConfirmation`, JSON parameter schema, 5s timeout, and 64 KB output ceiling.
- **Stream Separation**: `stdout` carries exclusively NDJSON protocol frames; logs emit to `stderr` after recursive regex + key redaction.
