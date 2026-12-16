---
id: FEAT-AGX-ANALYSIS
title: "SOLARIS Agent Galaxy — Repository Discovery & Baseline Analysis"
domain: features
status: approved
last_updated: 2026-12-10
owner: system-architect
---

# P00 – Repository Discovery & Baseline Analysis

## 1. Repository & Stack Baseline

- **Inspected Branch**: `feat/solaris-tool-library` (commit `d165f6e`, clean working tree prior to creating `feat/agent-galaxy-management`).
- **Workspace Packages**:
  - `apps/desktop` (`@vrm/desktop`): Electron `45.0.0`, Vue `3.5.13`, TypeScript `5.7.3`, Vite `6.1.0`, Three.js `0.186.1`, `@pixiv/three-vrm` `3.5.5`, Vitest `4.1.12` (`jsdom`).
  - `packages/platform-contracts` (`@vrm/platform-contracts`): Shared TypeScript contracts across Electron Main, Server, Preload, and Vue Renderer.
  - `packages/shared` (`@vrm/shared`): Shared constants, sanitization helpers, and the SOLARIS tool catalog (`SOLARIS_CATEGORY_DEFINITIONS`, `SOLARIS_ALL_TOOL_DEFINITIONS`).
- **Baseline Verification Observed**:
  - `pnpm --filter @vrm/desktop typecheck`: passed (`exit 0`).
  - `pnpm --filter @vrm/desktop test`: 55/58 files passed (397/400 tests); 3 pre-existing unrelated failures in `agent-vision.spec.ts` (missing Python `PIL`) and two 5000ms timeouts in Python code-sandbox tests under parallel load. All `solaris-*`, `companion-*`, `tools-ui`, and `entry-navigation` specs passed.

---

## 2. Analysis of Existing Features to Unify

### 2.1 F05 — Agent Persona / Profile
- **Contracts**: `AgentProfile` in `packages/platform-contracts/src/index.ts` (`id`, `name`, `description`, `personality`, `conversationalStyle`, `systemInstructions`, `preferredModel`, `preferredProvider`, `associatedSkillIds`, `associatedRuleIds`, `associatedToolIds`, `behaviorPreferences`).
- **Persistence**: SQLite `agents` table in `apps/desktop/electron/server/database.ts` (Migration 002), accessed via `CompanionRepository` (`listAgents`, `getAgentById`, `getActiveAgent`, `createAgent`, `updateAgent`, `deleteAgent`, `setActiveAgent`).
- **UI & Store**: `apps/desktop/src/workspace/views/AgentsView.vue` and `apps/desktop/src/stores/store.ts` (`state.agents`, `state.activeAgentId`). Default seeded agent is `agent_aiko` ("Aiko").

### 2.2 F04 — Skills & Rules
- **Contracts**:
  - `SkillItem` (`id`, `name`, `description`, `category`, `content`, `enabled`).
  - `RuleItem` (`id`, `name`, `content`, `scope: "global" | "agent"`, `applicableAgentId?`, `priority`, `enabled`).
- **Persistence**:
  - `skills` table + `agent_skills(agent_id, skill_id)` join table.
  - `rules` table with `scope` and `applicable_agent_id` foreign key (`ON DELETE CASCADE`).
  - `CompanionRepository.listRules(userId, agentId)` returns rules where `scope = 'global' OR applicable_agent_id = ?`, ordered by `priority ASC`.
- **UI & Prompt Wiring**: `SkillsView.vue` and `RulesView.vue` manage CRUD; `ContextComposerService` (`apps/desktop/electron/server/services/context-composer.service.ts`) compiles enabled agent skills and applicable rules into the LLM system prompt.

### 2.3 F08 — Tools & Permissions vs. F13 — SOLARIS Tool Library
Two **distinct** tool subsystems exist in the repository:
1. **F08 Companion Tool Registry & Executor**:
   - `ToolItem` / `ToolDefinition` (`id`, `name`, `description`, `category`, `permissionLevel`, `requiresConfirmation`, `enabled`, `status`, `parameters`).
   - Persisted in SQLite `tools` and `agent_tools(agent_id, tool_id)`.
   - Executed via `ToolExecutor` (`apps/desktop/electron/server/tool-executor.ts`) and `/api/v1/tools/*` (`routes/tools.routes.ts`). Built-in tools: `tool_stage_expression` (`Presentation`), `tool_memory_recall` (`Context`), `tool_system_diagnostics` (`System`).
   - Legacy UI preserved at `AgentToolsLegacyView.vue`.
