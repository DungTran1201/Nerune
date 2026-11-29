---
id: D-DES-003
title: Electron Startup & IPC ContextBridge Handshake
domain: desktop
type: sequence
status: verified
owner: electron-runtime-engineer
related_docs:
  - docs/security/electron-security-baseline.md
related_features:
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Electron Startup & IPC ContextBridge Handshake

## Purpose
Startup sequence establishing CSP, typed IPC handlers, contextBridge exposure, and initial renderer diagnostics.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Desktop User
    participant OS as Operating System
    participant Main as Electron Main Process
    participant Preload as Preload (ContextBridge)
    participant Renderer as Renderer (Vue 3 UI)

    User->>OS: Launch YourCustomWaifu Application
    OS->>Main: Execute Electron main binary (src/main/index.ts)
    Main->>Main: Configure Security Policies (CSP, Navigation guards, Frame checks)
    Main->>Main: Register typed IPC handlers (app:get-version, app:get-diagnostics, app:ping)
    Main->>OS: Instantiate BrowserWindow with webPreferences (contextIsolation: true, nodeIntegration: false, sandbox: true)
    Main->>Preload: Load preload script (src/preload/index.ts)
    Preload->>Preload: Build typed DesktopAPI interface
    Preload->>Renderer: contextBridge.exposeInMainWorld('desktopAPI', desktopAPI)
    Main->>Renderer: Load renderer index.html
    Renderer->>Renderer: Mount Vue 3 application (Vue 3 Workspace)
    Renderer->>Preload: window.desktopAPI.getDiagnostics()
    Preload->>Main: ipcRenderer.invoke('app:get-diagnostics')
    Main->>Main: Gather OS, memory, and architecture metrics
    Main-->>Preload: Return verified DiagnosticsInfo
    Preload-->>Renderer: Return typed object to Vue reactive store
    Renderer-->>User: Render Desktop Foundation UI with verified diagnostic status
```

## Components
- Electron Main Process: Configures CSP, navigation guards, and IPC allowlists.
- Preload Bridge: Exposes scoped `window.desktopAPI` via `contextBridge`.

## Traceability & Cross-References

### Related Features
- **`F-009`** (Local VRM & Multimodal File Ingestion) — [`FEAT-009` | `docs/features/F09-local-files/SPEC.md`](../../docs/features/F09-local-files/SPEC.md)
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)
- **`F-011`** (Settings, Diagnostics & Runtime Health) — [`FEAT-011` | `docs/features/F11-settings-diagnostics/SPEC.md`](../../docs/features/F11-settings-diagnostics/SPEC.md)

### Related Documents
- **`SEC-DESKTOP-RUNTIME`** (Electron Desktop Security Baseline) — [`docs/security/desktop-runtime-security.md`](../../docs/security/desktop-runtime-security.md)
- **`SEC-ELECTRON-BASELINE`** (Electron Security Baseline) — [`docs/security/electron-security-baseline.md`](../../docs/security/electron-security-baseline.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/ipc/channels.ts`](../../apps/desktop/electron/ipc/channels.ts)
- **Code**: [`apps/desktop/electron/preload/index.ts`](../../apps/desktop/electron/preload/index.ts)
- **Code**: [`apps/desktop/electron/main/security.ts`](../../apps/desktop/electron/main/security.ts)
- **Code**: [`packages/platform-contracts/src/index.ts`](../../packages/platform-contracts/src/index.ts)
- **Test**: [`apps/desktop/tests/ipc-contract.spec.ts`](../../apps/desktop/tests/ipc-contract.spec.ts)
- **Test**: [`apps/desktop/tests/security.spec.ts`](../../apps/desktop/tests/security.spec.ts)
