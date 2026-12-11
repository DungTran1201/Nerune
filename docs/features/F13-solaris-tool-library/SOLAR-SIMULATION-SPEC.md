---
id: FEAT-013-SIMULATION
title: "F13 Solaris — Solar Simulation & Camera Follow Specification"
domain: features
owner: threejs-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Solar Simulation & Camera Follow Specification

See [`D-SOL-003`](../../../diagrams/solaris/D-SOL-003-orbital-simulation.md) and [`D-SOL-004`](../../../diagrams/solaris/D-SOL-004-camera-follow-sequence.md).

## 1. Stylized Orbital Mechanics

Each planet uses a stylized `OrbitConfig`:
- `semiMajorAxis`, `eccentricity`, `inclination` (radians), `ascendingNode` (radians), `orbitalSpeed` (rad/s), `initialPhase` (radians).
- Parametric ellipse in orbital plane:
  - $b = a \sqrt{1 - e^2}$
  - $x = a \cos(\theta) - a \cdot e$, $z = b \sin(\theta)$
  - Rotated by `inclination` around X and `ascendingNode` around Y.
- Phase continuity: $\theta_{t+\Delta t} = (\theta_t + \omega \cdot m_{\text{profile}} \cdot \Delta t) \bmod 2\pi$. Changing speed multiplier never jumps or resets $\theta$.

## 2. Axial Rotation vs Satellite Decoupling

- `PlanetPositionAnchor` receives ONLY orbital translation $(x, y, z)$.
- `AxialRotationGroup` (child of `PlanetPositionAnchor`) receives `axialTilt` and accumulates axial spin.
- `SatelliteOrbitSystem` is a sibling of `AxialRotationGroup` (child of `PlanetPositionAnchor`) so satellites orbit the planet's center without inheriting axial self-rotation.

## 3. Follow Camera Rig

- `TrackingTargetResolver`: Resolves target world position every frame (`(0,0,0)` in Overview; `planetAnchor.getWorldPosition()` in Planet Focus / Workbench).
- `FollowInterpolation`: Smoothly interpolates `currentLookAt` toward `targetWorldPos` using exponential damping, preventing lag drift and avoiding any coupling to planet axial rotation.
- `ManualOrbitController`: Pointer drag updates spherical `azimuth` and `polar` angles; wheel updates `distance` within `[minDistance, maxDistance]`. User angles are preserved during follow tracking until explicit `Reset Camera` or navigation change.
- `OverlayCompositionController`: When `ToolWorkbenchOverlay` opens, offsets the camera look-at rightwards in camera-space so the planet and its satellites sit comfortably in the left visible area.
- Direct Planet-to-Planet transitions interpolate `currentLookAt` directly from old planet to new planet without returning to the Sun.
