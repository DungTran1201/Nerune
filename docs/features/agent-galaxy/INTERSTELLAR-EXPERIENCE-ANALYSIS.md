---
id: FEAT-AGX-INTERSTELLAR-ANALYSIS
title: "SOLARIS Andromeda Galaxy & Hyperspace Navigation — Architecture Audit"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# P00 — Codebase Audit & Interstellar Experience Analysis

## 1. Repository & Baseline Verification

- **Current branch**: `feat/agent-galaxy-management` (built atop commit `586cf06` with uncommitted local Andromeda Agent Galaxy upgrade files verified via `git status --short`).
- **Scope guardrails preserved**:
  - `apps/desktop/src/workspace/galaxy/` is the active **SOLARIS Andromeda Agent Galaxy** implementation.
  - F13 (`apps/desktop/src/workspace/solaris/`) and F08 (`ToolExecutor`) remain untouched per `ADR-0020`.
  - No SQLite schema changes; all **11 Star Systems** (`Aiko System` as `SAVED` + 10 `DEMO` systems) remain intact.

## 2. Root-Cause Diagnosis of the Two Current Limitations

### 2.1 Why Focused Star Systems Are Washed Out by Galactic Light

Inspecting [GalaxyScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyScene.ts), [StarSystemScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/StarSystemScene.ts), [AndromedaGalaxy.ts](../../../apps/desktop/src/workspace/galaxy/engine/AndromedaGalaxy.ts), and [GalaxyCamera.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyCamera.ts):

1. **Shared Scene & World Coordinate Space**: Currently all 11 `StarSystemScene`s reside in the same coordinate space as `AndromedaGalaxy`. For example, `sys_developer` orbits at `galacticRadius = 485` while `GalacticCore` extends up to `r = 245` with a `620x420` outer glow sprite, a `175`-radius volumetric shader bulge, and `4,500` luminous white-gold bulge stars.
2. **Always-Visible Andromeda Layers**: `GalaxyScene.applyLODAndFocus()` toggles system-level `StarSystemScene` children via `resolveSystemLODPolicy()`, but **`this.andromeda.group` never turns off during Star System Focus** (`mode === "system" | "planet" | "resource"`). Furthermore, non-selected systems remain visible as beacons (`dimmed: true`).
3. **Combined Visual Failure**: When zooming to `sys_developer` at `distance = 76..100`, the camera sits near `r = 485` looking across `sys_developer` directly toward `(0, 0, 0)`. `GalacticCore` occupies the background right behind the tiny Central Star (`radius = 4.2`), visually drowning the Agent's star, planets, and asteroid belts.
4. **Immediate Camera Cut Without Interstellar Journey**: `GalaxyEngine.selectSystem()` jumps directly into `focusSystem()` using a camera `Orbit/Bezier` pan over a continuous background without separating environments or conveying interstellar distance.

### 2.2 Why Galaxy Density Still Reads Too Sparse in Overview

1. **Moderate Point Budget & Single Arm Morph**: `AndromedaGalaxy` currently allocates `35,200` total points (`4,500` core, `18,000` main spiral arm stars across 2 symmetric-width curves, `3,200` dust, `2,200` nebula, `3,800` halo, `3,500` deep space).
2. **Missing Multi-Scale Galactic Structure**:
   - No **secondary arm fragments / spurs** branching off the primary logarithmic spirals.
   - No distinct **star cluster archetypes** (Compact, Loose, Young O/B, Sparse) — currently all clusters use one uniform knot scatter.
   - Completely empty **inter-arm regions** apart from halo projection.
   - Low **dust & nebula depth variation**, causing outer spiral arms to fade thinly against the `#02040b` clear color.
3. **No Quality Scaling Profile**: Point budgets were hardcoded without a `GalaxyDensityProfile` or `Performance / Balanced / Cinematic` quality switcher.

## 3. Reusable Modules & Planned Extensions

