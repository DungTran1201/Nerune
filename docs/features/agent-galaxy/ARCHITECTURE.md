---
id: FEAT-AGX-ARCH
title: "SOLARIS Agent Galaxy — System Architecture"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# Agent Galaxy Architecture

## 1. Layered Module Boundaries

```mermaid
flowchart TB
    subgraph UI["Vue 3 Workbench UI (apps/desktop/src/workspace/views & components/galaxy)"]
        GV["GalaxyView.vue"]
        GC["GalaxyCanvas.vue"]
        HUD["GalaxyHUD.vue"]
        INSP["Inspectors & StarSystemWorkbench.vue"]
    end

    subgraph APP["Application & Catalog (apps/desktop/src/workspace/galaxy/application & catalog)"]
        LOAD["galaxy-fixture-loader.ts"]
        MAP["agent-resource-mapper.ts"]
        SYNC["galaxy-scene-sync.ts"]
        SVC["galaxy-service.ts"]
        DEMO["demo-star-systems.ts (10 DEMO systems)"]
    end

    subgraph DOM["Pure Domain (apps/desktop/src/workspace/galaxy/domain — Zero Three.js)"]
        GMOD["galaxy-model.ts"]
        SMOD["star-system-model.ts (Clearance & Uniqueness Validators)"]
        CMOD["celestial-body-model.ts"]
        RBIND["resource-bindings.ts"]
    end

    subgraph ENG["Three.js Engine (apps/desktop/src/workspace/galaxy/engine — Zero Vue/Pinia)"]
        GE["GalaxyEngine.ts (Single Renderer, Scene, Camera, RAF)"]
        GS["GalaxyScene.ts"]
        SS["StarSystemScene.ts"]
        ORB["OrbitSystem.ts (Kepler Solver)"]
        BELT["AsteroidBelt.ts (InstancedMesh + resourceId Map)"]
        CAM["GalaxyCamera.ts"]
        LIGHT["GalaxyLighting.ts (Pooled Light Rig)"]
        LOD["GalaxyLOD.ts"]
    end

    GV --> GC
    GV --> HUD
    GV --> INSP
    GV --> LOAD
    GV --> SVC
    LOAD --> MAP
    LOAD --> DEMO
    MAP --> DOM
    GC --> GE
    GE --> GS
    GS --> SS
    SS --> ORB
    SS --> BELT
    GE --> CAM
    GS --> LIGHT
    GS --> LOD
    BELT --> SYNC
```

## 2. Key Architectural Invariants

1. **Zero Vue Reactivity on Three.js Objects**: `GalaxyEngine`, `GalaxyScene`, `StarSystemScene`, and `AsteroidBelt` are owned strictly inside a plain TypeScript closure in `GalaxyCanvas.vue`. Vue receives only immutable snapshots (`GalaxyEngineStateSnapshot`, `GalaxyProjectedSystemLabel[]`, `GalaxyHoverTarget`).
2. **Single WebGL Context & Loop**: One `THREE.WebGLRenderer`, one `THREE.Scene`, one `THREE.PerspectiveCamera`, and one `requestAnimationFrame` loop managed by `GalaxyEngine`.
3. **Navigation Consolidation**: `NavigationBar.vue` exposes a single `Agent Galaxy` (`#nav-tab-galaxy`) entry, removing the four separate `agents`, `skills`, `rules`, and `tools` entries from the primary sidebar and compact notch menus while leaving legacy views and backend routes intact.
4. **Non-Destructive Backend Separation**:
   - SQLite schema is unchanged; demo fixtures are never written to SQLite.
   - F08 `ToolExecutor` and F13 `tool-library` remain isolated; Agent Galaxy uses read-only adapters (`adaptF08ToolToGalaxy`, `adaptF13SolarisToolToGalaxy`) for display only.
   - No LLM calls, Chat wiring, or resource CRUD/upload/plugin UI are included in this demo phase.
