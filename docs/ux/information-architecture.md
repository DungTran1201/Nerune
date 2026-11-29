---
id: UX-IA
title: Desktop Information Architecture
domain: ux
status: verified
owner: vue-ui-engineer
last_verified: 2026-11-29
---

# Information Architecture

1. **Workspace Panel**: Companion views (`Chat`, `Avatar Stage`, `Agents`, `Memory`), Capabilities (`Skills`, `Rules`, `Tools`), Configuration (`AI Connections`, `AI Keys`, `Profile`, `Security`, `Settings`, `Diagnostics`).
2. **Menubar / Edge Notch**: Independent always-available non-intrusive bar (`skipTaskbar: true`, `focusable: false`) switching tabs and toggling Panel/Stage/Theme without pulling up the OS taskbar over fullscreen applications.
3. **Avatar Stage Window**: Dedicated transparent VRM canvas with hover controls (`Drag`, `Scale`, `Pause/Resume`, `Open Workspace`, `Hide Stage`).
