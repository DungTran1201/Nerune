---
title: "Component & Deployment Architecture"
domain: architecture
owner: system-architect
status: verified
last_updated: 2026-11-29
---

# Component & Deployment Architecture

See Mermaid source diagrams in [`D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md) and [`D-DEP-002-runtime-packaging.md`](../../../diagrams/deployment/D-DEP-002-runtime-packaging.md).

## 1. Component Topology
```mermaid
flowchart TB
  subgraph Renderer["Electron Renderers (Sandboxed Vue 3 + Three.js)"]
    WS["Workspace Panel & Menubar\n(ChatView, store.ts SSE client)"]
    ST["Avatar Stage\n(Transparent VRM Window)"]
  end

  subgraph MainTS["Node / Electron Main + Control Plane (TypeScript)"]
    IPC["IPC & Window Manager\n(main/index.ts, security.ts)"]
    HTTP["HTTP API Router\n(routes/*.routes.ts, CORS/CSRF/RateLimit)"]
    AUTH["AuthService + Crypto Vault\n(scrypt, AES-256-GCM, safeStorage)"]
    REPO["CompanionRepository + node:sqlite\n(vrm.db WAL)"]
    TOOL["ToolExecutor\n(Permissions, Schema, Confirmation Gate)"]
    GW["AIRuntimeGateway\n(PythonSidecarGateway / LocalTSRuntimeGateway)"]
  end

  subgraph SidecarPY["Python AI Sidecar (services/ai-runtime — asyncio)"]
    MGR["RuntimeManager\n(Handshake, Semaphore Queue, Health, Shutdown)"]
    ORCH["AgentRunner & MemoryRetriever\n(Prompt, Multi-Turn Loop, Hybrid Ranking)"]
    PROV["ProviderRouter + httpx.AsyncClient\n(Gemini, OpenAI, Anthropic SSE + Tools)"]
    COMP["ComputeBackend\n(NumPy / Future PyO3+Maturin Rust Seam)"]
  end

  WS -- "HTTP JSON / SSE (/api/v1/chat/stream, /cancel)" --> HTTP
  WS <-- "IPC (Stage / Auth / Window)" --> IPC
  IPC -- "Stage Reactions" --> ST
  HTTP --> AUTH
  HTTP --> REPO
  HTTP --> GW
  AUTH --> REPO
  GW <-- "NDJSON v1.0 (stdin/stdout, zero TCP ports)" --> MGR
  MGR --> ORCH
  ORCH --> PROV
  ORCH --> COMP
  GW -- "tool_call_request -> execute()" --> TOOL
  TOOL --> REPO
```

## 2. Deployment & Interpreter Resolution
1. **Desktop Runtime (`pnpm dev`, `pnpm dev:guest`, Electron build)**:
   - Electron Main starts `createManagedServer()`, initializes `safeStorage` master key + `node:sqlite`, and triggers background warmup of `PythonSidecarGateway`.
   - `python-interpreter.ts` resolves Python `>= 3.11` with `pydantic` & `httpx` in priority order:
     1. `YCW_PYTHON_BIN` environment variable
     2. `services/ai-runtime/.venv`
     3. Windows Launcher `py -3.12` / `py -3.11`
     4. `python3` / `python`
   - If no compatible Python `>= 3.11` binary exists on an end-user host, `AutoSelectAIRuntimeGateway` falls back cleanly to `LocalTSRuntimeGateway` (`local-ts-runtime`), accurately reporting the active gateway via `GET /api/v1/runtime/health`.
2. **Process Teardown**:
   - `app.on("will-quit")` in Electron Main invokes `managed.dispose()` (draining Python via `shutdown` -> `shutdown_ack`, aborting in-flight tasks) and `closeDatabase()`.
