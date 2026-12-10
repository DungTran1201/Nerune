---
id: FEAT-013-ARCH
title: "F13 Solaris — System Architecture"
domain: features
owner: system-architect
status: approved
last_updated: 2026-12-10
---

# Solaris — System Architecture

See architectural diagrams:
- [`D-SOL-001`](../../../diagrams/solaris/D-SOL-001-component-architecture.md) — Solaris Component Architecture
- [`D-SOL-002`](../../../diagrams/solaris/D-SOL-002-scene-graph.md) — Solar System Scene Graph
- [`D-SOL-006`](../../../diagrams/solaris/D-SOL-006-workbench-interaction.md) — Workbench Overlay Interaction

## 1. Module Boundaries

1. **Frontend Rendering Engine (`apps/desktop/src/workspace/solaris/engine/`)**: Pure TypeScript + Three.js (`SolarisEngine`, `GalaxyEnvironment`, `SolarSystemScene`, `OrbitalSimulation`, `AdaptiveMotionController`, `CameraController`, `InteractionController`). Zero Vue or Node dependencies.
2. **Frontend Application & UI (`apps/desktop/src/workspace/components/solaris/`, `solaris/application/`)**: Vue 3 components and `SolarisCatalogClient` communicating with `/api/v1/tool-library/*` and `window.desktopAPI.toolLibrary`.
3. **Backend Tool Library Domain (`apps/desktop/electron/server/tool-library/`)**:
   - `domain/`: Immutable catalog definitions, category definitions, schema & UI hints, test run & config types.
   - `catalog/system/` & `catalog/filesystem/`: Registered read-only tool handlers (`system_info`, `resource_monitor`, `process_inspector`, `directory_explorer`, `file_search`, `file_metadata`, `file_reader`).
   - `application/`: `ToolCatalogService`, `ToolConfigurationService`, `ToolTestService`.
   - `infrastructure/`: `ToolDefinitionRegistry`, `ToolLibraryRepository` (SQLite `solaris_tool_configs`, `solaris_tool_test_runs`).
   - `security/`: `FileAccessPolicy`, `DirectoryGrantService`.
   - `routes/tool-library.routes.ts`: Authenticated + CSRF-protected REST endpoints under `/api/v1/tool-library/*`.
4. **Electron Preload & Main (`apps/desktop/electron/main/index.ts`, `preload/index.ts`)**: Narrow `tool-library:pick-directory` and `tool-library:pick-file` IPC handlers backing `SolarisDirectoryGrantRegistry` passed into `createManagedServer()`.

## 2. Preservation of Existing Subsystems

- `ToolExecutor` (`tool-executor.ts`), `tools.routes.ts`, `tools`/`agent_tools` tables, `ContextComposerService`, `Avatar Stage`, and `services/ai-runtime` remain completely independent and unmodified.
