---
id: FEAT-013-LIFECYCLE
title: "F13 Solaris — Animation & Resource Lifecycle Specification"
domain: features
owner: threejs-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Animation & Resource Lifecycle Specification

See [`D-SOL-005`](../../../diagrams/solaris/D-SOL-005-adaptive-motion-state-machine.md) and [`D-SOL-010`](../../../diagrams/solaris/D-SOL-010-resource-lifecycle.md).

## 1. Single Render Loop Ownership

- `SolarisEngine` owns a single `requestAnimationFrame` handle (`rafId`).
- `start()` is idempotent; calling it while active never spawns a second loop.
- Frame delta `dt` is clamped to `<= 0.05s` (`50ms`) so browser/Electron background throttling never causes orbital leaps.

## 2. Adaptive Motion Profiles

Base multipliers (for `Balanced` preset; `Full` scales up `1.25x`, `Minimal` scales `0.35x`, `prefers-reduced-motion` scales to `0` or near-static):

| Motion State | Planet Orbit | Axial Spin | Satellite Orbit |
|---|---:|---:|---:|
| `ambient` | `1.00` | `1.00` | Hidden (`0`) |
| `focus` | `0.75` | `0.80` | `1.00` |
| `inspection` | `0.65` | `0.65` | `0.75` |
| `overlay` | `0.45` | `0.50` | `0.55` |
| `inactive` | `0.00` | `0.00` | `0.00` |

Transitions smoothly interpolate multipliers over `~450ms` via exponential smoothing.

## 3. Suspend, Resume & Disposal

- `document.visibilitychange` (`hidden`) or zero-area container pauses RAF scheduling (`inactive`) and cancels pending RAF without destroying scene state.
- `visibilitychange` (`visible`) resumes cleanly without duplicating event listeners or RAF loops.
- `dispose()` cancels `rafId`, disconnects `ResizeObserver`, removes pointer/wheel/visibility/reduced-motion listeners, recursively disposes all `BufferGeometry`, `Material`, and `Texture` instances, and calls `renderer.dispose()`.
