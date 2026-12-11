---
id: FEAT-013-AC
title: "F13 Solaris — Acceptance Criteria"
domain: features
owner: business-analyst
status: approved
last_updated: 2026-12-10
---

# Solaris — Acceptance Criteria

- **AC-SOL-01**: Workspace `Tools` navigation tab opens Solaris inside the existing Workspace Panel without spawning another BrowserWindow or affecting Avatar Stage.
- **AC-SOL-02**: Solar Overview displays Sun, `System` planet, `Filesystem` planet, orbital paths, and galaxy environment, with zero tool satellites visible.
- **AC-SOL-03**: Selecting a planet activates Follow Camera (tracking planet orbital translation without inheriting axial spin) and reveals only that planet's satellites.
- **AC-SOL-04**: Selecting another planet transitions directly without returning to the Sun; clicking Sun or Overview breadcrumb hides all satellites and restores overview framing.
- **AC-SOL-05**: Selecting a satellite opens right-docked `ToolWorkbenchOverlay` (`Overview`, `Configuration`, `Test Playground`) while keeping the 3D scene mounted and shifting the planet leftward.
- **AC-SOL-06**: `Ctrl+K` global capability search resolves matching tools, navigates to parent planet, highlights the satellite, and opens Workbench.
- **AC-SOL-07**: Adaptive Motion Controller supports `Full`, `Balanced`, `Minimal`, `prefers-reduced-motion`, and window visibility pause/resume without resetting orbital phases or creating duplicate RAF loops.
- **AC-SOL-08**: All 7 initial tools (`system_info`, `resource_monitor`, `process_inspector`, `directory_explorer`, `file_search`, `file_metadata`, `file_reader`) execute via `/api/v1/tool-library/tools/:id/test` with schema-generated forms (no raw JSON editor) and return real results or clear errors.
- **AC-SOL-09**: Filesystem security rejects path traversal, symlink escapes, sensitive files/directories, ungranted arbitrary renderer paths, oversized files, and unsupported extensions.
- **AC-SOL-10**: Legacy `ToolExecutor` and F08 tests remain functional and uncompromised; `typecheck`, `lint`, `test`, and `build` pass.
