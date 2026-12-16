---
id: OPS-LEGACY-DEV
title: "Development and Operations Runbook"
domain: operations
owner: devops-sre
status: verified
last_updated: 2026-12-16
---

# Development and Operations Runbook

**Scope**: Local Development, Testing, Building, and Windows Packaging  
**Platform**: Electron Desktop (Windows x64 primary; macOS & Linux dev supported)

---

## 1. Prerequisites

- **Node.js**: `>= 22.13.0` (unflagged built-in `node:sqlite`; pinned in `.node-version` at `22.14.0`, verified on Node 24 LTS)
- **Package Manager**: `pnpm` `12.x` (`packageManager: pnpm@12.14.0`)
- **Python**: `>= 3.11` (3.12 recommended) + `uv` for building the standalone Windows sidecar bundle
- **Git**: 2.30+

---

## 2. Common Workspace Commands

All commands are executed from the repository root:

```powershell
# 1. Install all dependencies across workspace (locked)
pnpm install --frozen-lockfile

# 2. Run Electron Desktop app in local development mode
pnpm dev

# 3. Run Guest Preview mode (Avatar Stage + Settings/Diagnostics without login)
pnpm dev:guest

# 4. Run formatting & TypeScript typecheck across workspace
pnpm lint
pnpm typecheck

# 5. Run repository & agent pack governance validation
pnpm validate:governance

# 6. Build workspace packages & run all 72 Vitest suites (node + jsdom projects)
pnpm test

# 7. Run Python AI Sidecar pytest suite (46 tests)
py -3.12 -m pytest services/ai-runtime/tests -v

# 8. Build Electron Desktop application for production
pnpm build
```

---

## 3. Desktop Packaging (Windows)

Packaging configuration lives in `apps/desktop/package.json` (`build`), `apps/desktop/scripts/stage-package.mjs`, and `scripts/build-standalone-python.ps1`.
Production packaging uses `electron-builder` targeting 64-bit Windows NSIS and Portable builds, bundling an isolated standalone Python 3.12 runtime (`resources/ai-runtime/`) with verified capability manifest (`runtime-capabilities.json`):

```powershell
# Refresh standalone Python 3.12 bundle (optional; stage-package.mjs always refreshes ycw_runtime source)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-standalone-python.ps1

# Verify unpacked Windows staging & app.asar packaging
pnpm package:dir

# Build full Windows NSIS installer + Portable executable
pnpm package
```
