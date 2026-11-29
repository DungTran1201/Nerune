---
id: D-DES-002
title: Workspace & Avatar Stage Window Lifecycle
domain: desktop
type: state
status: verified
owner: electron-runtime-engineer
related_docs:
  - docs/features/F10-avatar-stage/WINDOW-LIFECYCLE.md
related_features:
  - F10-STAGE
last_verified: 2026-11-29
---

# Workspace & Avatar Stage Window Lifecycle

## Purpose
State machine proving independent visibility and lifecycle between Workspace, Menubar/Notch, Avatar Stage, and explicit Application Quit.

## Diagram

```mermaid
stateDiagram-v2
  [*] --> App_Launching

  state App_Launching {
    [*] --> Init_Electron_Main
    Init_Electron_Main --> Load_Persisted_Bounds
    Load_Persisted_Bounds --> Start_Embedded_Server
    Start_Embedded_Server --> Create_Workspace_Window
    Start_Embedded_Server --> Create_Stage_Window
  }

  App_Launching --> Windows_Running

  state Windows_Running {
    state Workspace_State {
      Workspace_Visible --> Workspace_Hidden: User clicks 'X' (minimize-to-tray) or Ctrl+Shift+W
      Workspace_Hidden --> Workspace_Visible: Tray menu 'Show Workspace' or Hotkey
    }
    --
    state Stage_State {
      Stage_Visible --> Stage_Hidden: Tray menu 'Hide Avatar Stage' or Ctrl+Shift+A
      Stage_Hidden --> Stage_Visible: Tray menu 'Show Avatar Stage' or Hotkey
      Stage_Visible --> Stage_ClickThrough: Toggle Click-Through
      Stage_ClickThrough --> Stage_Visible: Untoggle Click-Through
    }
  }

  note right of Windows_Running
    CRITICAL INVARIANT:
    Workspace hide/close DOES NOT close Stage.
    Stage hide DOES NOT log out user or terminate server runtime.
    Only explicit Application Quit closes both and shuts down backend.
  end note

  Windows_Running --> App_Quitting: Tray -> "Quit YourCustomWaifu"
  
  state App_Quitting {
    Save_Persisted_Bounds --> Stop_Embedded_Server
    Stop_Embedded_Server --> Destroy_Windows
    Destroy_Windows --> [*]
  }

  App_Quitting --> [*]
```

## Components
- Workspace State: Visible or minimized/hidden to tray without killing Stage.
- Stage State: Visible, hidden, or click-through without terminating runtime.
- App Quitting: Only explicit Tray Quit tears down windows, server, SQLite, and sidecar.

## Traceability & Cross-References

### Related Features
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)

### Related Documents
- **`FEAT-010-WINDOW-LIFECYCLE`** (Desktop Window Lifecycle Specification) — [`docs/features/F10-avatar-stage/WINDOW-LIFECYCLE.md`](../../docs/features/F10-avatar-stage/WINDOW-LIFECYCLE.md)
- **`FEAT-010-VRM-STAGE`** (Avatar Stage & VRM Rendering Architecture) — [`docs/features/F10-avatar-stage/VRM-STAGE.md`](../../docs/features/F10-avatar-stage/VRM-STAGE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/main/menubar-notch.ts`](../../apps/desktop/electron/main/menubar-notch.ts)
- **Code**: [`apps/desktop/electron/main/platform-glass.ts`](../../apps/desktop/electron/main/platform-glass.ts)
- **Code**: [`apps/desktop/src/avatar-stage/stage-main.ts`](../../apps/desktop/src/avatar-stage/stage-main.ts)
- **Test**: [`apps/desktop/tests/stage-lifecycle.spec.ts`](../../apps/desktop/tests/stage-lifecycle.spec.ts)
- **Test**: [`apps/desktop/tests/menubar-notch.spec.ts`](../../apps/desktop/tests/menubar-notch.spec.ts)
