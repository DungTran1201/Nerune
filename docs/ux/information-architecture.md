---
id: UX-IA
title: Desktop Information Architecture
domain: ux
status: verified
owner: vue-ui-engineer
last_verified: 2026-12-02
---

# Information Architecture

1. **Workspace Panel (`10px` Rounded Liquid Glass Shell)**: Companion views (`Chat`, `Avatar Stage`, `Agents`, `Memory`), Capabilities (`Skills`, `Rules`, `Tools`), Configuration (`AI Connections`, `AI Keys`, `Profile`, `Security`, `Settings`, `Diagnostics`). Within `Chat`, a unified full-width top header spans above three CSS-reorderable, horizontally edge-resizable modules (`Conversations` with bottom Display & Layout Studio, `Chat Stream`, and lazy `Code Runner`).
2. **Spatial 3D Memory Observatory (`MemoryView.vue`)**: Full-bleed WebGL Three.js 3D Neural Graph canvas (`OrbitControls` + partitioned regions), paired with a right-docked Liquid Glass navigator (Search + Filter + Neural List + bottom Settings trigger) and mutually exclusive left-expanding Liquid Glass flyout drawers (Neural Detail + Governance actions, or Graph & Memory Settings Console).
3. **Menubar / Edge Notch (`10px` Floating Radius)**: Independent always-available non-intrusive bar (`skipTaskbar: true`, `focusable: false`) switching tabs and toggling Panel/Stage/Theme without pulling up the OS taskbar over fullscreen applications.
4. **Avatar Stage Window**: Dedicated transparent VRM canvas with hover controls (`Drag`, `Scale`, `Pause/Resume`, `Open Workspace`, `Hide Stage`).
