---
id: FEAT-AGX-ROTATION
title: "SOLARIS Andromeda Agent Galaxy — Differential Galactic Rotation"
domain: features
status: approved
last_updated: 2026-12-10
owner: system-architect
---

# Differential Galactic Rotation & Motion Decoupling

## 1. Three Independent Motion Levels

1. **Galactic Differential Rotation (`galacticTime`)**:
   Each Star System revolves around the Galactic Core `(0, 0, 0)` using the softened rotation curve:
   $$\omega(r) = \frac{v_{\max}}{\sqrt{r^2 + r_{\text{core}}^2}}, \qquad \theta(t) = \theta_0 + \Delta\theta + \omega(r) \cdot t_{\text{galactic}}$$
   where $v_{\max} = 14.0$ and $r_{\text{core}} = 240$ (`computeDifferentialGalacticOmega()` in `galaxy-layouts.ts`). Inner systems (`r = 300`, $\omega \approx 0.036\text{ rad/s}$) revolve ~3.2x faster than outer systems (`r = 1295`, $\omega \approx 0.011\text{ rad/s}$).
2. **Spiral Arm Shader Pattern Motion (`uTime`)**:
   All `27,900` shader-animated Core/Arm/Dust/Nebula points evaluate $\omega(r)$ directly on the GPU vertex shader (`GALAXY_POINTS_VERTEX_SHADER`), eliminating per-frame JavaScript particle loops.
3. **Local Star System Motion (`localSimulationTime`)**:
   `StarSystemScene.update(localSimulationTime)` evaluates Keplerian orbits ($M = E - e \sin E$) for Planets and Moons plus independent axial spins inside `LocalStarSystemRoot` — strictly decoupled from `GalacticPositionAnchor` (`this.root`).

## 2. Unified Simulation Clock & Controls

- Driven by a single `requestAnimationFrame` loop in `GalaxyEngine.ts` with `MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05`.
- Supports `Pause / Resume`, speed presets (`0.25x`, `0.5x`, `1x`, `2x`), `Reset Sim`, and independent `Galaxy Rotation` toggle (`setGalaxyRotationEnabled`).
- When `Pause` is active, both `galacticTime` and `localSimulationTime` freeze with zero drift; resuming continues seamlessly from exact prior angles.
