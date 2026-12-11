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
   - `catalog/system/`, `catalog/filesystem/`, & `catalog/memory/`: Registered tool handlers (`system_info`, `resource_monitor`, `process_inspector`, `directory_explorer`, `file_search`, `file_metadata`, `file_reader`, plus `AutonomousMemoryEngine`-backed `memory_hybrid_search`, `memory_topic_explorer`, `knowledge_ingest_preview`, `knowledge_ingest_manage`, `knowledge_sources_governance`).
   - `application/`: `ToolCatalogService`, `ToolConfigurationService`, `ToolTestService`, and `AgentSolarisBridgeService` (per-agent F13 authorization bridge per `ADR-0021`).
   - `infrastructure/`: `ToolDefinitionRegistry`, `ToolLibraryRepository` (SQLite `solaris_tool_configs`, `solaris_tool_test_runs`, `agent_solaris_tool_bindings`).
   - `security/`: `FileAccessPolicy`, `DirectoryGrantService`.
   - `routes/tool-library.routes.ts`: Authenticated + CSRF-protected REST endpoints under `/api/v1/tool-library/*`, including `/api/v1/tool-library/agent-bindings` and `/api/v1/tool-library/agents/:agentId/{bindings,execute}`.
4. **Electron Preload & Main (`apps/desktop/electron/main/index.ts`, `preload/index.ts`)**: Narrow `tool-library:pick-directory` and `tool-library:pick-file` IPC handlers backing `SolarisDirectoryGrantRegistry` passed into `createManagedServer()`.

## 2. Preservation of Existing Subsystems

- `ToolExecutor` (`tool-executor.ts`), `tools.routes.ts`, and F08 `tools`/`agent_tools` tables remain completely decoupled from F13 (`ADR-0020`).
- `AgentSolarisBridgeService` provides explicit opt-in F13 binding resolution and server-side execution gating into `ContextComposerService`, `AgentRuntimeResolverService`, and `chat.routes.ts` (`ADR-0021`).
- Memory & Knowledge handlers delegate exclusively to `AutonomousMemoryEngine` services and respect `MemoryPolicyService`, `IngestGrantReader`, and confirmation gates without standalone Neuron CRUD.
