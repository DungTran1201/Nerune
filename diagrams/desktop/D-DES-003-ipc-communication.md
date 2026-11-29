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

## Related Documents
- [`docs/security/electron-security-baseline.md`](../../docs/security/electron-security-baseline.md)
