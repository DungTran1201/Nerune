---
id: D-SOL-005
title: "Solaris Adaptive Motion State Machine"
domain: solaris
type: state
status: approved
owner: threejs-engineer
---

# Solaris Adaptive Motion State Machine

```mermaid
stateDiagram-v2
    [*] --> Ambient: Mount in Solar Overview
    Ambient --> Focus: Select Planet (75% orbit / 80% spin / 100% sat)
    Focus --> Ambient: Select Sun or Overview Breadcrumb
    Focus --> Inspection: Hover or Focus Satellite (65% / 65% / 75%)
    Inspection --> Focus: Pointer Leaves Satellite
    Focus --> Overlay: Open ToolWorkbenchOverlay (45% / 50% / 55%)
    Inspection --> Overlay: Select Satellite -> Open Workbench
    Overlay --> Focus: Close Workbench (ESC or Close)
    Ambient --> Inactive: Document Hidden / Zero Viewport / Reduced Motion
    Focus --> Inactive: Document Hidden / Zero Viewport
    Overlay --> Inactive: Document Hidden / Zero Viewport
    Inactive --> Ambient: Visible & Overview
    Inactive --> Focus: Visible & Planet Focused
    Inactive --> Overlay: Visible & Workbench Open
```
