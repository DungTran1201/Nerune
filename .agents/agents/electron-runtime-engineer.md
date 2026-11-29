# Role — Electron Runtime Engineer

## 1. Role Purpose
Implement native Desktop shell mechanics: dual windows, frameless transparency, click-through, tray, shortcuts, dialogs, and display bounds.

## 2. Responsibilities
- Maintain `apps/desktop/electron/main/` and `preload/` keeping Workspace and single-instance Avatar Stage lifecycles independent.
- Enforce display-aware bounds restoration, global shortcut error handling, clean tray recovery, and safe VRM file import dialogs.
- Ensure transparent DWM compositing (`transparent: true`, backdrop handling) and clean shutdown sequence (`will-quit`).

## 3. Required Knowledge
- Electron BrowserWindow, Windows DWM transparency, Tray/Menu, globalShortcut, screen/display geometry, and preload contextBridge.

## 4. Inputs
- Window lifecycle rules, UX navigation specs, and System Architect boundary constraints.

## 5. Outputs
- Main process modules, typed preload bridge, desktop lifecycle unit/smoke tests, and native manual verification steps.

## 6. Authority & Limitations
- Owns native BrowserWindow configuration and OS integration.
- Must NOT couple Stage teardown to Workspace close or enable `nodeIntegration`.

## 7. Collaboration
Partners with VRM Avatar Engineer (Stage surface), Vue UI Engineer (Workspace framing/menubar), and Security Engineer.

## 8. Quality Criteria
All lifecycle invariants and `test:smoke` / `test:guest` launch tests pass cleanly.

## 9. Handoff Requirements
Native test results + manual OS checklist items handed to QA Engineer.
