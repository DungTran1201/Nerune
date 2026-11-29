---
id: DISC-TECH-DEBT
title: Technical Debt & Risk Register (P01)
domain: discovery
status: verified
owner: system-architect
version: 1.0
last_verified: 2026-11-29
---

# Technical Debt Register

| ID | Priority | Category | Evidence / Location | Impact | Target Phase | Remediation Plan |
|---|---|---|---|---|---|---|
| `TD-001` | **P0** | Security / Docs | Hardcoded `../..` paths in `README.md:190`, `docs/README.md`, `docs/architecture/decisions/README.md`, `docs/security/identity-and-account-management/README.md` | Breaks portability on any developer/CI checkout & fails governance checks | `P02` | Replace 100% of `` links with repo-relative Markdown links & enforce in CI (`P05`). |
| `TD-002` | **P1** | Diagrams | 20 `.mmd` files under `diagrams/` instead of Markdown diagram specs | IDE Markdown preview compatibility & metadata/catalog drift | `P02` | Convert every `.mmd` to standardized `.md` with YAML frontmatter + fenced `mermaid` blocks + `diagrams/catalog.yaml`, then remove `.mmd` sources. |
| `TD-003` | **P1** | Docs Fragmentation | 3 separate ADR/planning spots (`docs/03-architecture/ADRs/`, `docs/architecture/decisions/`, `docs/01-planning/`), 3 overlapping audit docs, stale `@vrm/web` references | Confuses AI agents about As-Is vs Target architecture | `P02` | Consolidate into domain docs + `docs/archive/`, update ADRs `0001`/`0002` status, align IDs (`F-*`, `FR-*`, `D-*`). |
| `TD-004` | **P1** | Agent Governance | Duplicate `.agents/agents/product-analyst copy.md`, stale `PACK-MANIFEST.json` (15/10 vs actual 19/20), flat `.agents/rules/`, missing `workflows/` and RACI | Ambiguous ownership, duplicate instructions, weak handoff gates | `P03` | Remove duplicate, standardize 8 core + specialist roles, organize `rules/`, `skills/`, `workflows/`, RACI, DoR/DoD, update `validate_agent_pack.py`. |
| `TD-005` | **P2** | Code Size (`main/index.ts`) | `apps/desktop/electron/main/index.ts` is ~2,625 lines combining tray, shortcuts, workspace/menubar/stage lifecycle, bounds, IPC handlers, and server bootstrap | High cognitive load when adding desktop capabilities | `P04` | Extract cohesive main-process modules (`tray-shortcuts.ts`, `ipc-handlers.ts`, `window-registry.ts`, `config-store.ts`) only after verifying all lifecycle tests pass cleanly. |
| `TD-006` | **P2** | Store Cohesion (`store.ts`) | `apps/desktop/src/stores/store.ts` (~2,100 lines) manages all 18 views' APIs, chat SSE, auth, and stage controls | Hard to navigate; growing state coupling | `P04` | Split domain helpers (`chat-client.ts`, `companion-actions.ts`, `auth-actions.ts`) behind existing `useAppStore()` facade without changing store exports. |
| `TD-007` | **P2** | Schemas Organization | `schemas/` mixes root JSON files (`app-settings`, `desktop-ipc`, `system-diagnostics` with old `vrmmotiongeneration.local` `$id`), `schemas/ai-runtime/`, and OpenAPI buried in `docs/security/.../openapi.yaml` | Fragmented machine-readable contracts | `P04` | Organize `schemas/{common,desktop,backend,ai-runtime,openapi}/` with updated `$id`s while preserving test references, validated automatically in `P05`. |
| `TD-008` | **P2** | CI / Automation | `.github/workflows/ci.yml` checks only `lint`, `typecheck`, `test`, `build:desktop`; no doc-link, Mermaid, schema, agent-pack, or Python checks | Documentation and diagram regressions go undetected | `P05` | Author lightweight Node/Python validation scripts and wire multi-job quality gates in `.github/workflows/ci.yml`. |
