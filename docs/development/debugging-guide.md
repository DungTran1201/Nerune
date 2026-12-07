---
id: DEV-DEBUG-GUIDE
title: Debugging Guide Across Electron, Control Plane, SQLite & Python Sidecar
domain: engineering
owner: senior-engineer
status: active
last_verified: 2026-12-07
---

# Debugging Guide

## Purpose
Maps common failure symptoms directly to the responsible process, file boundary, and verification test suite.

| Symptom | First Place to Inspect | Key Checks & Commands |
|---|---|---|
| **Governance check fails** | `scripts/governance/validate_repo.py`, `PACK-MANIFEST.json` | Run `pnpm validate:governance`; check relative links, unique `id:` YAML frontmatter, and manifest counts. |
| **Vitest fails on `node:sqlite` or `localStorage`** | `vitest.config.ts`, `apps/desktop/tests/setup-jsdom.ts` | Ensure Node/SQLite-only tests are NOT in `JSDOM_TESTS`, and DOM/Vue tests ARE listed in `JSDOM_TESTS`. |
| **Native Node ESM import error (`OPS-001`)** | `apps/desktop/electron/server/**/*.ts` | Ensure all relative TS imports end with `.js` (`NodeNext`), run `pnpm --filter @vrm/desktop build:main`, then `vitest run apps/desktop/tests/workspace-contracts.spec.ts`. |
| **Embedded server port conflict / wrong DB** | `apps/desktop/electron/main/embedded-server.ts`, `health-check.ts` | Verify `instanceId` handshake on `GET /api/v1/health` and `resolveDesktopDatabasePath` (`userData/vrm.db`). |
| **Python Sidecar fails or falls back to TS** | `apps/desktop/electron/server/runtime/python-interpreter.ts`, `services/ai-runtime/src/ycw_runtime/main.py` | Check `DiagnosticsView` or `GET /api/v1/runtime/health`; run `.venv/Scripts/python -m pytest services/ai-runtime/tests -v`. |
| **Python Code Runner returns `403 os_sandbox_unavailable`** | `apps/desktop/electron/server/services/python-sandbox-driver.ts`, `code-sandbox.service.ts` | Expected fail-closed behavior on Windows/hosts without OS isolation unless user explicitly confirms unsandboxed execution (`allowUnsandboxedExecution: true`). |
| **Memory claim missing from chat context** | `autonomous-retrieval.service.ts`, `memory-policy.service.ts`, `tombstone.repo.ts` | Check `visibility_scope` (`user_private`), `privacy_classification` (`restricted`), `valid_until`, 5-setting policy toggles, or `memory_tombstones`. |
| **Avatar Stage window / VRM blink issues** | `apps/desktop/electron/main/window-factories.ts`, `src/avatar-stage/stage-main.ts`, `blink-controller.ts` | Check `STAGE_GET_BLINK_DIAGNOSTIC` IPC output and run `vitest run apps/desktop/tests/stage-lifecycle.spec.ts apps/desktop/tests/vrm-blink.spec.ts`. |
