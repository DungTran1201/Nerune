---
id: D-DES-001
title: Electron Multi-Process Desktop Architecture
domain: desktop
type: architecture
status: verified
owner: electron-runtime-engineer
related_docs:
  - docs/architecture/domains/DESKTOP-ARCHITECTURE.md
  - docs/features/F10-avatar-stage/VRM-STAGE.md
related_features:
  - F10-STAGE
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Electron Multi-Process Desktop Architecture

## Purpose
Details Electron Main, Workspace Renderer, Avatar Stage Renderer, embedded backend, and Python AI sidecar interactions.

## Diagram

```mermaid
graph TB
  subgraph Renderer_Workspace ["Workspace Window (Renderer Process)"]
    VueApp["Vue 3 Pinia/Reactive Store<br/>(store.ts)"]
    ChatUI["Chat Interface"]
    AgentsUI["Agents / Persona Config"]
    SkillsUI["Skills & Rules Manager"]
    ToolsUI["Tools & Permissions UI"]
    KeysUI["Provider Keys Vault UI"]
    AvatarUI["Avatar Settings UI"]
  end

  subgraph Renderer_Stage ["Avatar Stage Window (Renderer Process)"]
    ThreeScene["Three.js Scene & Camera"]
    VRMModel["VRM Humanoid Avatar"]
    BlinkCtrl["Autonomic Blink Controller"]
    LookAtCtrl["LookAt Gaze Controller"]
  end

  subgraph Main_Process ["Electron Main Process (Privileged Node.js)"]
    WinMgr["Dual Window Manager<br/>(bounds.ts, index.ts)"]
    TrayShortcuts["Tray Menu & Global Hotkeys<br/>(Ctrl+Shift+W/A/B)"]
    GazeLoop["Cursor Tracking Loop (30Hz)"]
    SafeStorage["OS-Backed Secure Storage<br/>(safeStorage DPAPI/Keychain)"]
  end

  subgraph Embedded_Backend ["Embedded Backend Server (Loopback 127.0.0.1)"]
    HttpServer["Node.js HTTP Server<br/>(server.ts)"]
    AuthSvc["Auth Service & Sessions<br/>(scrypt + SHA256)"]
    CompRepo["Companion Repository<br/>(companion-repository.ts)"]
    ToolExec["Tool Executor & Permissions<br/>(tool-executor.ts)"]
    ProvRouter["Model Provider Router<br/>(provider-adapters.ts)"]
    SQLiteDb[("SQLite Database<br/>(vrm-auth.db)")]
  end

  subgraph External_Providers ["External AI Model Providers"]
    GeminiAPI["Google Gemini API<br/>(x-goog-api-key header)"]
    OpenAIAPI["OpenAI API<br/>(Bearer token)"]
    AnthropicAPI["Anthropic Claude API<br/>(x-api-key header)"]
  end

  VueApp -->|Typed IPC Bridge| Main_Process
  Main_Process -->|Broadcast Events| Renderer_Stage
  Main_Process -->|Gaze Coordinates (30Hz)| LookAtCtrl
  VueApp -->|HTTP REST + CSRF| HttpServer

  HttpServer --> AuthSvc
  HttpServer --> CompRepo
  HttpServer --> ToolExec
  HttpServer --> ProvRouter
  AuthSvc --> SQLiteDb
  CompRepo --> SQLiteDb
  AuthSvc -->|Wrap/Unwrap Master Key| SafeStorage

  ProvRouter -->|HTTPS POST| GeminiAPI
  ProvRouter -->|HTTPS POST| OpenAIAPI
  ProvRouter -->|HTTPS POST| AnthropicAPI
```

## Components
- Workspace Renderer: Chat, Companion config, Settings, Key Vault UI.
- Avatar Stage Renderer: Transparent Three.js + @pixiv/three-vrm window with LookAt and autonomic blink.
- Electron Main: Single-instance lock, bounds validator, tray, hotkeys, and safeStorage.

## Traceability & Cross-References

### Related Features
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)

### Related Documents
- **`ARCH-DESKTOP`** (YourCustomWaifu Desktop Architecture) — [`docs/architecture/domains/DESKTOP-ARCHITECTURE.md`](../../docs/architecture/domains/DESKTOP-ARCHITECTURE.md)
- **`FEAT-010`** (F10 — Avatar Settings and Stage) — [`docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)
- **`ADR-0001`** (ADR-0001: Web and Electron Desktop Monorepo Foundation) — [`docs/architecture/decisions/ADR-0001-web-desktop-monorepo.md`](../../docs/architecture/decisions/ADR-0001-web-desktop-monorepo.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/preload/index.ts`](../../apps/desktop/electron/preload/index.ts)
- **Code**: [`apps/desktop/electron/main/embedded-server.ts`](../../apps/desktop/electron/main/embedded-server.ts)
- **Test**: [`apps/desktop/tests/stage-lifecycle.spec.ts`](../../apps/desktop/tests/stage-lifecycle.spec.ts)
- **Test**: [`apps/desktop/tests/security.spec.ts`](../../apps/desktop/tests/security.spec.ts)
