---
id: FEAT-AGX-TESTS
title: "SOLARIS Agent Galaxy — Test Plan & Acceptance Matrix"
domain: features
status: verified
last_updated: 2026-12-10
---

# Agent Galaxy Test Plan & Acceptance Matrix

## 1. Automated Test Suites

| Suite | Scope | Verified Assertions |
|---|---|---|
| `apps/desktop/tests/galaxy-domain-mapping.spec.ts` | Data Model, Uniqueness, Spatial Clearance, Adapters | 10+ Star Systems (`DEMO`), >=3 planets per system, zero spatial clearance violations, unique `layoutSignature` across all systems, Global vs Agent rule separation, F08 vs F13 read-only adapter separation, zero duplicate IDs, non-hardcoded overview metrics. |
| `apps/desktop/tests/galaxy-simulation-sync.spec.ts` | Kepler Math, Rotation, `InstancedMesh` Sync, Lighting, LOD | Kepler residual $< 10^{-9}$, time-based FPS-independent orbital evaluation, independent Star/Planet/Satellite spin, `SatelliteOrbitSystem` sibling isolation, dynamic Skill & Rule asteroid add/update/delete by `resourceId` without shifting siblings, pooled light cap (`<= 4` lights, 1 `PointLight`), LOD belt visibility. |
| `apps/desktop/tests/galaxy-ui.spec.ts` | Unified UI, Navigation Consolidation, Read-Only Inspectors | Single `#nav-tab-galaxy` ("Agent Galaxy") replacing `#nav-tab-agents`/`skills`/`rules`/`tools`, Overview metrics, drill-down (`System` -> `Star` -> `Planet` -> `Tool` -> `Skill` -> `Rule`), collapsible Inspector preserving canvas, simulation controls, absence of forbidden CRUD/upload/execution UI, live reactive asteroid count update. |
| `apps/desktop/tests/companion-ui.spec.ts` | Workspace Navigation Regression | Confirms `#nav-tab-galaxy` integration alongside Chat, Avatar Stage, Model Manager, and Memory views. |
| `apps/desktop/tests/solaris-simulation.spec.ts`, `solaris-ui.spec.ts`, `solaris-tool-domain.spec.ts`, `tools-ui.spec.ts` | Legacy Preservation | Confirms F08 `ToolExecutor` and F13 SOLARIS Tool Library remain intact. |

## 2. Real Electron WebGL Verification

Executed via Electron 45 against built `apps/desktop/dist/index.html` (`1280x800` viewport, `NVIDIA GeForce GTX 1650`, `Intel Core i5-12400F`, `7.85 GB RAM`):
- Verified `WebGLRenderer` active rendering (`#galaxy-webgl-canvas` visible, zero console errors/warnings).
- Measured real `renderer.info` draw calls, triangles, geometries, textures, active lights, JS heap, and focus transition times across Overview, `sys_developer`, and `sys_system_architect`.

## 3. Manual Desktop Acceptance Checklist

- [ ] Launch full Electron app (`pnpm dev`) and sign in to inspect interactive mouse Orbit (left-drag), Pan (right-drag / Shift+drag), and Wheel Zoom across all 11 systems.
- [ ] Verify smooth easing camera transition when clicking directly between two Star Systems in 3D space.
- [ ] Verify Raycasting hover tooltips and click selection on individual Skill and Rule asteroids in WebGL 3D space.
