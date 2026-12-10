---
id: FEAT-AGX-TESTS
title: "SOLARIS Andromeda Galaxy & Hyperspace — Test Plan & Acceptance Matrix"
domain: features
status: verified
last_updated: 2026-12-10
---

# Agent Galaxy Test Plan & Acceptance Matrix

## 1. Automated Test Suites

| Suite | Scope | Verified Assertions |
|---|---|---|
| `apps/desktop/tests/galaxy-domain-mapping.spec.ts` | Data Model, Spatial Bounds, Uniqueness, Adapters | 10 `DEMO` + `SAVED` Workspace systems (`11` total), >=3 planets per system, zero clearance overlaps, unique `layoutSignature`, `validateGalaxySpatialDistribution`, differential $\omega(r)$, Global vs Agent rules, F08 vs F13 isolation. |
| `apps/desktop/tests/galaxy-simulation-sync.spec.ts` | Andromeda Density, Dual-Environment Isolation, Hyperspace FSM, Kepler Orbits, `InstancedMesh` Sync | Quality presets (`performance` < `balanced` > 60k < `cinematic`), secondary arm spurs + inter-arm disk, Outbound & Return `HyperspaceController` state machines, coordinate rebasing at `(0,0,0)` without mutating domain placement, strict `andromeda.group.visible === false` & non-selected system hiding in `local` mode, `LocalDeepSpace` & `HyperspaceTunnel` lifecycle, Kepler residual $< 10^{-9}$, `resourceId` sync. |
| `apps/desktop/tests/galaxy-ui.spec.ts` | Unified UI, Scoped Local/Overview HUD, Telemetry, Inspectors | Single `#nav-tab-galaxy`, Overview metrics, full drill-down Inspector hierarchy, collapsible Inspector, `Quality` preset button, Overview controls vs Scoped Local HUD (`#galaxy-return-btn` shown & Overview-only layer buttons omitted in Local Focus), honest `Unavailable` GPU telemetry, absence of forbidden CRUD/LLM/Execution UI. |
| `apps/desktop/tests/companion-ui.spec.ts` & legacy F04/F05/F08/F13 suites | Regression Preservation | Workspace navigation, companion storage/config, F08 `ToolExecutor`, and F13 SOLARIS Tool Library remain passing (`11/11` files, `57/57` tests). |

## 2. Real Electron WebGL Verification

Executed via Electron `45.0.0` against built `apps/desktop/dist/index.html` (`1360x840` viewport, `12th Gen Intel(R) Core(TM) i5-12400F`, `NVIDIA GeForce GTX 1650`, `7.85 GB RAM`):
- Captured & visually verified **Overview (Balanced & Cinematic)**, **Hyperspace Outbound (`INTERSTELLAR_TRAVEL`)**, **Isolated Local System (`Developer System`)**, **Hyperspace Return (`INTERSTELLAR_RETURN`)**, and **Returned Overview**.
- Verified Galactic Core absence in Local Focus, directional camera-aligned streaks, auto-hidden Inspector during hyperspace flight, and honest real-time telemetry across presets.

## 3. Manual Desktop Acceptance Checklist

- [ ] Launch full Electron app (`pnpm dev`), sign in, and manually test Orbit/Pan/Wheel Zoom inside Isolated Local System (`Developer System`) and across multiple distant systems.
- [ ] Visually test clicking `Arrive Now` / `Arrive Galaxy` mid-hyperspace flight to confirm crisp skip transitions.
- [ ] Raycast hover tooltips and direct 3D clicks on individual Skill and Rule asteroids in isolated Local Focus.
