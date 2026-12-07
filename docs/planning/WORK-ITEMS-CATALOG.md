---
id: PLAN-WORK-ITEMS
title: Master Work Items Catalog — Neural Memory Graph & Engineering Program
domain: planning
owner: project-manager
status: verified
last_updated: 2026-11-29
---

# Master Work Items Catalog (`PLAN-WORK-ITEMS`)

Single in-repo technical specification & verification tracker across `P00`–`P05` following [`.agents/templates/WORK-ITEM.md`](../../.agents/templates/WORK-ITEM.md).

## Work Item Summary Table

| ID | Phase | Branch | Title | Status |
|---|---|---|---|---|
| `GOV-001` | P00 | `chore/GOV-001-governance-and-baseline` | Repository, Architecture & Memory Baseline Audit | `DONE` |
| `GOV-002` | P00 | `chore/GOV-001-governance-and-baseline` | Semantic Version Unification (`0.4.0` Baseline) | `DONE` |
| `GOV-003` | P00 | `chore/GOV-001-governance-and-baseline` | GitHub Flow, Conventional Commits & PR Policy | `DONE` |
| `GOV-004` | P00 | `chore/GOV-001-governance-and-baseline` | GitHub PR, Issue & Security Templates | `DONE` |
| `GOV-005` | P00 | `chore/GOV-001-governance-and-baseline` | Agent Governance, DoR/DoD & Work Item Standard | `DONE` |
| `REQ-001` | P01 | `docs/REQ-001-neural-memory-requirements` | Product Analysis & Neuron/Synapse Domain Specification | `DONE` |
| `REQ-002` | P01 | `docs/REQ-001-neural-memory-requirements` | 15-Stage Memory Lifecycle, Epistemic States & 12 Core Use Cases | `DONE` |
| `REQ-003` | P01 | `docs/REQ-001-neural-memory-requirements` | Measurable NFRs, Privacy Controls & Traceability Matrix | `DONE` |
| `ARC-001` | P02 | `docs/ARC-001-neural-memory-architecture` | Target Memory Read/Write Architecture & ADRs (`ADR-0005`, `ADR-0006`) | `DONE` |
| `ARC-002` | P02 | `docs/ARC-001-neural-memory-architecture` | SQLite Neural Schema, Transactional Outbox & Integration Contracts | `DONE` |
| `ARC-003` | P02 | `docs/ARC-001-neural-memory-architecture` | Embedded Markdown Mermaid Diagrams (`D-MEM-001`..`D-MEM-004`) | `DONE` |
| `DATA-001` | P03 | `feat/DATA-001-neural-memory-foundation` | Typed Neuron/Synapse Domain Models, Invariants & Migration `004` | `DONE` |
| `DATA-002` | P03 | `feat/DATA-001-neural-memory-foundation` | Repositories, Domain Services, Indexers & Outbox Reconciliation | `DONE` |
| `MEM-001` | P04 | `feat/MEM-001-neural-memory-graph-and-ui` | `F-MEM-01` & `F-MEM-02`: Idempotent Memory Ingestion & Neural Graph | `DONE` |
| `MEM-002` | P04 | `feat/MEM-001-neural-memory-graph-and-ui` | `F-MEM-03` & `F-MEM-04`: Hybrid Retrieval, Context Compiler & Memory Capsule | `DONE` |
| `UI-001` | P04 | `feat/MEM-001-neural-memory-graph-and-ui` | `F-MEM-05` & `F-MEM-06`: Neural Graph Management UI & End-to-End Integration | `DONE` |
| `SEC-001` | P05 | `test/QA-001-security-benchmarks-and-release` | Security Assessment, Prompt-Injection Guard & Threat Model | `DONE` |
| `QA-001` | P05 | `test/QA-001-security-benchmarks-and-release` | Fault-Injection Recovery, Performance Benchmarks, Observability & `0.5.0` RC | `DONE` |
| `OPS-001` | P05 | `fix/OPS-001-electron-esm-neural-memory-resolution-and-lint` | Fix Electron Main ESM `./neural-memory.js` Resolution, `NodeNext` Compiler Guardrail & Prettier Hygiene | `DONE` |
| `MEM-REDESIGN-P00..P03` | P00–P03 | `feat/autonomous-memory-redesign` | Autonomous Companion Memory Engine Analysis, Architecture, ADRs & Contracts (`MEM-PLAN-P04-P12` for P04–P12: [`AUTONOMOUS-MEMORY-WORK-ITEMS.md`](AUTONOMOUS-MEMORY-WORK-ITEMS.md)) | `DONE` |

---

## Detailed Work Item Specifications

