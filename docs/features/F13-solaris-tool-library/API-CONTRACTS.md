---
id: FEAT-013-API
title: "F13 Solaris — API & IPC Contracts"
domain: features
owner: application-developer
status: approved
last_updated: 2026-12-10
---

# Solaris — API & IPC Contracts

## 1. HTTP Control Plane (`/api/v1/tool-library/*`)

All routes require an authenticated `sessionUser`; `PUT`, `POST`, and `DELETE` routes additionally enforce `X-CSRF-Token` validation. Legacy `/api/v1/tools*` routes are never called by Solaris.

- `GET /api/v1/tool-library/catalog`: Returns `{ categories, tools, configurations, grants }` where only categories with registered tools are returned.
- `GET /api/v1/tool-library/tools/:id`: Returns `{ tool, configuration, recentRuns }` (`404` if unknown).
- `PUT /api/v1/tool-library/configurations/:id`: Validates configuration values against `tool.configSchema` (clamping ceilings and rejecting unknown/invalid values) and persists in `solaris_tool_configs`.
- `DELETE /api/v1/tool-library/configurations/:id`: Resets configuration to system defaults.
- `POST /api/v1/tool-library/tools/:id/test`: Validates `args` against `tool.inputSchema`, merges user configuration constraints, authorizes filesystem grants via `DirectoryGrantService`, executes handler with timeout & output cap, records sanitized summary in `solaris_tool_test_runs`, and returns `SolarisToolTestResult`.
- `GET /api/v1/tool-library/tools/:id/history`: Returns `{ runs }` (latest sanitized runs for `userId` & `toolId`).
- `GET /api/v1/tool-library/grants`: Lists active authorized `SolarisDirectoryGrantDTO[]`.
- `DELETE /api/v1/tool-library/grants/:grantId`: Revokes an active directory/file grant.

## 2. Electron Typed IPC (`window.desktopAPI.toolLibrary`)

- `IPC_CHANNELS.TOOL_LIBRARY_PICK_DIRECTORY` (`"tool-library:pick-directory"`): Opens native `dialog.showOpenDialog({ properties: ["openDirectory"] })`, validates selected root via `FileAccessPolicy`, registers grant in `SolarisDirectoryGrantRegistry`, and returns `SolarisGrantSelectionResult`.
- `IPC_CHANNELS.TOOL_LIBRARY_PICK_FILE` (`"tool-library:pick-file"`): Opens native `dialog.showOpenDialog({ properties: ["openFile"] })` filtered by safe text extensions, validates via `FileAccessPolicy`, registers grant, and returns `SolarisGrantSelectionResult`.
