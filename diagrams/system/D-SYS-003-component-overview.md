---
id: D-SYS-003
title: Monorepo Workspace Component Overview
domain: system
type: component
status: verified
owner: system-architect
related_docs:
  - docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md
  - docs/discovery/dependency-inventory.md
related_features:
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Monorepo Workspace Component Overview

## Purpose
Actual pnpm workspace package topology and Python sidecar source structure.

## Diagram

```mermaid
graph TB
    subgraph Apps["apps/desktop (@vrm/desktop)"]
        Main["electron/main (Windows, Tray, Glass)"]
        Preload["electron/preload (desktopAPI)"]
        Server["electron/server (Control Plane)"]
        VueWS["src/workspace & src/stores (Vue 3)"]
        Stage3D["src/avatar-stage & src/vrm (Three.js)"]
    end

    subgraph Services["services/ai-runtime (ycw-ai-runtime)"]
        PyRuntime["ycw_runtime (asyncio NDJSON + Pydantic + httpx)"]
    end

    subgraph Packages["packages/"]
        Contracts["@vrm/platform-contracts"]
        Shared["@vrm/shared"]
    end

    subgraph Schemas["schemas/"]
        JsonSchemas["desktop-ipc, app-settings, diagnostics, ai-runtime/*.schema.json"]
    end

    Main --> Contracts
    Main --> Shared
    Preload --> Contracts
    Server --> Contracts
    Server --> Shared
    VueWS --> Contracts
    VueWS --> Shared
    Stage3D --> Contracts
    Contracts -.->|"Mirrors"| JsonSchemas
    PyRuntime -.->|"Mirrors"| JsonSchemas
    Server <-->|"NDJSON v1.0"| PyRuntime
```

## Components
- `@vrm/desktop`: Primary Electron application bundle.
- `@vrm/platform-contracts` & `@vrm/shared`: Zero-node shared interfaces and constants.
- `services/ai-runtime`: Independent Python >=3.11 sidecar runtime.
- `schemas/`: Machine-readable JSON Schemas synchronizing TypeScript and Python contracts.

## Related Documents
- [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)
- [`docs/discovery/dependency-inventory.md`](../../docs/discovery/dependency-inventory.md)
