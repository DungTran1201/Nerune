---
id: D-SYS-001
title: Desktop System Context
domain: system
type: context
status: verified
owner: system-architect
related_docs:
  - docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md
  - docs/product/product-vision.md
related_features:
  - F01-ACCOUNT
  - F06-CHAT
  - F10-STAGE
last_verified: 2026-11-29
---

# Desktop System Context

## Purpose
Shows the Desktop user interacting with YourCustomWaifu (Workspace + Avatar Stage), local TypeScript/SQLite/safeStorage authority, Python AI Sidecar, and external LLM providers.

## Diagram

```mermaid
flowchart TB
    User["Desktop User (Windows / macOS / Linux)"]
    subgraph App["YourCustomWaifu Electron Desktop"]
        Workspace["Workspace Window (Vue 3)"]
        Stage["Avatar Stage Window (Three.js + VRM)"]
        TSControl["TypeScript Control Plane (HTTP + IPC + SQLite + Vault)"]
        PySidecar["Python AI Runtime Sidecar (asyncio + NDJSON v1.0)"]
    end
    Providers["External AI Model Providers (Gemini / OpenAI / Anthropic)"]
    OSVault["OS Credential Vault (DPAPI / Keychain / Secret Service)"]

    User --> Workspace
    User --> Stage
    Workspace <-->|"Typed IPC & Loopback HTTP/SSE"| TSControl
    Stage <-->|"Typed IPC & 30Hz Gaze"| TSControl
    TSControl <-->|"AES-256-GCM Master Key"| OSVault
    TSControl <-->|"stdin/stdout NDJSON v1.0 (Zero Ports)"| PySidecar
    PySidecar -->|"HTTPS Streaming (Ephemeral Header Key)"| Providers
```

## Components
- Workspace Window: Primary Vue 3 companion configuration and chat interface.
- Avatar Stage Window: Independent transparent VRM 3D character window.
- TypeScript Control Plane: Owns authentication, SQLite WAL persistence, safeStorage vault, and ToolExecutor gating.
- Python AI Sidecar: Stateless asyncio runtime for provider streaming, orchestration, and memory ranking.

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
