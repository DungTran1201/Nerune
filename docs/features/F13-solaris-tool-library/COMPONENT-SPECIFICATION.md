---
id: FEAT-013-COMPONENTS
title: "F13 Solaris — Frontend Component Specification"
domain: features
owner: vue-ui-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Component Specification

## 1. Component Tree

- `apps/desktop/src/workspace/views/ToolsView.vue`: Top-level Solaris Workspace orchestrator. Connects `SolarisCatalogService` (via store/composable) to `SolarisCanvas`, `SolarisHUD`, `SolarisSearch`, `PlanetInformation`, `SatelliteTooltip`, and `ToolWorkbenchOverlay`.
- `apps/desktop/src/workspace/components/solaris/SolarisCanvas.vue`: Owns `<canvas>`, `SolarisEngine` lifecycle (`onMounted` / `onBeforeUnmount`), `ResizeObserver`, and spatial fallback when WebGL is unavailable. Contains zero business logic.
- `apps/desktop/src/workspace/components/solaris/SolarisHUD.vue`: Houses `SolarisBreadcrumb`, `SolarisMotionControls`, search trigger, and accessible orbit quick-switch dock.
- `apps/desktop/src/workspace/components/solaris/SolarisBreadcrumb.vue`: Displays `SOLARIS / Solar System / <Category> / <Tool>` with clickable navigation ancestors.
- `apps/desktop/src/workspace/components/solaris/SolarisSearch.vue`: `Ctrl+K` global capability search modal/popover filtering tools by name, description, capability, category, and tags.
- `apps/desktop/src/workspace/components/solaris/SolarisMotionControls.vue`: Motion intensity selector (`Full`, `Balanced`, `Minimal`), Reset Camera button, and keyboard shortcut help popover.
- `apps/desktop/src/workspace/components/solaris/PlanetInformation.vue`: Floating contextual card for hovered/focused planet (name, description, registered tool count, operational summary).
- `apps/desktop/src/workspace/components/solaris/SatelliteTooltip.vue`: Projected/anchored tooltip for hovered/focused satellite (tool name, short description, availability).
- `apps/desktop/src/workspace/components/solaris/ToolWorkbenchOverlay.vue`: Right-docked overlay with header + 3 tabs:
  - **Overview**: Purpose, capabilities, input/output contracts, permission boundaries, technical constraints, version.
  - **Configuration**: Dynamic config form (native directory grant picker for Filesystem tools, numeric bounds, extension multi-select, reset-to-defaults, save).
  - **Test Playground**: Schema-driven input form (`SchemaFormField.vue`), Test Presets, explicit **Run Test** button, structured output renderer (`ToolResultView.vue`), error card, and sanitized recent test history.

## 2. State Boundary

- Three.js instances (`SolarisEngine`, `Scene`, `WebGLRenderer`, `PerspectiveCamera`, `Object3D`) remain strictly outside Vue `reactive()` / Pinia state.
- Preserved legacy F08 UI lives in `apps/desktop/src/workspace/views/AgentToolsLegacyView.vue` (tested by `tools-ui.spec.ts`).
