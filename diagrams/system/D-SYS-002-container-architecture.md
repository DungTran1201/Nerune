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

## Related Documents
- [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)
