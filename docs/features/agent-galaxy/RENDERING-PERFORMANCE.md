---
id: FEAT-AGX-PERF
title: "SOLARIS Andromeda Agent Galaxy — Rendering Performance & Telemetry"
domain: features
status: verified
last_updated: 2026-12-10
owner: system-architect
---

# Rendering Performance & Honest Telemetry

## 1. Optimization Techniques

1. **Single Render Context**: `GalaxyEngine.ts` owns 1 `THREE.WebGLRenderer`, 1 `THREE.Scene`, 1 `PerspectiveCamera`, and 1 `requestAnimationFrame` loop (`MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05`).
2. **Environment Switching Without Destruction**: Switching between Andromeda Overview, Hyperspace cruise, and Isolated Local System toggles group visibility, shader fade uniforms, and coordinate rebasing rather than recreating renderers or destroying scenes.
3. **Single-Draw-Call Shaders**:
   - `AndromedaGalaxy.ts`: Core bulge, Spiral Arms, Spurs, Inter-Arm Disk, Dust Lanes, and Nebula clouds animate differential $\omega(r)$ entirely on GPU via `uTime`.
   - `HyperspaceTunnel.ts`: All directional star streaks (`420..1280` quads) render in **1 WebGL Draw Call** (`gl_Position` aligned to `uTravelDir`).
   - `LocalDeepSpace.ts`: Dedicated 3-layer local deep-space starfield with subtle GPU scintillation.
4. **Instanced Asteroid Belts & Pooled Lighting**: Skill/Rule belts use `THREE.InstancedMesh` indexed by `resourceId`; `GalaxyLighting` caps lights at `<= 4` (1 pooled shadow-casting `PointLight`).
5. **Screen-Space Label De-Cluttering**: `emitProjectedLabels()` suppresses labels outside `galaxy` environment and resolves screen overlaps in Overview/Arm mode.

## 2. Telemetry Honesty Policy (P09)

- **Render FPS**: Rolling mean from live `RAF` delta intervals.
- **CPU Frame Time (`ms`)**: Measured via `performance.now()` wrapping `stepFrame()` + `renderer.render()`.
- **Draw Calls / Triangles / Memory**: Read directly from `renderer.info.render` and `renderer.info.memory`.
- **Galaxy Points**: Reports `GalaxyScene.getVisiblePointCount()` accurately reflecting active environment particles (`Andromeda` in Galaxy mode, `LocalDeepSpace` in Local Focus, active streaks + transitioning layers in Hyperspace).
- **GPU Utilization**: Explicitly reported as `Unavailable (WebGL Renderer Only)` with no synthetic GPU/Latency fabrication.