2. **F13 SOLARIS Tool Library**:
   - `SolarisCategoryDefinition` (`system`, `filesystem`) and `SolarisToolDefinition` in `packages/platform-contracts/src/solaris.ts` and `packages/shared/src/solaris-catalog.ts`.
   - 7 read-only host tools (`system_info`, `resource_monitor`, `process_inspector`, `directory_explorer`, `file_search`, `file_metadata`, `file_reader`) backed by `electron/server/tool-library/`, SQLite Migration 013 (`solaris_tool_configs`, `solaris_tool_test_runs`), and `/api/v1/tool-library/*`.
   - 3D visualization mounted on the `tools` tab via `ToolsView.vue`.

**Critical Architectural Boundary**: F08 (`ToolExecutor`) and F13 (`tool-library`) serve different security and execution contracts. Agent Galaxy must **never** merge their execution backends or assume every SOLARIS tool is executable by an agent. Instead, Agent Galaxy uses a **read-only data adapter** to unify tool metadata for 3D visualization while explicitly marking source (`f08-companion` vs. `f13-solaris` vs. `demo-fixture`) and execution permission status.

---

## 3. Current Data Relationships

```mermaid
erDiagram
    users ||--o{ agents : owns
    users ||--o{ skills : owns
    users ||--o{ rules : owns
    users ||--o{ tools : owns
    agents ||--o{ agent_skills : binds
    skills ||--o{ agent_skills : linked_to
    agents ||--o{ agent_tools : binds
    tools ||--o{ agent_tools : linked_to
    agents ||--o{ rules : "applicable_agent_id (when scope='agent')"
    users ||--o{ solaris_tool_configs : "F13 isolated"
    users ||--o{ solaris_tool_test_runs : "F13 isolated"
```

- **Navigation Structure (`NavigationBar.vue` & `ShellLayout.vue`)**:
  - Authenticated workspace currently exposes four separate tabs across two groups:
    - `Companion`: `agents` ("Agents")
    - `Capabilities`: `skills` ("Skills"), `rules` ("Rules"), `tools` ("Tools")
  - Compact notch modes (`compactNotchTabs` and `cornerArmTabs`) also surface `agents` and a `capabilities` cycler over `["skills", "rules", "tools"]`.
  - Unifying into a single **`galaxy` (`Agent Galaxy`)** entry removes those 4 separate items from primary navigation while allowing legacy routes/views to remain intact in code for backward-compatible fallback or non-destructive preservation.

---

## 4. Reusable 3D Components & Gaps vs. Agent Galaxy

| Existing SOLARIS Module | Reusable Capability | Gaps for Agent Galaxy |
|---|---|---|
| `SolarisEngine.ts` | Single `WebGLRenderer`, single `THREE.Scene`, single `PerspectiveCamera`, single `RAF` loop, `ResizeObserver`, `visibilitychange`, `prefers-reduced-motion`, raycasting, clean `dispose()`. | Built for 1 solar system; no multi-system spatial layout, no LOD tier switching, no `InstancedMesh` picking. |
| `SolarSystemScene.ts` | Clean separation of `positionAnchor` (orbital translation) vs `axialRotationGroup` (tilt + spin) vs `satelliteSystemGroup` (sibling of spin, preventing inherited planet rotation). | Uses simple `phase += speed * dt` instead of Kepler's equation $M = E - e \sin E$; no Inner/Outer Asteroid Belts; creates a `PointLight` per system unconditionally. |
| `orbital-math.ts` | Elliptical math, phase wrapping, path sampling. | Needs true Kepler solver ($M = E - e \sin E$), argument of periapsis ($\omega$), orbital period ($T$), and safe-clearance validation across belts/planets/boundary. |
| `camera-controller.ts` | Smooth damped follow camera (`lerp` + exponential smoothing), left-shift composition when right inspector overlay opens, manual orbit/zoom without breaking tracking. | Bounds/defaults tuned only for 1 system; needs Galaxy Overview <-> Star System <-> Central Star <-> Planet/Tool/Asteroid targeting and anti-clipping clamping. |
| `adaptive-motion.ts` | Delta-time clamping (`MAX_FRAME_DELTA_SECONDS = 0.05`), state-based speed multipliers, reduced-motion scaling. | Directly reusable; can extend with explicit Pause/Resume and Simulation Speed controls. |
| `galaxy-environment.ts` | Seeded multi-layer starfield + subtle backdrop sprites + disposal registry. | Directly reusable for deep-space backdrop with calibrated galaxy scale. |
| `SolarisCanvas.vue` / `SolarisBreadcrumb.vue` | Vue lifecycle boundary (`engine` outside Vue reactivity) + accessible non-WebGL DOM fallback for headless/jsdom tests. | Needs multi-system DOM fallback & Inspector workbench bindings. |