| Module | Current Responsibility | Planned Interstellar Upgrade |
|---|---|---|
| [galaxy-types.ts](../../../apps/desktop/src/workspace/galaxy/engine/galaxy-types.ts) | Modes, LOD tiers, snapshot | Add `HyperspacePhase`, `GalaxyQualityLevel`, `GalaxyDensityProfile`, `HyperspaceStateSnapshot` |
| [AndromedaGalaxy.ts](../../../apps/desktop/src/workspace/galaxy/engine/AndromedaGalaxy.ts) | Core, 2 arms, dust, nebula, halo, deep space | Upgrade with `GalaxyDensityProfile` (~`78k` Balanced / `110k` Cinematic / `42k` Performance), secondary spurs, 4 cluster archetypes, inter-arm dispersion, smooth `setFadeFactor(alpha)` |
| `LocalDeepSpace.ts` *(New)* | N/A | Dedicated 3-tier deep-space starfield (`Far`, `Mid` w/ gentle parallax twinkle, `Near` outside max boundary radius) + faint ambient cosmic wisps; independent seed and distribution from Spiral Arms |
| `HyperspaceTunnel.ts` *(New)* | N/A | Single-draw-call GPU shader star-streak field (`ShaderMaterial`) oriented strictly along camera travel velocity vector `uTravelDir`, parallax speed layers, intensity & streak elongation uniforms |
| `HyperspaceController.ts` *(New)* | N/A | Explicit state machines for Outbound (`TARGET_LOCK` -> `GALAXY_FADE_OUT` -> `HYPERSPACE_ACCELERATION` -> `INTERSTELLAR_TRAVEL` -> `HYPERSPACE_DECELERATION` -> `SYSTEM_ARRIVAL` -> `LOCAL_ENVIRONMENT_REVEAL` -> `STAR_SYSTEM_FOCUS`) & Return (`SYSTEM_FADE_OUT` -> `HYPERSPACE_ACCELERATION` -> `INTERSTELLAR_RETURN` -> `HYPERSPACE_DECELERATION` -> `GALAXY_REVEAL` -> `GALAXY_OVERVIEW`) + saved overview camera restoration |
| [StarSystemScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/StarSystemScene.ts) | `GalacticPositionAnchor` & `LocalStarSystemRoot` | Add `setLocalRebaseActive(active)` to present focused system at `(0,0,0)` without mutating domain coordinates, plus `setRevealStage(...)` / `setFadeFactor(...)` for staged Arrival Reveal & System Fade Out |
| [GalaxyCamera.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyCamera.ts) | Orbit, Pan, Zoom, Fit Galaxy, Arm, System, Planet | Expose state capture/restore (`captureViewState`, `restoreViewState`), hyperspace waypoint interpolation, FOV warp easing (`44° -> 54° -> 44°`), and `StarSystemBoundaryRadius`-driven local framing |
| [GalaxyScene.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyScene.ts) | Scene root composition | Enforce hard spatial separation (`galaxy` vs `hyperspace` vs `local`), attach `LocalDeepSpace` & `HyperspaceTunnel` within the **single `THREE.Scene`**, and truly hide non-focused systems + `AndromedaGalaxy` in local focus |
| [GalaxyEngine.ts](../../../apps/desktop/src/workspace/galaxy/engine/GalaxyEngine.ts) | Single `WebGLRenderer`, single RAF loop | Integrate `HyperspaceController`, coordinate rebasing at `SYSTEM_ARRIVAL` / `SYSTEM_FADE_OUT` with zero visual pop, `QualityLevel` switching, pointer/interaction lock during flight, honest telemetry |
| [GalaxyHUD.vue](../../../apps/desktop/src/workspace/components/galaxy/GalaxyHUD.vue), [GalaxyView.vue](../../../apps/desktop/src/workspace/views/GalaxyView.vue) | Top HUD, Bottom controls, Inspector | Scoped Overview vs Hyperspace HUD vs Local HUD (`Return to Galaxy`, hide Overview-only buttons in Local Focus, compact Hyperspace progress indicator, Inspector auto-hidden during hyperspace cruise) |

## 4. Target Dual-Environment & State Machine Architecture

```mermaid
flowchart TB
  Scene[Single THREE.Scene + Single WebGLRenderer]
  Scene --> GalaxyEnv[Galaxy Environment: AndromedaGalaxy + All 11 Systems + Galactic Orbits]
  Scene --> HyperspaceFX[HyperspaceTunnel GPU Star Streaks]
  Scene --> LocalEnv[Local Deep Space Environment: LocalDeepSpace + Isolated Rebased System at Origin]

  GalaxyEnv -->|Overview / Arm / FadeOut / Reveal| Active
  HyperspaceFX -->|Accel / Cruise / Decel| Active
  LocalEnv -->|Arrival Reveal / Star System Focus| Active
```

### Coordinate Rebasing Without Mutating Domain Data

- **Domain (`StarSystemDefinition.orbit`)**: Always preserves authoritative `galacticRadius`, `baseAngle`, `angularOffset`, `placement`, and world coordinates.
- **Presentation (`StarSystemScene.root.position`)**:
  - In **Galaxy Mode**: `root.position = computeGalacticPositionAtTime(placement, galacticTime)`.
  - At **`SYSTEM_ARRIVAL`**: Simultaneously sets `sys.setLocalRebaseActive(true)` (`root.position = (0,0,0)`) and translates the camera anchor/position by `-systemGalacticPos`, yielding mathematically identical screen projection (`0px` jump) while giving `(0,0,0)` depth-buffer precision and centering all lighting/shadows locally.
  - At **`SYSTEM_FADE_OUT -> HYPERSPACE_ACCELERATION` (Return / Jump to next system)**: Reverses the rebase cleanly (`setLocalRebaseActive(false)` + translate camera back by `+systemGalacticPos`), then launches hyperspace cruise through true Andromeda space back to Overview or directly to System B.
