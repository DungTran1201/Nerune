---
id: D-SOL-006
title: "Solaris Tool Workbench Overlay Interaction"
domain: solaris
type: sequence
status: approved
owner: ui-ux-designer
---

# Solaris Tool Workbench Overlay Interaction

```mermaid
sequenceDiagram
    actor User
    participant Scene as SolarisCanvas / Engine
    participant View as ToolsView.vue
    participant WB as ToolWorkbenchOverlay.vue
    participant API as Control Plane (/api/v1/tool-library)

    User->>Scene: Click Satellite (e.g. file_reader)
    Scene->>View: emit("select-tool", "file_reader")
    View->>Scene: setOverlayOpen(true)
    Note over Scene: Camera shifts planet left without resetting orbit
    View->>WB: Open right-docked overlay & move focus inside
    WB->>API: GET /api/v1/tool-library/tools/file_reader
    API-->>WB: { tool, configuration, recentRuns }
    User->>WB: Switch Overview / Configuration / Test Playground
    User->>WB: Fill schema-driven form & click Run Test
    WB->>API: POST /api/v1/tool-library/tools/file_reader/test
    API-->>WB: Structured SolarisToolTestResult
    User->>WB: Press ESC or Close button
    WB->>View: emit("close")
    View->>Scene: setOverlayOpen(false)
    Note over View: Restore focus to trigger element
```
