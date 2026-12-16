---
id: FEAT-AGX-SPATIAL
title: "SOLARIS Andromeda Agent Galaxy — Spatial Architecture"
domain: features
status: approved
last_updated: 2026-12-10
owner: system-architect
---

# Andromeda Spatial Architecture

## 1. Multi-Scale Hierarchy

```mermaid
flowchart TB
    Root["AndromedaAgentGalaxyScene (THREE.Scene)"]
    Andro["AndromedaGalaxy (Procedural Backdrop & Disk)"]
    Core["GalacticCore (Ellipsoid Shader + Sprites + 4,500 Bulge Stars)"]
    Arms["SpiralArms (2 Logarithmic Arms, 18,000 GPU Stars + 36 Knots)"]
    Dust["DustLanes (3,200 Dark Trailing Dust Points)"]
    Neb["NebulaClouds (2,200 Additive Emission Points)"]
    Halo["GalacticHalo (3,800 Ellipsoidal Halo Stars)"]
    Deep["DeepSpaceStarfield (3,500 Stars across 3 Radial Tiers)"]

    Sys["StarSystemScene (11x: 10 DEMO + Saved Workspace Agents)"]
    Anchor["GalacticPositionAnchor (Moves around Core via omega(r))"]
    Local["LocalStarSystemRoot (Independent Per-System Orbital Plane)"]
    Bodies["Central Star + Inner Skill Belt + Planets/Moons + Outer Rule Belt"]

    Root --> Andro
    Andro --> Core
    Andro --> Arms
    Andro --> Dust
    Andro --> Neb
    Andro --> Halo
    Andro --> Deep
    Root --> Sys
    Sys --> Anchor --> Local --> Bodies
```

## 2. Galaxy Bounds & Inter-System Separation

Defined in `apps/desktop/src/workspace/galaxy/catalog/galaxy-layouts.ts` (`ANDROMEDA_GALAXY_BOUNDS`):
- `coreRadius = 190`
- `diskRadius = 1480`
- `haloRadius = 2450`
- `deepSpaceRadius = 5200`
- `minInterSystemGap = 160`

Star Systems are placed across 6 radial bands (`300`, `485`, `675`, `875`, `1080`, `1295`) alternating across Arm `0` and Arm `1` (plus `transition-spur` offsets on band 3). Systems sharing the same radial band sit $\pi$ radians apart on opposite arms with identical differential angular velocity $\omega(r)$, guaranteeing zero collisions across all simulation time ($t \in [0, \infty)$). Verified via `validateGalaxySpatialDistribution()`.
