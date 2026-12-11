---
id: FEAT-013-AUDIT
title: "F13 Solaris — Codebase & Architecture Audit"
domain: features
owner: system-architect
status: verified
last_updated: 2026-12-10
---

# Solaris — Repository & Codebase Audit (`FEAT-013-AUDIT`)

- **Branch**: `feat/solaris-tool-library`
- **Base `origin/main` Commit SHA**: `2d1edcd780c5789b72562e2830df204909349e0d`
- **Audit Date**: `2026-12-10`

---

## 1. Current Repository Architecture

YourCustomWaifu is an Electron 45+ desktop-first personal AI companion structured as a pnpm monorepo:

- **`apps/desktop/electron/main/`**: Electron main process managing two independent native windows (`Workspace` split into `Panel` + `Menubar/Notch`, and `Avatar Stage`), OS tray, global shortcuts, `safeStorage` credential protection, bounds validation, and `IngestGrantRegistry`.
- **`apps/desktop/electron/preload/`**: Sandboxed `contextBridge` exposing typed `window.desktopAPI` (`auth`, `stage`, `workspace`, `memory`, `vision`).
- **`apps/desktop/electron/server/`**: Embedded Node.js HTTP Control Plane (`node:http`, `node:sqlite` WAL mode, Migrations `001`–`012`, Auth/CSRF/RateLimit, `CompanionRepository`, `ToolExecutor`, `AIRuntimeGateway`, domain routers under `routes/*.routes.ts`).
- **`services/ai-runtime/`**: Independent Python `asyncio` AI sidecar over `stdin`/`stdout` NDJSON `v1.0` (`AgentRunner`, `ToolBridge`, `MemoryRetriever`, `yolo_engine`).
- **`apps/desktop/src/`**: Vue 3 (`<script setup lang="ts">`) renderer for `workspace/` and Three.js + `@pixiv/three-vrm` renderer for `avatar-stage/`.
- **`packages/platform-contracts/` & `packages/shared/`**: Shared pure TypeScript contracts (`NodeNext` ESM with explicit `.js` relative imports) and constants.

## 2. Current Tools Page & User Journey

- Entry point: `NavigationBar.vue` (`#nav-tab-tools`) activates `store.state.currentTab === "tools"`, which mounts `ToolsView.vue` inside `ShellLayout.vue`.
- `ToolsView.vue` currently renders a conventional vertical grid of cards (`tool-card`) backed by `store.state.tools` (`/api/v1/tools`).
- Each card exposes an enable/disable switch (`store.toggleTool`), permission/confirmation badges, and an expandable `Interactive Tool Sandbox` (`#tool-test-panel-<id>`) that invokes `store.executeTool` (`POST /api/v1/tools/:id/execute`).
- `apps/desktop/tests/companion-ui.spec.ts` asserts clicking `#nav-tab-tools` renders `ToolsView`; `apps/desktop/tests/tools-ui.spec.ts` mounts `ToolsView` directly to test legacy F08 toggle + sandbox execution.

## 3. Existing Agent Tool Execution Architecture (`F08`)

- `apps/desktop/electron/server/tool-executor.ts` defines `BUILTIN_TOOL_DEFINITIONS` (`avatar_expression`, `memory_recall`, `system_diagnostics`) and `ToolExecutor` (7-step validation: SQLite lookup -> `enabled` -> `requiresConfirmation` -> handler lookup -> `validateParameters` -> 5000ms `Promise.race` timeout -> 64KB cap).
- `apps/desktop/electron/server/routes/tools.routes.ts` serves `/api/v1/tools` and `/api/v1/tools/:id/execute`.
- `CompanionRepository` persists `tools` and `agent_tools` tables and seeds 3 default tools per new user.
- `ContextComposerService` injects agent-associated enabled tools into LLM prompts; `PythonSidecarGateway` + `tool_bridge.py` mediate `tool_call_request` / `tool_call_result`.
- **Decision**: Preserve the entire F08 `ToolExecutor`, `tools` / `agent_tools` tables, `/api/v1/tools*` routes, and Python bridge unchanged.

## 4. Existing Three.js Rendering Patterns

- `apps/desktop/src/workspace/components/NeuralGraphCanvas.vue` demonstrates the repository's established Three.js-in-Vue pattern:
  - Uses existing `three` (`^0.186.1`) and `@types/three` (`^0.186.0`) — no duplicate dependency needed.
  - Keeps `renderer`, `scene`, `camera`, `controls`, and `rafId` in plain non-reactive variables outside Vue `reactive()` / Pinia proxies.
  - Checks `canvas.getContext("webgl2") || canvas.getContext("webgl")` and provides a clean fallback when WebGL is absent (e.g., JSDOM unit tests).
  - Uses `ResizeObserver` for responsive sizing and explicit recursive disposal (`geometry.dispose()`, `material.dispose()`, `renderer.dispose()`).
- `ShellLayout.vue` applies `.memory-view-active` (`overflow: hidden; padding-top: 0`) for full-bleed 3D Workspace views. Solaris should receive an analogous `.tools-view-active` / `.solaris-view-active` layout mode.

## 5. Existing Filesystem & System Monitoring Capabilities

- **Host hardware & telemetry**:
  - `apps/desktop/electron/server/services/hardware-evaluator.service.ts` provides `collectHostHardwareProbe()`, `readDiskStats()`, `readLinuxAvailableRamGb()`, and `runCommandWithTimeout()` (with `nvidia-smi` and Windows `Win32_VideoController` probes, guarded by `VITEST === "true"`).
  - `apps/desktop/electron/server/services/local-resource-monitor.service.ts` mixes host RAM/disk/GPU telemetry with **model-specific** fields (`modelsDir`, `readyModelsCount`, `loadedLocalModels`). It must **not** be exposed directly as general computer telemetry; instead, Solaris `resource_monitor` will reuse pure host RAM/disk/GPU probe helpers plus real `os.cpus()` delta sampling for host CPU utilization.
