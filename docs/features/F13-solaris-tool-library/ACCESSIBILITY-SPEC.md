---
id: FEAT-013-A11Y
title: "F13 Solaris — Accessibility Specification"
domain: features
owner: vue-ui-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Accessibility Specification

1. **Keyboard Navigation**:
   - Every celestial navigation target (`Solar Overview / Sun`, `System` planet, `Filesystem` planet, and focused planet's tool satellites) is reachable via keyboard in the bottom-left accessible spatial dock (`role="navigation"`, `aria-label="Solaris Celestial Navigation"`) and breadcrumb (`aria-label="Solaris Navigation Breadcrumb"`).
   - `Ctrl+K` / `Cmd+K` opens Global Capability Search (`aria-modal="true"`, arrow keys + Enter + `Esc`).
   - `Esc` closes Search, Shortcuts popover, or `ToolWorkbenchOverlay` (restoring focus to the previously focused trigger element).
   - `0` returns to Solar Overview; `1`/`2` focus System/Filesystem planets; `R` resets camera.
2. **Focus Management**:
   - Opening `ToolWorkbenchOverlay` moves focus to the overlay header close/tab controls (`nextTick`).
   - Closing `ToolWorkbenchOverlay` restores focus to the last focused satellite chip or trigger.
   - All icon-only buttons define explicit `aria-label` and `title`.
3. **Reduced Motion**:
   - Honors `window.matchMedia('(prefers-reduced-motion: reduce)')` on mount and live change events, automatically engaging minimal/paused orbital motion while retaining instant camera framing.
4. **Non-Color Indicators**:
   - Availability, selection, and test status always pair text labels and icons (`<AppIcon>`) with color badges.
