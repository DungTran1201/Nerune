---
id: DEV-ADD-FEATURE
title: Feature Extension Guide (Contract -> Control Plane -> UI -> Tests)
domain: engineering
owner: system-architect
status: active
last_verified: 2026-12-07
---

# How to Add or Modify a Feature

## Purpose
Provides a repeatable vertical-slice workflow for extending **YourCustomWaifu** cleanly across process boundaries without introducing god-files or breaking contracts.

## Vertical-Slice Checklist

1. **Check Scope & ADRs:** Confirm the feature aligns with [`AGENTS.md`](../../AGENTS.md) and `.agents/rules/global/00-product-scope.md`. Record significant architectural trade-offs in a new ADR under `docs/architecture/decisions/`.
2. **Update Contracts First:**
   - Desktop IPC / Shared DTOs: `packages/platform-contracts/src/`
   - Sidecar NDJSON payloads: `schemas/ai-runtime/` and `services/ai-runtime/src/ycw_runtime/protocol/models.py`
   - REST routes: `schemas/openapi/`
3. **Add Additive SQLite Migration (if persisting new data):**
   - Never mutate prior migration blocks (`001`–`009`) in `apps/desktop/electron/server/database.ts`.
   - Wrap multi-step writes in `withImmediateTx(db, ...)` (`apps/desktop/electron/server/db-tx.ts`) and map rows via `SqliteRow`.
4. **Implement Control Plane / Sidecar Logic:**
   - Keep `apps/desktop/electron/main/` strictly for OS windows, tray, shortcuts, and IPC registration (`ipc/register-*-ipc.ts`).
   - Place domain logic in focused services (`electron/server/services/` or `memory/engine/`) and SQL in `repositories/` (`<= 400` lines target per module).
5. **Implement Renderer UI:**
   - Add domain actions under `apps/desktop/src/stores/*-actions.ts` and expose through `useAppStore()` if shared.
   - Keep `.vue` components modular (`<= 500` lines target) and free of direct Node/SQL assumptions.
6. **Add Tests in the Right Vitest Project:**
   - Pure Node / SQLite / HTTP / Sidecar tests -> `apps/desktop/tests/*.spec.ts` (runs in `node` project).
   - Vue component / DOM tests -> add path to `JSDOM_TESTS` in `vitest.config.ts` (`jsdom` project).
   - Python sidecar tests -> `services/ai-runtime/tests/test_*.py`.
7. **Verify All Gates & Update Docs:**
   - Run `pnpm validate:governance`, `pnpm lint`, `pnpm typecheck`, `pnpm quality:check`, `pnpm test`, `pytest`, and `pnpm build`.
   - Update affected mechanism docs under `docs/` and `diagrams/` without duplicating source code.