- **Filesystem grants**:
  - `apps/desktop/electron/main/ingest-grant-registry.ts` implements `IngestGrantRegistry` for multimodal memory ingestion: it hashes every file upfront (`sha256File`), enforces a 15-minute TTL, caps batches at 200 files / 50MB, and restricts files to `IngestionMediaKind`.
  - **Audit finding**: `IngestGrantRegistry` is tailored to batch knowledge ingestion and should **not** be repurposed directly as a universal Solaris filesystem authorization layer. Instead, Solaris will introduce a dedicated `DirectoryGrantService` + `FileAccessPolicy` using the same Main-process `dialog.showOpenDialog` -> realpath containment -> symlink escape rejection -> sensitive path/file denylist pattern.

## 6. Existing Electron Security Boundaries

- `apps/desktop/electron/main/security.ts` enforces strict CSP (`default-src 'self'; script-src 'self'`), `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `will-navigate` / `setWindowOpenHandler` guards, and `validateIpcSender(event.sender, allowedWindows())`.
- `apps/desktop/electron/preload/index.ts` exposes narrow `contextBridge` APIs on `window.desktopAPI`.
- All HTTP Control Plane routes require authenticated `sessionUser`, rate limiting, and `X-CSRF-Token` validation on mutations.

## 7. Reusable Modules & Dependencies

- `three` (`^0.186.1`) & `@types/three` (`^0.186.0`) — already installed in `apps/desktop`.
- `AppIcon.vue`, `tokens.css` (Light & Dark frosted glass variables), `ShellLayout.vue`, `NavigationBar.vue`.
- `hardware-evaluator.service.ts` helpers (`readDiskStats`, `readLinuxAvailableRamGb`, `runCommandWithTimeout`).
- `isPathContained`, `isBlockedDirectoryName`, `isBlockedSensitiveFileName` security patterns.
- `node:sqlite` (`DatabaseSync` WAL mode) migration ledger in `database.ts` (currently at Migration `012`).

## 8. Architectural Conflicts & Technical Debt

1. **`ToolsView.vue` coupling in existing tests**: `tests/tools-ui.spec.ts` tests legacy F08 toggles/execution directly against `ToolsView.vue`, and `tests/companion-ui.spec.ts` expects `"Agent Tools & Capabilities"` on `#nav-tab-tools`. Moving legacy F08 UI to `AgentToolsLegacyView.vue`, updating `tools-ui.spec.ts` to cover that preserved F08 view, and updating `companion-ui.spec.ts` for Solaris avoids breaking F08 test coverage while honoring the no-toggle Solaris scope.
2. **Pre-existing dirty tree & missing Python Pillow**: Unrelated working-tree edits exist in model-manager/local-provider files and untracked `docs/features/F08-tools-permissions/README.md` (which lacks frontmatter). All unrelated files will be left untouched.
3. **No PDF/DOCX extraction library**: `package.json` has no PDF or DOCX parser. `file_reader` must support only verified UTF-8 text/structured extensions (`.txt`, `.md`, `.json`, `.csv`, `.tsv`, `.yaml`, `.yml`, `.log`, `.xml`, `.toml`, `.ini`, `.ts`, `.js`, `.py`, etc.).

## 9. Risks Introduced by Solaris

- **WebGL & GPU lifecycle risk**: Multiple RAF loops or leaked Three.js geometries/materials/textures on tab switching or window hide. Mitigated by single-owner `SolarisEngine`, `dispose()`, `visibilitychange` suspension, and automated lifecycle tests.
- **Filesystem path traversal / symlink escape**: Renderer-supplied paths bypassing native picker grants. Mitigated by `DirectoryGrantService` requiring Main-process native dialog grants, `fs.realpathSync` containment, and sensitive denylists.
- **UI regression in Narrow / Light theme**: Dark-space canvas clashing with Light-theme `ToolWorkbenchOverlay`. Mitigated by keeping the 3D space dark-navy while styling HUD/Workbench with repository theme tokens (`--glass-surface-strong`, `--text-primary`, `--btn-surface-*`).

## 10. Recommended Implementation Boundaries & Component Mapping

| Existing Component | Current Responsibility | Solaris Decision |
|---|---|---|
| `ToolsView.vue` | Legacy Agent Tool UI | Repurpose to host Solaris 3D Tool Library; archive legacy F08 UI into `AgentToolsLegacyView.vue` to keep F08 UI tests intact |
| `ToolExecutor` | Agent Tool Execution (`F08`) | Preserve unchanged for Chat/Agent loop |
| `tools.routes.ts` | Legacy `/api/v1/tools*` REST | Preserve unchanged; isolate Solaris under `/api/v1/tool-library/*` |
| `CompanionRepository` | Companion domain persistence | Do not merge Solaris catalog; add dedicated `ToolLibraryRepository` + Migration `013` |
| `NeuralGraphCanvas.vue` | 3D Memory Graph | Reference non-reactive Three.js + WebGL fallback + disposal pattern only |
| `LocalResourceMonitorService` | Model resource telemetry | Do not expose model telemetry; reuse host RAM/disk/GPU probe helpers in `resource_monitor` |
| `IngestGrantRegistry` | Multimodal ingestion grants | Audit only; implement dedicated `SolarisDirectoryGrantRegistry` + `FileAccessPolicy` |
| `ShellLayout.vue` | Workspace navigation & rendering | Integrate full-bleed `.tools-view-active` surface inside existing Workspace Panel |
