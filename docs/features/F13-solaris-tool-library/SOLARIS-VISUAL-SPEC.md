---
id: FEAT-013-VISUAL
title: "F13 Solaris — Visual Design Specification"
domain: features
owner: ui-ux-designer
status: approved
last_updated: 2026-12-10
---

# Solaris — Visual Design Specification

## 1. Art Direction

**Premium Astronomical Interface / Cinematic Space Environment / Minimal Technical HUD**

- **Galaxy Canvas**: Deep-navy cosmic backdrop (`#040712` to `#0a1020`) with three depth-layered starfields (far dim static, mid subtle twinkle, near warm/cool accent stars) and a restrained dual-tone procedural nebula sprite (`0.14` opacity).
- **Sun**: Warm solar gold-amber photosphere (`#fbbf24` -> `#f97316`) with procedural turbulence texture and restrained additive corona glow.
- **Planet 1 — System**: Cool cyan-titanium core (`#38bdf8` / `#0ea5e9` / `#1e293b`), procedural telemetry band texture, thin planetary ring, `axialTilt = 0.22 rad`.
- **Planet 2 — Filesystem**: Warm amber-terracotta archive world (`#f59e0b` / `#d97706` / `#451a03`), procedural stratified terrain texture, soft warm atmosphere rim, `axialTilt = -0.31 rad`.
- **Satellites**: Faceted/spherical celestial probes with metallic/luminous accents, distinct thin orbit rings, and enlarged invisible hit spheres (`2.2x` visual radius) for reliable pointer picking.
- **Orbital Paths**: Crisp thin anti-aliased `LineLoop` ellipses (`opacity: 0.22` idle, `0.6` hovered/selected).

## 2. Theme Compatibility (Light & Dark)

- The 3D space canvas preserves its dark-space identity for readability of celestial bodies and thin orbits.
- HUD pills and `ToolWorkbenchOverlay` consume repository design tokens (`--glass-surface-strong`, `--glass-blur`, `--text-primary`, `--text-secondary`, `--btn-surface-*`, `--status-success-*`, `--status-error-*`) from `apps/desktop/src/assets/tokens.css`, ensuring `>= 4.5:1` contrast in both `light` and `dark` Workspace themes.
