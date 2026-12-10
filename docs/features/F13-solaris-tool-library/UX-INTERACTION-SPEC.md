---
id: FEAT-013-UX
title: "F13 Solaris — UX & Interaction Specification"
domain: features
owner: ui-ux-designer
status: approved
last_updated: 2026-12-10
---

# Solaris — UX & Interaction Specification

## 1. Spatial Layer Hierarchy

1. **Layer 0 — Galaxy Environment**: Deep-space background (`#040712` -> `#0b1124`), multi-depth starfield, subtle procedural nebula.
2. **Layer 1 — Solar System Simulation**: Central Sun, orbital paths, `System` & `Filesystem` planets, axial rotation, conditional satellites.
3. **Layer 2 — Interaction Feedback**: Hover/selection halos, `PlanetInformation` floating card, `SatelliteTooltip` projected label, keyboard focus rings.
4. **Layer 3 — Minimal Technical HUD**: Top-left `SolarisBreadcrumb`, top-center `SolarisSearch` (`Ctrl+K`), top-right `SolarisMotionControls` (`Full`/`Balanced`/`Minimal`, Reset Camera, Shortcuts `?`), bottom-left compact keyboard navigation orbit dock.
5. **Layer 4 — Tool Workbench Overlay**: Right-docked glass panel (`clamp(360px, 39%, 520px)` on `>= 1200px` viewports; responsive full-height drawer on narrow viewports).

## 2. State Transitions & Choreography

- **Solar Overview (Default)**: Sun centered; `System` and `Filesystem` planets orbit continuously; **0 satellites rendered**.
- **Hover Planet / Satellite**: Subtle rim highlight + cursor pointer + contextual tooltip (`PlanetInformation` or `SatelliteTooltip`).
- **Click Planet (Overview -> Focus)**: Direct `~1050ms` smooth camera transition to Follow Offset; planet continues orbiting; only selected planet's satellites appear and orbit.
- **Click Different Planet (Focus -> Focus)**: Direct spatial transition to the new planet without returning to Sun; previous satellites hide, new satellites reveal.
- **Click Sun or Overview Breadcrumb**: Smooth transition back to Solar Overview; all satellites hide.
- **Click Satellite**: Camera shifts framing leftward (`OverlayCompositionController`) so planet + satellites remain visible left of the right-docked `ToolWorkbenchOverlay`; `AdaptiveMotionController` eases to `Overlay` profile (`45%` planet orbit, `50%` axial spin, `55%` satellite orbit) without resetting orbital phases.
- **Close Workbench (`Esc` or Close Button)**: Camera restores centered planet framing; motion eases back to `Focus` profile; focus returns to previously focused control.

## 3. Loading, Empty, Error & Non-WebGL Fallback States

- **Loading**: Subtle top HUD loading pill while `/api/v1/tool-library/catalog` loads; 3D environment renders immediately from deterministic seed metadata and hydrates availability/counts.
- **Error**: Dismissible HUD alert banner with Retry action; Tool Playground displays structured error code, sanitized message, and remediation hint (e.g., `"Select an authorized folder first"`).
- **Empty**: If search matches zero tools, inline `"No matching capabilities"` message with clear-search shortcut; Test History shows `"No test runs recorded yet"`.
- **Non-WebGL Fallback**: When WebGL context is unavailable (e.g. headless test/software fallback), renders an interactive spatial orbital map fallback preserving Sun/Planet/Satellite selection, Search, Breadcrumb, and Workbench without reverting to an admin table.
