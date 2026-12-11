---
id: FEAT-013-JOURNEYS
title: "F13 Solaris — User Journeys"
domain: features
owner: business-analyst
status: approved
last_updated: 2026-12-10
---

# Solaris — User Journeys

## Journey 1: Exploring the Solar Overview
1. User clicks **Tools** (`#nav-tab-tools`) in Workspace Navigation.
2. Workspace displays full-bleed Solaris 3D scene in **Solar Overview** state: central Sun, orbiting **System** and **Filesystem** planets, thin orbital paths, starfield, and minimal HUD (`SOLARIS` breadcrumb, Search trigger, Motion & Camera controls).
3. No tool satellites are visible in Overview.
4. Hovering or focusing a planet reveals `PlanetInformation` showing category name, summary, registered tool count, and availability summary.

## Journey 2: Focusing a Category Planet
1. User clicks the **System** or **Filesystem** planet (or selects it via keyboard/accessible orbit bar).
2. Follow Camera transitions smoothly (`~1050ms`) to track the moving planet's orbital position while keeping the planet on its solar orbit.
3. Only that planet's tool satellites reveal and begin orbiting around the planet.
4. Clicking the other planet transitions the Follow Camera directly to the new planet without returning to the Sun first; clicking the Sun or Overview breadcrumb returns to Solar Overview and hides all satellites.

## Journey 3: Inspecting & Configuring a Tool
1. User clicks a satellite (e.g., `file_reader` or `resource_monitor`).
2. Right-docked `ToolWorkbenchOverlay` slides open on the right (`36–42%` width, max `520px`) while the camera frames the planet toward the left visible viewport without destroying or resetting the 3D simulation.
3. User reviews **Overview** (purpose, capabilities, input/output contracts, permissions, constraints, version).
4. User switches to **Configuration**, grants a local directory via the native Electron folder picker (for Filesystem tools) or adjusts limits/timeouts/extensions, and clicks **Save Configuration**.

## Journey 4: Testing a Tool in Test Playground
1. User opens the **Test Playground** tab inside `ToolWorkbenchOverlay`.
2. Dynamic form renders typed controls from `inputSchema` + `uiHints` (no raw JSON editor).
3. User picks a Test Preset (e.g., "System Summary", "Inspect Granted Folder") or edits fields, then clicks **Run Test**.
4. Tool executes natively via `/api/v1/tool-library/tools/:id/test`; structured output, duration, and sanitized recent test history appear.

## Journey 5: Global Capability Search (`Ctrl+K`)
1. User presses `Ctrl+K` (or clicks Search in HUD) and types `"read"` or `"resource"`.
2. Compact search popover displays matching tools with category tags.
3. Selecting `file_reader` transitions the camera to **Filesystem**, reveals its satellites, highlights `file_reader`, and opens its Workbench.
