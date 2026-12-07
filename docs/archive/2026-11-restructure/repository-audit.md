---
id: DISC-REPO-AUDIT
title: Comprehensive Repository Audit (P01)
domain: discovery
status: verified
owner: system-architect
version: 1.0
last_verified: 2026-11-29
---

# Repository Audit — YourCustomWaifu

- **Audit Date**: 2026-11-29
- **Branch**: `main`
- **Repository**: Desktop-first Personal AI Companion (`Electron` + `Vue 3` + `Three.js VRM` + `TypeScript Control Plane` + `Python asyncio AI Sidecar`)
- **Toolchains Observed**: Node.js `v24.18.0`, pnpm `12.14.0`, Electron `^45.0.0`, TypeScript `^5.7.3`, Vitest `^4.1.12`, Python `3.12.9` (`py -3.12`) & system `3.8.10`.

## 1. Status Classification Taxonomy
- **ACTIVE**: Actively compiled, imported, executed, or referenced in current runtime/CI flows.
- **IMPLEMENTED**: Implemented and tested in repo, invoked conditionally or standalone.
- **PROPOSED**: Documented target design or scaffolded seam without active runtime code.
- **DEPRECATED**: Retained temporarily for transition; superseded by newer patterns.
- **HISTORICAL**: Point-in-time audit/reset record preserved under `archive/` for traceability.
- **DUPLICATED**: Redundant copy of another canonical file or definition.
- **ORPHANED**: Unreferenced artifact or dead link target.

## 2. Full Repository Inventory

| Area / Path | Status | Verification Evidence | Findings & Recommended Action |
|---|---|---|---|
| `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.ts` | `ACTIVE` | Executed via `pnpm lint`, `typecheck`, `test`, `build` | Clean workspace config; add governance validation scripts in `P05` and fix `vitest` root/test paths if tests reorganize in `P04`. |
| `README.md`, `CHANGELOG.md` | `ACTIVE` (drift) | `README.md:190` (`../../LICENSE`), `README.md:166` claims 37 tests | Update in `P02` to reflect Python AI sidecar, actual test counts, relative links, and current architecture. |
| `AGENTS.md` | `ACTIVE` | Root agent contract loaded by tooling | Preserve intact; complement with `.agents/` workflows and RACI governance (`P03`). |
| `apps/desktop/electron/main/*` | `ACTIVE` | `index.ts`, `bounds.ts`, `guest-preview.ts`, `menubar-notch.ts`, `platform-glass.ts`, `sample-vrm.ts`, `security.ts` | Verified with `test:smoke` & `test:guest`; `main/index.ts` is ~2,625 lines — evaluate modular window/IPC extraction in `P04` without breaking lifecycle invariants. |
| `apps/desktop/electron/preload/*` & `ipc/channels.ts` | `ACTIVE` | Strict `contextIsolation`, typed `desktopAPI` | Clean security boundary. |
| `apps/desktop/electron/server/` | `ACTIVE` | Decomposed in recent refactor into `routes/`, `services/`, `runtime/`, `http/`, plus `auth-service.ts`, `companion-repository.ts`, `crypto.ts`, `database.ts`, `provider-adapters.ts`, `tool-executor.ts`, `server.ts` | Passing 31 suites (261 tests). `apps/desktop/server/*` acts as a facade re-export barrel; verify package `@vrm/backend` alias in `P04`. |
| `apps/desktop/server/*` | `ACTIVE` (facade) | 6 thin re-export shims pointing to `../electron/server/*` | Keep thin shim facade or consolidate alias cleanly with `vitest.config.ts` (`@vrm/backend`) so zero duplicate logic exists. |
| `apps/desktop/src/` (`workspace/`, `avatar-stage/`, `components/`, `stores/`, `vrm/`) | `ACTIVE` | Built cleanly by `vite build`, verified by `vue-tsc` & component tests | Clean Vue 3 + Three.js separation. `store.ts` (`~2,100` lines) handles auth, stage, companion CRUD, and SSE chat — split into domain composables/stores or clear submodules carefully in `P04` if risk-free. |
| `apps/desktop/tests/` (31 `.spec.ts` files) | `ACTIVE` | All 31 files / 261 tests pass (`vitest run`) | Organize/document test taxonomy (unit, integration, E2E, security, visual, ai-eval) without breaking Vitest discovery (`P04`). |
| `apps/desktop/scripts/` (7 `.cjs` scripts) | `ACTIVE` | `electron-smoke.cjs` & `guest-smoke.cjs` pass | Keep & document in `docs/quality/` and `docs/operations/`. |
| `packages/platform-contracts/`, `packages/shared/` | `ACTIVE` | Built via `tsc` before main/renderer | Pure shared TypeScript contracts & defaults; maintain strict 1:1 alignment with `schemas/ai-runtime/*.schema.json`. |
| `services/ai-runtime/` | `ACTIVE` | 9 `pytest` tests + 5 Node<->Python E2E Vitest tests pass; benchmarked (`669ms` cold start, `1.85ms` seq) | Active Python 3.12 `asyncio` NDJSON sidecar with `compute/backend.py` ready for future Rust `ycw_native` wheel. |
| `crates/waifu-core/` | `PROPOSED` | Referenced only in target architecture | Do NOT create empty crate files until Rust implementation is requested. |
| `schemas/` & `schemas/ai-runtime/` | `ACTIVE` | JSON Schemas (`desktop-ipc`, `system-diagnostics`, `app-settings`, `ai-runtime/*`) | Reorganize cleanly (`common/`, `desktop/`, `ai-runtime/`, `openapi/`), removing old `vrmmotiongeneration.local` `$id` URLs and linking `openapi.yaml` (`P04`). |
| `docs/` (Legacy folders `00-discovery/`..`07-governance/`, `audit/`, `desktop/`, `modules/`, `reset/`, `implementation/`) | `MIXED` (`ACTIVE` + `HISTORICAL` + `DUPLICATED`) | Contains both current module specs (`F01`–`F12`) and outdated Web+Desktop docs (`frontend/apps/web`, `../..`) | Consolidate into clean lifecycle taxonomy (`product/`, `discovery/`, `requirements/`, `ux/`, `architecture/`, `features/`, `ai/`, `data/`, `security/`, `quality/`, `operations/`, `release/`, `archive/`) in `P02`. |
| `diagrams/*.mmd` (20 `.mmd` files) | `DEPRECATED` | Raw `.mmd` files cannot preview uniformly across IDE Markdown tabs | Convert ALL 20 diagrams into canonical `.md` files with YAML metadata & fenced ` ```mermaid ` blocks + `diagrams/catalog.yaml`; delete active `.mmd` files (`P02`). |
| `.agents/` | `ACTIVE` (needs governance cleanup) | `validate_agent_pack.py` passes (19 skills, 11 rules, 20 agent files), `PACK-MANIFEST.json` out of date (15/10), duplicate `product-analyst copy.md`, flat rules, no `workflows/` or RACI | Standardize roles, remove duplicate, organize `rules/`/`skills/`/`workflows/`, add RACI & DoR/DoD, update pack validator (`P03`). |
| `.github/workflows/ci.yml` | `ACTIVE` (incomplete) | Runs `lint`, `typecheck`, `test`, `build:desktop` | Expand in `P05` with doc-link, Mermaid Markdown, schema, agent-pack, and optional Python sidecar jobs. |
