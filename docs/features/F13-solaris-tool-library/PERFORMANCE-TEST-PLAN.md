---
id: FEAT-013-PERF
title: "F13 Solaris — Performance Test Plan"
domain: features
owner: performance-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Performance Test Plan

## 1. Optimization Architecture
- Starfields batched into 3 `THREE.Points` draw calls (no per-star meshes).
- Procedural planet/sun textures generated once at initialization on offscreen 2D canvas (`512x256` / `256x256`) and disposed on unmount.
- Pixel ratio capped at `Math.min(window.devicePixelRatio || 1, 2)`.
- Hidden-window/tab suspension halts `requestAnimationFrame` and GPU draw calls completely.
- `ToolWorkbenchOverlay` opens/closes without remounting `SolarisCanvas` or rebuilding Three.js geometries.

## 2. Verification Criteria
- Automated lifecycle tests verify single RAF handle, zero leaked window/document listeners, and complete geometry/material/texture/renderer disposal on unmount.
- Desktop FPS and GPU residency remain unfabricated and are marked for manual desktop verification when running headless without a live GPU window.
