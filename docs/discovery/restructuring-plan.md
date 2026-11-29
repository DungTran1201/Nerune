---
id: DISC-RESTRUCTURE-PLAN
title: Repository Restructuring & Engineering Governance Plan
domain: discovery
status: approved
owner: system-architect
version: 1.0
last_verified: 2026-11-29
---

# Master Restructuring Plan (`P01` – `P05`)

## 1. Execution Sequence & Safety Rules
- Preserve all working auth, SQLite schema, AES-256-GCM Vault, Electron security invariants, Avatar Stage lifecycle, and active Python AI sidecar runtime (`services/ai-runtime`).
- No phase starts until the previous phase passes its verification gate.
- Never delete historical ADRs or design decisions; mark superseded decisions `SUPERSEDED` and preserve history under `docs/archive/`.

## 2. Phase Breakdown & Exit Gates

| Phase | Scope | Key Deliverables | Exit Gate Criteria |
|---|---|---|---|
| **P01** | Repository Audit & Discovery | `docs/discovery/{README,repository-audit,documentation-inventory,dependency-inventory,technical-debt-register,restructuring-plan}.md` | Audit verified against real files, status taxonomy assigned, full migration mapping documented. |
| **P02** | Docs & Diagram Standardization | Normalized domain docs (`docs/{product,discovery,requirements,ux,architecture,features,ai,data,security,quality,operations,release,archive}/`), traceability matrix, **20+ Markdown diagrams** (`diagrams/{system,desktop,companion,ai-runtime,data,security,deployment}/*.md` + `diagrams/catalog.yaml`), **0 remaining `.mmd` files**, zero `` links, updated root `README.md`. | Zero `.mmd` files in `diagrams/`, zero broken relative links, zero ``, every diagram has ID + YAML metadata + fenced Mermaid block, catalog matches disk 1:1. |
| **P03** | Agent Governance Standardization | Remove `product-analyst copy.md`, standardize 8 core + specialist Agent Profiles, categorize `rules/` (`global`, `frontend`, `backend`, `ai`, `data`, `security`, `quality`), clean `skills/`, author `workflows/` (`feature-lifecycle`, `bug-fix`, `architecture-change`, `ai-feature`, `database-change`, `release-lifecycle`), author RACI Matrix + DoR/DoD + Handoff Protocol, sync `PACK-MANIFEST.json` & `.agents/README.md`, upgrade `validate_agent_pack.py`. | `validate_agent_pack.py` validates rules, skills, agents, workflows & manifest cleanly with zero duplicates. |
| **P04** | Codebase Structural Refactoring | Modularize `apps/desktop/electron/main/` (`config-store`, `tray-shortcuts`, `ipc-*`) cleanly under existing exports; refine `schemas/{common,desktop,backend,ai-runtime,openapi}/`; organize/document test taxonomy without breaking Vitest discovery; ensure `services/ai-runtime` & `@vrm/backend` boundaries remain clean; update Python readiness & schema alignment docs. | `pnpm lint`, `pnpm typecheck`, `pnpm test` (all 31+ suites), `pnpm build`, `py -3.12 -m pytest`, `test:smoke`, `test:guest` all pass cleanly. |
| **P05** | Automation & CI Governance | Author governance validation scripts (`scripts/governance/validate-repo.mjs` or `*.py`) checking repo structure, relative links, metadata, Markdown Mermaid blocks & syntax, diagram catalog sync, JSON Schemas, OpenAPI syntax, duplicate filenames, and `` ban; integrate multi-job CI gates in `.github/workflows/ci.yml`; write `docs/discovery/restructuring-final-report.md`. | All local validation scripts + full test/build suite pass deterministically; final report lists real verified evidence for every claim. |

## 3. Master File Migration Mapping (Target State)
Complete Old-to-New mapping is tracked in `docs/discovery/documentation-inventory.md` for P02 and will be reconciled with `Reference Updated` and `Verified` status in `docs/discovery/restructuring-final-report.md`.
