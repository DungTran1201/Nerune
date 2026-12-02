---
id: D-MEM-005
title: "Spatial 3D Neural Graph & Liquid Glass Observatory Interaction"
domain: memory
owner: ui-ux-designer
status: verified
last_updated: 2026-12-02
---

# Spatial 3D Neural Graph & Liquid Glass Observatory Interaction

> Architecture and bidirectional interaction flow connecting the full-bleed Three.js 3D Neural Space, the Right-Docked Liquid Glass Navigator (Search, Filter, Component List, Bottom Settings), and the Left-Expanding Flyout Drawers.

```mermaid
flowchart LR
    subgraph Viewport["Memory Panel Full-Bleed Workspace"]
        SCENE["Layer 0: Three.js 3D Space (Orbit + Zoom + Pan + Concise Labels + Region Halos)"]
        GLASS["Layer 1: Right Liquid Glass Rail (Search + Filter + Partitioned List + Bottom Settings)"]
        FLYOUT_CLAIM["Layer 2a: Left Flyout - Neural Detail (Statement, Evidence, Versions, Synapses, Icon Buttons)"]
        FLYOUT_SETTINGS["Layer 2b: Left Flyout - Settings & Console (Partition Mode, 5-Setting Matrix, Logs, Trash/Backup)"]
    end

    SCENE -->|"Click 3D Node"| SELECT["Select Claim ID"]
    GLASS -->|"Click List Card"| SELECT
    SELECT -->|"Camera Fly-To + Highlight Synapses"| SCENE
    SELECT -->|"Smooth Scroll Card Into View"| GLASS
    SELECT -->|"Open Mutually Exclusive Flyout"| FLYOUT_CLAIM

    GLASS -->|"Click Bottom Settings Button"| OPEN_SET["Open Settings Flyout"]
    OPEN_SET --> FLYOUT_SETTINGS
    FLYOUT_SETTINGS -->|"Change Partition Mode (Topic / Content / Type / Trust / Visibility / Agent)"| API["GET /memory/graph?partitionBy=... & PATCH /policies/global"]
    API -->|"Re-pack Regions & Interpolate 3D Positions"| SCENE
    FLYOUT_CLAIM -->|"Prominent Icon Actions (Corroborate / Contest / Hide / Soft or Hard Forget)"| GOV["MemoryGovernanceService (SQLite WAL)"]
    GOV --> SCENE
```