---

## 5. Technical Limitations & Integration Risks

1. **Vue / Pinia Deep Reactivity Overhead**: Wrapping Three.js `Object3D`, `InstancedMesh`, `BufferGeometry`, or `Material` inside Vue `reactive()` / `ref()` degrades frame times and triggers proxy errors. **Mitigation**: Keep all Three.js objects strictly encapsulated inside `apps/desktop/src/workspace/galaxy/engine/` and expose only plain immutable snapshots/IDs to Vue.
2. **Lighting & Draw Call Budget (10+ Star Systems)**: Creating `PointLight` + high-poly meshes + shadow maps + individual asteroid `Mesh` objects across 10 systems would create hundreds of draw calls and exceed shader uniform limits. **Mitigation**:
   - Single `THREE.Scene`, single `WebGLRenderer`, single `RAF` loop.
   - `THREE.InstancedMesh` for Skill & Rule asteroids per system (or pooled) with stable `resourceId -> instanceIndex` mapping.
   - LOD tiers (`overview` / `peripheral` / `focused`): distant systems render simplified star + halo + low-detail indicator; only the focused system activates full planetary detail, moons, orbital lines, belts, and localized star `PointLight` + shadow casting.
3. **JSDOM / Headless Environment Compatibility**: Unit tests in Vitest run under `jsdom` where `canvas.getContext("webgl2")` returns `null`. **Mitigation**: Mirror SOLARIS's pattern—support headless scene-graph/simulation unit tests directly against Three.js classes (`GalaxyScene`, `OrbitSystem`, `AsteroidBelt`) and provide an interactive accessible DOM fallback inside `GalaxyCanvas.vue` when WebGL is unavailable.
4. **Scope & Legacy Preservation Risks**:
   - Must **not** modify SQLite schema or write demo fixtures into SQLite.
   - Must **not** break `AgentsView.vue`, `SkillsView.vue`, `RulesView.vue`, `ToolsView.vue`, `AgentToolsLegacyView.vue`, `CompanionRepository`, `ToolExecutor`, or `services/ai-runtime`.
   - Must **not** wire LLM calls, Chat integration, Create/Delete/Rename Star System, Edit Profile, or Skill/Rule upload/plugin/CRUD UI.
   - Existing UI tests (`companion-ui.spec.ts`) currently assert `#nav-tab-skills`, `#nav-tab-rules`, `#nav-tab-tools` in `NavigationBar.vue`. Updating navigation to unify these four into `Agent Galaxy` requires updating navigation-focused assertions cleanly while preserving component-level unit tests for legacy views (`tools-ui.spec.ts`, `solaris-ui.spec.ts`, `companion-configuration.spec.ts`).

---

## 6. Target Architecture

```text
apps/desktop/src/workspace/
├── galaxy/
│   ├── domain/          # Pure TS models, Kepler orbital types, layoutSignature, safety validation (zero Three.js)
│   ├── application/     # Agent->StarSystem mapper, F08/F13 read-only tool adapter, demo fixture loader, scene sync
│   ├── catalog/         # 10 deterministic seeded Star System fixtures (marked DEMO) with distinct layouts
│   └── engine/          # GalaxyEngine, GalaxyScene, StarSystemScene, GalaxyCamera, GalaxyLighting,
│                        # OrbitSystem (Kepler), AsteroidBelt (InstancedMesh + resourceId sync), GalaxyLOD
├── components/galaxy/   # GalaxyCanvas.vue, GalaxyHUD.vue, GalaxyNavigation.vue (breadcrumbs/system switcher),
│                        # StarSystemWorkbench.vue, AgentProfileInspector.vue, PlanetInspector.vue,
│                        # ToolInspector.vue, SkillInspector.vue, RuleInspector.vue
└── views/
    └── GalaxyView.vue   # Unified Agent Galaxy Workbench
```

```mermaid
flowchart LR
    Repo["Companion Store / F08 & F13 Adapters / 10 Demo Fixtures"] --> App["Application Mapper & Scene Sync"]
    App -->|"GalaxyDefinition (Pure TS)"| Engine["GalaxyEngine (Three.js)"]
    Engine -->|"Single Scene / Renderer / RAF"| LOD["GalaxyLOD + Lighting"]
    Engine -->|"Kepler OrbitSolver"| Systems["10x StarSystemScene"]
    Systems -->|"InstancedMesh + resourceId map"| Belts["Inner Skill Belt & Outer Rule Belt"]
    Engine -->|"Pick / Hover / State Snapshot"| View["GalaxyView.vue"]
    View -->|"Read-only Selection"| Inspector["StarSystemWorkbench & Resource Inspectors"]
```
