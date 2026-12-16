---
id: DISC-TECH-DEBT
title: Technical Debt & Risk Register
domain: discovery
status: verified
owner: system-architect
version: 2.0
last_verified: 2026-12-16
---

# Technical Debt Register

| ID | Priority | Status | Category | Evidence / Location | Impact | Remediation Status / Next Step |
|---|---|---|---|---|---|---|
| `TD-001` | **P0** | **Resolved** | Security / Docs | Hardcoded `file:///` links across docs (including ACCE P00–P07) | Broke portability & CI governance | Resolved & enforced by `scripts/governance/validate_repo.py` in CI. |
| `TD-002` | **P1** | **Resolved** | Diagrams | 20 standalone `.mmd` files under `diagrams/` | IDE preview & catalog drift | Converted to Markdown with YAML frontmatter + `diagrams/catalog.yaml`. |
| `TD-003` | **P1** | **Resolved** | Docs Fragmentation | Legacy doc folders & stale `@vrm/web` links | Confused As-Is vs Target architecture | Consolidated under `docs/`, synchronized Migrations `001`–`018` & ADRs `0001`–`0022`. |
| `TD-004` | **P1** | **Resolved** | Agent Governance | Duplicate roles & stale `PACK-MANIFEST.json` | Ambiguous ownership | Standardized 16 roles, 7 rule domains, 19 skills, validated by `validate_agent_pack.py`. |
| `TD-005` | **P2** | **In Progress** | Code Size (`main/index.ts`) | `apps/desktop/electron/main/index.ts` (~2,680 lines) | High cognitive load for Electron main changes | Extracted `gaze-tracker.ts`, `embedded-server.ts`, `health-check.ts`; remaining window factories & IPC handlers can be split behind `main/ipc/*`. |
| `TD-006` | **P2** | **Open** | Store & View Cohesion | `apps/desktop/src/stores/store.ts` (~5,016 lines), `ChatView.vue` (~2,967 lines), `MemoryView.vue` (~2,437 lines), `ConnectionsView.vue` (~2,345 lines) | Growing UI/store maintenance surface | Incrementally split domain action factories & view subcomponents behind unchanged `useAppStore()` facade. |
| `TD-007` | **P2** | **Resolved** | Schemas Organization | Categorized `schemas/{common,desktop,backend,ai-runtime,openapi}/` | Contract clarity | Organized & validated automatically in CI governance (`auth-api.yaml` + `memory-observatory-api.yaml`). |
| `TD-008` | **P2** | **Resolved** | CI / Automation | `.github/workflows/ci.yml` pnpm v9 drift, missing pre-test package build, global `jsdom` Vitest | CI failures & slow 165s test runs | Upgraded CI to `pnpm@12` + `--frozen-lockfile` + `.node-version` + `build:main` before test + Vitest 4 `node`/`jsdom` projects (`ADR-0022`). |
| `TD-009` | **P2** | **In Progress** | Repository Size (`companion-repository.ts`) | `apps/desktop/electron/server/companion-repository.ts` (~3,270 lines) | Large multi-domain SQLite facade | Extracted `db-tx.ts`, `migrations/migrations-008-018.ts`, `repositories/companion-seeder.ts`; remaining CRUD domains can be extracted under `repositories/`. |
| `TD-010` | **P3** | **Open** | Windows Code Signing & VC++ Redist | `apps/desktop/package.json` (`build.win`), `scripts/build-standalone-python.ps1` | Unsigned installers trigger SmartScreen; fresh Windows hosts may need VC++ Redist for `llama.dll` | Configure Authenticode signing cert in release CI and document VC++ Redistributable prerequisite for optional local GGUF. |
