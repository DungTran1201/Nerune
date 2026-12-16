---
id: FEAT-AGX-UPGRADE-ANALYSIS
title: "SOLARIS — Andromeda Agent Galaxy Upgrade Analysis (P00)"
domain: features
status: approved
last_updated: 2026-12-10
owner: system-architect
---

# P00 – Repository Discovery & Andromeda Galaxy Upgrade Audit

## 1. Repository & Git Baseline Audit

- **Active Branch**: `feat/agent-galaxy-management` (`586cf06 feat(galaxy): implement SOLARIS Agent Galaxy Management System`, clean working tree).
- **Upstream Comparison (`feat/solaris-tool-library` at `d165f6e`)**:
  - `apps/desktop/src/workspace/solaris/` holds the F13 SOLARIS single-solar-system Tool Library (`SolarisEngine.ts`, `GalaxyEnvironment`, `SolarSystemScene`, `orbital-math.ts`, `AdaptiveMotionController`, `SolarisCameraController`) and remains completely intact and unmodified (`git diff` empty).
  - `ADR-0020` (`tool-library` isolation vs F08 `ToolExecutor`) remains preserved: F08 and F13 are never merged.
- **Current Agent Galaxy Implementation (`apps/desktop/src/workspace/galaxy/`)**:
  - `domain/`: `galaxy-model.ts`, `star-system-model.ts`, `celestial-body-model.ts`, `resource-bindings.ts`.
  - `application/`: `agent-resource-mapper.ts`, `galaxy-fixture-loader.ts`, `galaxy-scene-sync.ts`, `galaxy-service.ts`.
  - `catalog/`: `demo-star-systems.ts` (10 `DEMO` systems), `demo-galaxy.ts`, `galaxy-layouts.ts`.
  - `engine/`: `GalaxyEngine.ts`, `GalaxyScene.ts`, `StarSystemScene.ts`, `OrbitSystem.ts`, `AsteroidBelt.ts`, `CelestialBody.ts`, `GalaxyCamera.ts`, `GalaxyLighting.ts`, `GalaxyLOD.ts`.
  - `views/` & `components/galaxy/`: `GalaxyView.vue`, `GalaxyCanvas.vue`, `GalaxyHUD.vue`, `GalaxyNavigation.vue`, `StarSystemWorkbench.vue`, and 5 read-only inspectors.

---

## 2. Concrete Limitations Identified in Current Codebase

| Area | Current Implementation & Symbol | Observed Limitation |
|---|---|---|
| **Spatial Scale & Placement** | `computeGalacticSpiralPosition()` in `galaxy-layouts.ts` & `loadAgentGalaxy()` in `galaxy-fixture-loader.ts` | Places systems at small radii (`115..445` units) relative to `boundaryRadius` (`42..58` units), clustering all 11 systems near screen center without enforcing `dist >= rA + rB + minimumGap`. Live systems are appended without unified spiral-arm re-indexing. |
| **Discrete Boundary Clutter** | `resolveSystemLODPolicy()` in `GalaxyLOD.ts` & `StarSystemScene.boundaryRing` | Sets `showBoundaryRing: true` across all 11 systems in `overview` mode, producing 11 discrete circular wireframe rings instead of an organic galaxy. |
| **Missing Galactic Morphology** | `GalaxyScene.buildGalacticSpiralGuides()` & `GalaxyEnvironment` | Uses only 3 `CatmullRomCurve3` `THREE.Line` arcs and a uniform spherical background starfield. Lacks a multi-layered **Galactic Core**, volumetric **Spiral Arms** ($r(\theta) = r_0 e^{b\theta}$), **Dust Lanes**, **Nebula Clusters**, and **Galactic Halo**. |
| **Zero Galactic Rotation** | `StarSystemScene` constructor (`this.root.position.set(...)`) | Star systems are fixed statically in world space. There is no differential galactic rotation ($\omega(r) = v_{\max} / \sqrt{r^2 + r_{\text{core}}^2}$) and no separation between `GalacticPositionAnchor` and `LocalStarSystemRoot`. |
| **Camera Scale & Clipping** | `GalaxyCamera.ts` (`OVERVIEW_BOUNDS`, `update()`) & `GalaxyEngine.ts` (`PerspectiveCamera(..., 0.4, 2400)`) | Fixed `far = 2400` and overview distance `580` are insufficient for an Andromeda-scale disk & halo. Direct target `lerp` during cross-galaxy A -> B flight can cut straight through the Galactic Core. |
| **3-Tier vs 4-Tier LOD & Telemetry** | `GalaxyLOD.ts`, `GalaxyEngine.getPerformanceStats()`, `GalaxyHUD.vue` | Lacks `LOD 1` (Galactic Arm View). Telemetry lacks `cpuFrameMs`, `pointsCount`, and `instanceCount`, and speed presets lack `0.25x`. Top HUD and bottom controls lack toggles for `Spiral Arms`, `Nebula`, `Starfield`, `Galaxy Rotation`, `Labels`, and `Fit Galaxy`. |

