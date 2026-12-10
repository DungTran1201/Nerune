---
id: FEAT-013-TEST-PLAN
title: "F13 Solaris — Test Plan"
domain: features
owner: qa-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Test Plan

## 1. Unit Tests (`apps/desktop/tests/`)
- `solaris-simulation.spec.ts`:
  - Elliptical/inclined orbital position calculations, initial phase, independent axial rotation, satellite position relative to parent anchor (unaffected by planet spin), phase preservation across speed multiplier changes.
  - Camera follow tracking, decoupling from axial spin, manual orbit retention, direct planet-to-planet transition, Workbench left-framing offset.
  - Adaptive motion profile transitions, delta-time independence, large frame delta clamping, suspend/resume without phase reset or duplicate loops, reduced motion.
- `solaris-tool-domain.spec.ts`:
  - System-managed catalog registration (7 tools, 2 categories), immutability, schema validation, config validation/reset, unknown tool rejection, sanitized test history persistence (`Migration 013`), legacy `ToolExecutor` preservation.
- `solaris-filesystem-security.spec.ts`:
  - Native grant requirement, arbitrary ungranted path rejection, path traversal (`../`), symlink escape (file & directory symlinks), sensitive directory & file denylists, unsupported extension & binary rejection, file size cap, depth limit, result count cap, read-only behavior.

## 2. Vue Component Tests (`solaris-ui.spec.ts`)
- Initial Solar Overview (Sun + 2 planets, 0 satellites), planet selection, satellite visibility scoping, satellite selection, breadcrumb navigation, `Ctrl+K` search navigation, Workbench tabs (`Overview`, `Configuration`, `Test Playground`), schema-driven form controls (no raw JSON editor), test execution loading/success/error states, keyboard shortcuts, `Esc` focus restoration, and non-WebGL fallback.

## 3. Lifecycle & Integration Tests
- Single RAF loop across repeated mount/unmount, planet switches, Workbench open/close, and visibility suspend/resume; listener cleanup; geometry/material/renderer disposal; full HTTP `/api/v1/tool-library/*` auth + CSRF + rate limit integration.
