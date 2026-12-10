---
id: FEAT-013-MANUAL-CHECKLIST
title: "F13 Solaris — Manual Acceptance Checklist"
domain: features
owner: qa-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Manual Desktop Verification Checklist

For behaviors requiring a live Electron Chromium WebGL compositor and native OS dialogs:

- [ ] Launch `pnpm dev` and open Workspace -> **Tools**. Verify full-bleed dark-navy 3D Solar System renders smoothly with central Sun, `System` planet, `Filesystem` planet, inclined orbital paths, and zero satellites visible initially.
- [ ] Hover each planet and verify `PlanetInformation` appears cleanly without clipping; verify cursor changes to pointer.
- [ ] Click `System` planet: verify smooth ~1s Follow Camera transition, planet continues orbiting on its solar path, and only the 3 System satellites (`system_info`, `resource_monitor`, `process_inspector`) reveal and orbit around the planet independently of its axial spin.
- [ ] Click `Filesystem` planet directly: verify camera transitions smoothly from `System` to `Filesystem` without returning to Sun; previous satellites hide and 4 Filesystem satellites reveal.
- [ ] Drag canvas to orbit manually and scroll to zoom: verify camera keeps tracking the moving planet without snapping angle back; click **Reset Camera** and verify framing restores.
- [ ] Select a satellite: verify `ToolWorkbenchOverlay` docks on the right while planet shifts left in view; verify `Overview`, `Configuration`, and `Test Playground` tabs in both Light and Dark Workspace themes.
- [ ] In `Filesystem` tool Configuration/Playground, click native **Authorize Folder**, pick a local folder, and run `directory_explorer`, `file_search`, `file_metadata`, and `file_reader` on a `.txt`/`.md` file.
- [ ] Resize Workspace window down to narrow width (`~800x560`) and verify zero horizontal overflow and usable responsive overlay.
- [ ] Minimize/hide Workspace window and verify Avatar Stage remains unaffected and GPU/CPU usage drops when hidden.
- [ ] Toggle OS/browser `prefers-reduced-motion` and verify motion intensity adapts cleanly.
