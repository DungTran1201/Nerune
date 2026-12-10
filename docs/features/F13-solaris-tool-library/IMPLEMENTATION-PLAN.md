---
id: FEAT-013-IMPL-PLAN
title: "F13 Solaris — Implementation Plan"
domain: features
owner: system-architect
status: approved
last_updated: 2026-12-10
---

# Solaris — Implementation Plan

## Phase A — Shared Contracts & Persistence
1. Add Solaris contracts (`SolarisCategoryDefinition`, `SolarisToolDefinition`, `SolarisToolConfig`, `SolarisToolTestRun`, `SolarisDirectoryGrantDTO`, `SolarisSchemaField`, `SolarisUiHints`, `IPC_CHANNELS.TOOL_LIBRARY_*`, `DesktopToolLibraryAPI`) in `packages/platform-contracts/src/solaris.ts` and export from `index.ts`.
2. Add additive SQLite Migration `013_solaris_tool_library` (`solaris_tool_configs`, `solaris_tool_test_runs`) in `apps/desktop/electron/server/database.ts`.

## Phase B — Backend Tool Library Domain & Electron IPC
3. Implement `apps/desktop/electron/server/tool-library/`:
   - `security/file-access-policy.ts` & `security/directory-grant-service.ts`
   - `catalog/categories.ts`, `catalog/system/*.ts`, `catalog/filesystem/*.ts`
   - `infrastructure/tool-definition-registry.ts`, `infrastructure/tool-library-repository.ts`
   - `application/tool-catalog.service.ts`, `application/tool-configuration.service.ts`, `application/tool-test.service.ts`
   - `routes/tool-library.routes.ts` mounted in `server.ts`
4. Wire `SolarisDirectoryGrantRegistry` in `apps/desktop/electron/main/index.ts`, `embedded-server.ts`, and `preload/index.ts`.

## Phase C — Solaris Three.js Engine & Vue Components
5. Implement `apps/desktop/src/workspace/solaris/engine/` (`types.ts`, `orbital-math.ts`, `adaptive-motion.ts`, `camera-controller.ts`, `galaxy-environment.ts`, `solar-system-scene.ts`, `SolarisEngine.ts`).
6. Implement `apps/desktop/src/workspace/solaris/application/solaris-service.ts` and composables.
7. Implement Vue components under `apps/desktop/src/workspace/components/solaris/` + update `ToolsView.vue`, preserve `AgentToolsLegacyView.vue`, and add `.tools-view-active` in `ShellLayout.vue`.

## Phase D — Diagrams, Traceability & Multi-Layer Testing
8. Create 10 Mermaid diagrams under `diagrams/solaris/` (`D-SOL-001`..`D-SOL-010`) and update `diagrams/catalog.yaml`, `diagrams/README.md`, `docs/README.md`, `docs/features/README.md`, `docs/architecture/decisions/README.md`, and `docs/TRACEABILITY-INDEX.md`.
9. Create `solaris-simulation.spec.ts`, `solaris-tool-domain.spec.ts`, `solaris-filesystem-security.spec.ts`, `solaris-ui.spec.ts`; update `tools-ui.spec.ts` and `companion-ui.spec.ts` appropriately; run all quality gates.