### [GOV-001..GOV-005] Project Governance, Version Alignment & Baseline
- **Objective**: Establish audited baseline on `HEAD` (`3d27e70`), unify `0.4.0` versions, standardize GitHub Flow / Conventional Commits / PR & Issue templates, and align `.agents` DoR/DoD.
- **Background**: Package manifests reported `0.1.0` while `CHANGELOG.md` listed `0.3.0` and `product-roadmap.md` listed `0.4.0`; `.github/` lacked PR/Issue templates.
- **Scope**: Version alignment, `.github/` templates, `docs/engineering/`, `docs/planning/`, `.agents` Work Item template.
- **Out of Scope**: SQLite schema changes or feature code (deferred to P03/P04).
- **Dependencies**: Clean `main` working tree (`3d27e70`).
- **Architecture Constraints**: Preserve all 16 agent profiles, 19 skills, 13 rules, and 9 workflows in `PACK-MANIFEST.json`.
- **Acceptance Criteria**: All manifests equal `0.4.0`; `health-assets.routes.ts` & `python-sidecar-gateway.ts` read `APP_METADATA.version`; `validate:governance`, `lint`, `typecheck`, `test`, and `pytest` pass.
- **Rollback Strategy**: `git checkout main && git branch -D chore/GOV-001-governance-and-baseline`.
- **Status**: `DONE`
- **Verification Evidence**: Recorded in [`P00-COMPLETION-REPORT.md`](../archive/phase-reports/P00-COMPLETION-REPORT.md).

### [REQ-001..REQ-003] Neural Memory Graph Product Scope & Requirements
- **Objective**: Define complete Neuron, Synapse, 15-stage Memory Lifecycle, epistemic separation (`candidate`, `inferred`, `user_stated`, `confirmed`), 12 core use cases, NFRs, privacy model, and RTM.
- **Dependencies**: `GOV-001`.
- **Architecture Constraints**: Local-first desktop privacy; AI inferences never silently promoted to confirmed facts; strict user/agent scope isolation.
- **Acceptance Criteria**: Every requirement has a unique `FR-MEM-*` / `NFR-MEM-*` ID traced to features, architecture, and tests; `validate:governance` passes.
- **Rollback Strategy**: Revert `docs/REQ-001-neural-memory-requirements` commits.

### [ARC-001..ARC-003] Neural Memory System Architecture, Contracts & Diagrams
- **Objective**: Design Write Path, Read Path, SQLite Migration `004` schema + Outbox pattern, NDJSON/HTTP contracts, ADRs (`ADR-0005`, `ADR-0006`), and embedded Mermaid diagrams (`D-MEM-001`..`D-MEM-004`).
- **Dependencies**: `REQ-001..REQ-003`.
- **Architecture Constraints**: `node:sqlite` (`vrm.db`) remains single source of truth owned by TypeScript; zero mandatory external DB daemons; Python Sidecar remains stateless.
- **Rollback Strategy**: Revert `docs/ARC-001-neural-memory-architecture`.

### [DATA-001..DATA-002] Core Memory Foundation & Persistence
- **Objective**: Implement typed domain models, additive Migration `004_neural_memory_graph` with non-destructive backfill of `memories`, repositories, domain services, lexical/semantic/graph indexers, and outbox reconciliation.
- **Dependencies**: `ARC-001..ARC-003`.
- **Acceptance Criteria**: Existing `/api/v1/memories` and all 32 baseline test suites remain 100% green; new migration, deduplication, isolation, and outbox recovery tests pass.
- **Rollback Strategy**: Additive tables do not alter existing `memories` columns; revert branch if needed.

### [MEM-001..MEM-002, UI-001] Vertical Slices `F-MEM-01`..`F-MEM-06`
- **Objective**: Deliver idempotent memory extraction/ingestion, typed synapse graph, explainable hybrid retrieval with fallbacks, `MemoryCapsule` context compiler with prompt-injection delimiters, interactive Neural Graph Management UI (`MemoryView.vue`), and live chat integration.
- **Dependencies**: `DATA-001..DATA-002`.
- **Acceptance Criteria**: End-to-end ingestion -> graph -> retrieval -> capsule -> provider chat & UI CRUD/graph inspection verified by Vitest + pytest + production build.
- **Rollback Strategy**: Revert feature branch while retaining backward-compatible `memories` table.

### [SEC-001, QA-001] Quality, Security, Benchmarks, Recovery & `0.5.0` Release Readiness
- **Objective**: Execute security/prompt-injection audit, fault-injection recovery tests, measured before/after hardware benchmarks, runtime observability metrics, backup/restore verification, and `0.5.0` release candidate documentation.
- **Dependencies**: `MEM-001..UI-001`.
- **Acceptance Criteria**: Zero regressions across all TS & Python suites, real measured benchmark numbers recorded, release checklist verified.
