---
id: ARCH-COMP-DEPLOY
title: "Component & Deployment Architecture"
domain: architecture
owner: system-architect
status: verified
last_updated: 2026-12-16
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
   - `python-interpreter.ts` resolves Python `>= 3.11` with isolated environment variables (`PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1`, stripped `PYTHONHOME`/`VIRTUAL_ENV`) verifying core imports (`pydantic`, `httpx`, `langchain_core`, `langgraph`) in priority order:
     1. `YCW_PYTHON_BIN` environment variable (`source: "env"`)
     2. Packaged standalone runtime (`resources/ai-runtime/python/python.exe`, `source: "bundled"`)
     3. Development venv (`services/ai-runtime/.venv`, `source: "venv"`)
     4. Windows Launcher `py -3.12` / `py -3.11` and system `python3` / `python` (`source: "system"`)
   - Optional capabilities (`vision` / ONNX YOLO, `local_gguf` / `llama-cpp-python`, `local_safetensors` / `torch`+`transformers`, `psutil`) are probed dynamically by `ycw_runtime/runtime/capabilities.py` and surfaced in `--health-check`, `handshake_ack`, and `GET /api/v1/runtime/health` without crashing core startup when optional extras are absent.
   - If no compatible Python `>= 3.11` binary exists on an end-user host, `AutoSelectAIRuntimeGateway` falls back cleanly to `LocalTSRuntimeGateway` (`local-ts-runtime`), accurately reporting the active gateway via `GET /api/v1/runtime/health`.
2. **Process Teardown**:
   - `app.on("will-quit")` in Electron Main invokes `managed.dispose()` (draining Python via `shutdown` -> `shutdown_ack`, aborting in-flight tasks) and `closeDatabase()`.

## Traceability & Cross-References

### Related Features
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../features/F06-chat-conversation/SPEC.md)
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../features/F10-avatar-stage/SPEC.md)
- **`F-011`** (Settings, Diagnostics & Runtime Health) — [`FEAT-011` | `docs/features/F11-settings-diagnostics/SPEC.md`](../../features/F11-settings-diagnostics/SPEC.md)

### Related Diagrams
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-DEP-002`** (Desktop & Python Sidecar Runtime Resolution) — [`diagrams/deployment/D-DEP-002-runtime-packaging.md`](../../../diagrams/deployment/D-DEP-002-runtime-packaging.md)
- **`D-SYS-003`** (Monorepo Workspace Component Overview) — [`diagrams/system/D-SYS-003-component-overview.md`](../../../diagrams/system/D-SYS-003-component-overview.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/main/embedded-server.ts`](../../../apps/desktop/electron/main/embedded-server.ts)
- **Code**: [`apps/desktop/electron/server/server.ts`](../../../apps/desktop/electron/server/server.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/main.py`](../../../services/ai-runtime/src/ycw_runtime/main.py)
- **Test**: [`apps/desktop/tests/server-startup.spec.ts`](../../../apps/desktop/tests/server-startup.spec.ts)
- **Test**: [`apps/desktop/tests/stage-lifecycle.spec.ts`](../../../apps/desktop/tests/stage-lifecycle.spec.ts)
