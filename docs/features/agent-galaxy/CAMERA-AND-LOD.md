---
id: FEAT-AGX-CAMERA-LOD
title: "SOLARIS Andromeda Galaxy — Dual Environments, Hyperspace & 4-Tier LOD"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# Dual Spatial Environments, Hyperspace Navigation, Camera & 4-Tier LOD

## 1. Two Strictly Separated Spatial Environments

1. **Galaxy Environment (`galaxy`)**: Displays `AndromedaGalaxy` (`GalacticCore`, `SpiralArms`, `DustLanes`, `NebulaClouds`, `GalacticHalo`, `DeepSpaceStarfield`), all `11` Star Systems (`LOD 0` / `LOD 1`), Galactic Orbit hints, and screen-projected Agent labels.
2. **Local Deep Space Environment (`local`)**: Active after `SYSTEM_ARRIVAL` through `STAR_SYSTEM_FOCUS` (`system`, `planet`, `resource` drill-down). Truly sets `andromeda.group.visible = false`, hides all non-selected `StarSystemScene`s and Galaxy labels, enables dedicated 3-layer `LocalDeepSpace` (`LocalFarStars`, `LocalMidStars`, `LocalNearStars` kept outside max system boundary + faint cosmic wisps), and rebases the selected system's presentation root to `(0, 0, 0)` without mutating domain placement.

## 2. Hyperspace Outbound & Return State Machines (`HyperspaceController.ts`)

```mermaid
stateDiagram-v2
  GALAXY_OVERVIEW --> TARGET_LOCK: Select Star System
  TARGET_LOCK --> GALAXY_FADE_OUT
  GALAXY_FADE_OUT --> HYPERSPACE_ACCELERATION
  HYPERSPACE_ACCELERATION --> INTERSTELLAR_TRAVEL
  INTERSTELLAR_TRAVEL --> HYPERSPACE_DECELERATION
  HYPERSPACE_DECELERATION --> SYSTEM_ARRIVAL: Rebase System -> Origin (0,0,0)
  SYSTEM_ARRIVAL --> LOCAL_ENVIRONMENT_REVEAL
  LOCAL_ENVIRONMENT_REVEAL --> STAR_SYSTEM_FOCUS

  STAR_SYSTEM_FOCUS --> SYSTEM_FADE_OUT: Return to Galaxy
  SYSTEM_FADE_OUT --> HYPERSPACE_ACCELERATION: Restore Galactic Coords
  HYPERSPACE_ACCELERATION --> INTERSTELLAR_RETURN
  INTERSTELLAR_RETURN --> HYPERSPACE_DECELERATION
  HYPERSPACE_DECELERATION --> GALAXY_REVEAL
  GALAXY_REVEAL --> GALAXY_OVERVIEW
```

- **Directional GPU Star Streaks (`HyperspaceTunnel.ts`)**: Single-draw-call `ShaderMaterial` aligning star-streak quads along camera velocity vector `uTravelDir` with depth parallax (`aSpeed`) and smooth acceleration/deceleration length modulation.
- **Seamless Rebasing**: At `SYSTEM_ARRIVAL`, `StarSystemScene.setLocalRebaseActive(true)` moves presentation `root` to `(0,0,0)` simultaneously with `GalaxyCamera.shiftFrameOffset(-galPos, true)` (`near = 0.22, far = 6200`) for zero visual jump. Leaving local space reverses the offset cleanly (`+galPos`) and restores saved overview camera state (`azimuth`, `polar`, `distance`, `panOffset`).

## 3. Camera Distance Bands & 4-Tier LOD

- **LOD 0 (`overview`)**: Full Andromeda Overview (`fitGalaxy()`, `near = 2.5`, `far = 12000`), Agent star beacons (`3.2x–4.4x`), zero planetary/belt clutter.
- **LOD 1 (`arm`)**: `Galactic Arm View` (`420..720` span) showing nearby planetary markers along the arm.
- **LOD 2 (`system`)**: Isolated at `(0,0,0)`, framed dynamically from `StarSystemBoundaryRadius` (`max(76, boundary * 2.08)`), staged Reveal (`Central Star` -> `Planets` -> `Orbits` -> `Moons` -> `Skill Belt` -> `Rule Belt` -> `Boundary`), pooled shadow `PointLight`.
- **LOD 3 (`object`)**: Close Planet, Tool Satellite, or Asteroid focus inside isolated local space.
