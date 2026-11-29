---
id: FEAT-010
title: "F10 — Avatar Settings and Stage"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F10 — Avatar Settings and Stage

## 1. Functional Scope & Purpose
F10 governs the Avatar Stage: an independent, transparent, frameless Electron desktop window that displays the user-selected 3D VRM companion avatar. It operates with its own lifecycle independent of the Workspace window.

## 2. Current Implementation
- **Window Architecture:** Frameless, transparent BrowserWindow with `alwaysOnTop` and `clickThrough` options.
- **Universal 7-Stage VRM Pipeline:** In `stage.ts:prepareVrmForStage()`:
  1. Structural validation & parsing (`VRMLoaderPlugin`).
  2. Orientation normalization (`auto`, `0deg`, `180deg`).
  3. A-Pose stabilization for arm bone resting angles.
  4. Bounding-box normalization and scale fitting.
  5. LookAt gaze target binding.
  6. Expression controller discovery (`VRMBlinkController`).
  7. Atomic scene attachment (previous avatar disposed ONLY after new avatar mounts successfully).
- **Gaze Tracking:** 30Hz screen cursor polling in Electron main process broadcasts normalized gaze coordinates to Stage window.
- **Autonomic Blinking:** Four-state state machine (`Open`, `Closing`, `Closed`, `Opening`) in `vrm-blink.ts` with asymmetric eye fallback and test blink IPC.

## 3. Requirements & Acceptance Criteria
- AC-01: Workspace close/minimize must not close Stage or stop gaze tracking.
- AC-02: Hiding Stage must not sign out the user or unload the selected VRM.
- AC-03: Switching avatars must safely dispose GPU textures and geometries without memory leaks.
- AC-04: Blinking diagnostics must be retrievable via IPC.

## Traceability & Cross-References

- **Feature ID**: `F-010` — **Independent VRM Avatar Stage & Menubar Notch**

### Related Diagrams
- **`D-DES-001`** (Electron Multi-Process Desktop Architecture) — [`diagrams/desktop/D-DES-001-electron-process-architecture.md`](../../../diagrams/desktop/D-DES-001-electron-process-architecture.md)
- **`D-DES-002`** (Workspace & Avatar Stage Window Lifecycle) — [`diagrams/desktop/D-DES-002-window-lifecycle.md`](../../../diagrams/desktop/D-DES-002-window-lifecycle.md)
- **`D-DES-003`** (Electron Startup & IPC ContextBridge Handshake) — [`diagrams/desktop/D-DES-003-ipc-communication.md`](../../../diagrams/desktop/D-DES-003-ipc-communication.md)

### Related Documents
- **`FEAT-010-VRM-STAGE`** (Avatar Stage & VRM Rendering Architecture) — [`docs/features/F10-avatar-stage/VRM-STAGE.md`](VRM-STAGE.md)
- **`FEAT-010-WINDOW-LIFECYCLE`** (Desktop Window Lifecycle Specification) — [`docs/features/F10-avatar-stage/WINDOW-LIFECYCLE.md`](WINDOW-LIFECYCLE.md)
- **`ARCH-DESKTOP`** (YourCustomWaifu Desktop Architecture) — [`docs/architecture/domains/DESKTOP-ARCHITECTURE.md`](../../architecture/domains/DESKTOP-ARCHITECTURE.md)
- **`UX-IA`** (Desktop Information Architecture) — [`docs/ux/information-architecture.md`](../../ux/information-architecture.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/main/menubar-notch.ts`](../../../apps/desktop/electron/main/menubar-notch.ts)
- **Code**: [`apps/desktop/electron/main/platform-glass.ts`](../../../apps/desktop/electron/main/platform-glass.ts)
- **Code**: [`apps/desktop/electron/main/bounds.ts`](../../../apps/desktop/electron/main/bounds.ts)
- **Code**: [`apps/desktop/src/avatar-stage/stage-main.ts`](../../../apps/desktop/src/avatar-stage/stage-main.ts)
- **Code**: [`apps/desktop/src/avatar-stage/blink-controller.ts`](../../../apps/desktop/src/avatar-stage/blink-controller.ts)
- **Code**: [`apps/desktop/src/avatar-stage/pose-controller.ts`](../../../apps/desktop/src/avatar-stage/pose-controller.ts)
- **Code**: [`apps/desktop/src/workspace/views/AvatarSettingsView.vue`](../../../apps/desktop/src/workspace/views/AvatarSettingsView.vue)
- **Test**: [`apps/desktop/tests/stage-lifecycle.spec.ts`](../../../apps/desktop/tests/stage-lifecycle.spec.ts)
- **Test**: [`apps/desktop/tests/menubar-notch.spec.ts`](../../../apps/desktop/tests/menubar-notch.spec.ts)
- **Test**: [`apps/desktop/tests/vrm-blink.spec.ts`](../../../apps/desktop/tests/vrm-blink.spec.ts)
- **Test**: [`apps/desktop/tests/vrm-pose.spec.ts`](../../../apps/desktop/tests/vrm-pose.spec.ts)
- **Test**: [`apps/desktop/tests/responsive-layout.spec.ts`](../../../apps/desktop/tests/responsive-layout.spec.ts)
