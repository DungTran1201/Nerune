---
id: D-SYS-002
title: Container Architecture
domain: system
type: container
status: verified
owner: system-architect
related_docs:
  - docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md
related_features:
  - F01-ACCOUNT
  - F02-PROVIDERS
  - F06-CHAT
last_verified: 2026-11-29
---

# Container Architecture

## Purpose
Illustrates runtime process containers inside the Electron desktop application and local storage boundaries.

## Diagram

```mermaid
flowchart TB
    subgraph ClientRuntimes["Sandboxed Renderers"]
        WorkspaceUI["Workspace Renderer (Vue 3 + store.ts)"]
        StageUI["Avatar Stage Renderer (Three.js + @pixiv/three-vrm)"]
        Preload["Preload Script (contextBridge desktopAPI)"]
    end

    subgraph ControlPlane["Privileged Node / Electron Main"]
        MainProc["Electron Main (Window, Tray, Hotkeys, Glass Bridge)"]
        HttpRouter["Control Plane HTTP Server (routes/*.routes.ts)"]
        AuthSvc["Auth & Vault Service (scrypt + AES-256-GCM)"]
        SQLiteDB[("node:sqlite WAL (vrm.db)")]
        ToolExec["ToolExecutor (Schema & Confirmation Gate)"]
        SafeStore["OS safeStorage (session.enc / kms-master.enc)"]
    end

    subgraph Sidecar["Stateless Python AI Runtime (services/ai-runtime)"]
        Manager["RuntimeManager (Semaphore + Task Isolation)"]
        Adapters["ProviderRouter (httpx Async Pool)"]
        Memory["MemoryRetriever (Hybrid Cosine + Budget)"]
    end

    WorkspaceUI -->|"Typed IPC"| Preload
    StageUI -->|"Typed IPC"| Preload
    Preload --> MainProc
    WorkspaceUI -->|"Loopback HTTP / SSE"| HttpRouter
    MainProc <-->|"Wrap Keys"| SafeStore
    HttpRouter --> AuthSvc
    HttpRouter --> ToolExec
    AuthSvc --> SQLiteDB
    HttpRouter <-->|"NDJSON v1.0 (stdin/stdout)"| Manager
    Manager --> Adapters
    Manager --> Memory
```

## Components
- Sandboxed Renderers: Isolated Chromium processes without direct Node.js access.
- Privileged Main & Control Plane: Hosts HTTP/IPC endpoints, SQLite persistence, and credential cryptography.
- Python AI Sidecar: Isolated child process communicating strictly over binary NDJSON pipes.

## Traceability & Cross-References

### Related Features
- **`F-001`** (Account Security & Identity) — [`FEAT-001` | `docs/features/F01-account-security/SPEC.md`](../../docs/features/F01-account-security/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)

### Related Documents
- **`ARCH-COMP-DEPLOY`** (Component & Deployment Architecture) — [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)
- **`ARCH-AI-RUNTIME`** (Target AI Runtime Architecture) — [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/server/server.ts`](../../apps/desktop/electron/server/server.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/main.py`](../../services/ai-runtime/src/ycw_runtime/main.py)
- **Test**: [`apps/desktop/tests/server-startup.spec.ts`](../../apps/desktop/tests/server-startup.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../apps/desktop/tests/python-sidecar-integration.spec.ts)