---

## 3. Reusable Components & Preservation Rules

1. **Preserve Untouched**: F04/F05/F08/F13 data models, SQLite schema, `ToolExecutor`, `tool-library`, `SolarisEngine`, and all existing Inspector semantics (`AgentProfile`, `Planet`, `Satellite`, `Skill`, `Rule`).
2. **Reuse Directly**:
   - `OrbitSystem.ts` Keplerian solver ($M = E - e \sin E$) and `MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05` simulation clock discipline.
   - `AsteroidBelt.ts` `InstancedMesh` + `resourceId` incremental sync (`diffAsteroidBeltItems`).
   - `SharedCelestialResources` unit geometry/texture pooling and `GalaxyLighting` pooled shadow `PointLight`.
   - `GalaxyCanvas.vue` non-WebGL accessible DOM fallback for headless tests.

---

## 4. Target Andromeda Architecture & Performance Guardrails

- **Coordinate Scale**: Galactic Disk radius `~1450` units (`r0 = 140`, `b = 0.31`, 2 logarithmic primary arms with `k = 0, 1`, tilted disk plane), Galactic Halo extending to `~2400` units, Deep Space layers out to `~5200` units, dynamic `camera.far` up to `8000+` with near-plane scaling (`near >= 1.0` in Overview) to prevent z-fighting.
- **GPU Shader-Driven Spiral Arms & Halo**: Render `~28,000+` stars and dust/nebula layers via `THREE.Points` + custom `THREE.ShaderMaterial` driven by a single `uTime` uniform (for gentle pattern rotation) and vertex attributes (`aRadius`, `aBaseAngle`, `aSize`, `aColor`, `aArmWeight`), eliminating per-frame JS buffer uploads!
- **Differential Galactic Motion**: Separate `GalacticPositionAnchor` (revolving around `(0,0,0)` via $\omega(r) = v_{\max} / \sqrt{r^2 + r_{\text{core}}^2}$) from `LocalStarSystemRoot` (preserving internal Keplerian planetary & moon phase independent of galactic revolution).
- **Safe Inter-System Spacing**: Enforce `distance(A, B) >= A.boundaryRadius + B.boundaryRadius + 155` across all 11 systems (`10 DEMO + 1 LIVE`) distributed across Arm 0, Arm 1, inner-arm transition, and outer-arm regions.
- **Performance Guardrails**: Maintain single `WebGLRenderer`, single `THREE.Scene`, single `RAF` loop, <= 4 active scene lights, 4-tier LOD, label overlap suppression in Overview, and honest real-time telemetry (`FPS`, `CPU Frame ms`, `Draw Calls`, `Triangles`, `Points`, `Instances`, `Geometries`, `Textures`, and explicit `N/A` where hardware GPU % is unavailable in renderer).

---

## 5. Phased Implementation Plan

- **G01**: Spatial placement model (`GalaxyPlacement`), Andromeda bounds, minimum gap validation, and 11-system arm distribution.
- **G02**: Procedural `AndromedaGalaxyBackdrop` (`GalacticCore`, 2 `LogarithmicSpiralArms`, `DustLanes`, `NebulaClouds`, `GalacticHalo`, multi-layer `DeepSpace`).
- **G03**: Differential galactic rotation (`omega(r)`), `GalacticPositionAnchor` / `LocalStarSystemRoot` decoupling, unified `SimulationClock` (`0.25x / 0.5x / 1x / 2x`).
- **G04**: Multi-scale `GalaxyCamera` (Dynamic clipping, `fitGalaxy()`, curved arc A -> B flight clearing Galactic Core, 4 scale bands).
- **G05**: 4-tier `GalaxyLOD`, non-overlapping label projection, Top HUD + Bottom Simulation Controls (`Galaxy Rotation`, `Nebula`, `Starfield`, `Spiral Arms`, `Orbits`, `Belts`, `Labels`, `Fit Galaxy`), unified honest telemetry.
- **G06 & G07**: Unit/integration tests, real Electron WebGL benchmarks on GTX 1650, `typecheck`, `lint`, `build`, `test:smoke`, and full documentation under `docs/features/agent-galaxy/`.
