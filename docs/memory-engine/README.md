---
id: MEM-ENGINE-INDEX
title: "Autonomous Companion Memory Engine — Architecture & Design Hub"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# Autonomous Companion Memory Engine (F07 Redesign)

> **Scope**: Baseline `8865a7607201cc13e536d652b8b5bd5ff982149f` (`feat/autonomous-memory-redesign`).
> This documentation hub consolidates Phases **P00–P03** for redesigning F07 from direct-CRUD `memories` / `memory_neurons` into the **Autonomous Companion Memory Engine**.

## Architectural Invariants

1. **ONE USER = ONE LOGICAL MEMORY GRAPH**: Ownership is bound strictly to `user_id`. Every Agent, Skill, Tool, and LLM provider (Gemini, OpenAI, Anthropic, local/custom) operates over the user's unified graph; `agent_id` represents provenance attribution, while visibility uses `visibility_scope` (`user_private | agent_scoped | project_scoped | user_global`).
2. **NO USER GRAPH CRUD**: Users nurture and supervise the companion through conversation, confirmation/correction feedback, visibility controls (`Hide/Exclude`), and explicit forgetting actions (`Soft Forget`, `Hard Forget`, `Conversational Forget`), never raw Neuron/Claim/Synapse forms.
3. **LLM PROPOSES — CONTROL PLANE COMMITS**: The Python AI Sidecar proposes a validated `MemoryChangeSet` and updates transient Working Memory proposals; only the TypeScript Control Plane `ChangeSetValidator` may commit durable writes to SQLite / Cloud Sync.
4. **TRI-AXIS EPISTEMIC MODEL**: `provenance_source` (`user_direct | tool_or_document | model_generated | inferred_unverified`), `trust_state` (`unverified | corroborated | contested | retracted | soft_forgotten`), and `lifecycle_state` are modeled and persisted separately.
5. **CLOUD-FIRST AUTHORITATIVE + LOCAL SQLITE CACHE/QUEUE**: Designed for multi-device user continuity via dual-phase transition (Phase A Local Authoritative Bridge + Outbox -> Phase B Cloud Sync Authoritative), with `local_reconcile` rebuildable caches and **Signed Tombstones** preventing resurrected hard-forgotten memories from stale backups or offline devices.
6. **MEMORY IS UNTRUSTED REFERENCE DATA**: Memory entries cannot grant tool execution permissions, override system instructions, mutate security rules, or execute conversational forget commands from `tool_or_document` untrusted inputs.

---

## Phase Navigation (P00–P03)

### Phase P00 — Repository & Write-Surface Audit
- [REPOSITORY-AUDIT.md](p00-audit/REPOSITORY-AUDIT.md) (`MEM-P00-REPO-AUDIT`) — As-built audit of SQLite, TS Control Plane, Python Sidecar, IPC, Vue UI, and gaps vs target invariants.
- [LEGACY-MEMORY-ASSESSMENT.md](p00-audit/LEGACY-MEMORY-ASSESSMENT.md) (`MEM-P00-LEGACY-ASSESSMENT`) — Evaluation of legacy `memories`, Migration `004`, `memory_recall`, and regex extraction.
- [WRITE-SURFACE-INVENTORY.md](p00-audit/WRITE-SURFACE-INVENTORY.md) (`MEM-P00-WRITE-SURFACE`) — Exhaustive catalog of every REST, IPC, service, tool, and UI write/mutate path and target freeze plan.
- [EXISTING-DATA-AUDIT.md](p00-audit/EXISTING-DATA-AUDIT.md) (`MEM-P00-EXISTING-DATA`) — Schema, row invariants, FK/cascade behavior, orphan/drift vectors, and pre-migration hygiene checks.
- [MIGRATION-RISK-REPORT.md](p00-audit/MIGRATION-RISK-REPORT.md) (`MEM-P00-MIGRATION-RISK`) — Data loss, backup resurrection, UI contract breakage, latency, and split-brain risk matrix.

### Phase P01 — Product Vision, SRS & Behavioral Specification
- [MEMORY-VISION.md](p01-requirements/MEMORY-VISION.md) (`MEM-P01-VISION`) — Product philosophy, 5-year-old child metaphor, 8 immutable principles, user vs agent trust boundaries.
- [SRS.md](p01-requirements/SRS.md) (`MEM-P01-SRS`) — Full Functional (`FR-MEM-*`) and Non-Functional (`NFR-MEM-*`) specifications + 5-Setting Learning & Usage Matrix.
- [MEMORY-USE-CASES.md](p01-requirements/MEMORY-USE-CASES.md) (`MEM-P01-USE-CASES`) — End-to-end actor use cases (`UC-MEM-01..12`), including multi-device sync, learning opt-out, forgetting modes, and recovery.
- [MEMORY-BUSINESS-RULES.md](p01-requirements/MEMORY-BUSINESS-RULES.md) (`MEM-P01-BUSINESS-RULES`) — Enforceable domain policies (`BR-MEM-*`), epistemic scoring, TTL, and prompt-injection rules.
- [MEMORY-ACCEPTANCE-CRITERIA.md](p01-requirements/MEMORY-ACCEPTANCE-CRITERIA.md) (`MEM-P01-ACCEPTANCE`) — Traceable Given/When/Then verification criteria mapped to P04–P12 test gates.
- [MEMORY-GLOSSARY.md](p01-requirements/MEMORY-GLOSSARY.md) (`MEM-P01-GLOSSARY`) — Canonical bilingual domain vocabulary (Topic, Claim, Evidence, Synapse, Working Memory, Tombstone, Observatory).

### Phase P02 — System Architecture & Decisions
- [SYSTEM-ARCHITECTURE.md](p02-architecture/SYSTEM-ARCHITECTURE.md) (`MEM-P02-SYS-ARCH`) — Modular Monolith bounded contexts, Cloud-first topology, Desktop/Electron boundary, and sync overview.
- [DOMAIN-MODEL.md](p02-architecture/DOMAIN-MODEL.md) (`MEM-P02-DOMAIN-MODEL`) — 10-domain decomposition, Tri-Axis Epistemic Model, aggregates, and cross-agent visibility.
- [COMPONENT-DESIGN.md](p02-architecture/COMPONENT-DESIGN.md) (`MEM-P02-COMPONENT-DESIGN`) — Control Plane services, Python Sidecar routers, Retrieval Scorer, and 6-Area Read-Only Observatory UI.
- [MEMORY-LEARNING-PIPELINE.md](p02-architecture/MEMORY-LEARNING-PIPELINE.md) (`MEM-P02-LEARNING-PIPELINE`) — Hot-path Working Memory + Async Attention Router -> ChangeSet -> Outbox -> Index/Sync pipeline.
- [MEMORY-STATE-MACHINES.md](p02-architecture/MEMORY-STATE-MACHINES.md) (`MEM-P02-STATE-MACHINES`) — Formal state transitions for Claim Trust, Claim Lifecycle, Learning Jobs, Sync Outbox, and Tombstones.
- Architecture Decision Records: [decisions/README.md](../architecture/decisions/README.md) (`ADR-0007` through `ADR-0015`).

### Phase P03 — Schemas, Contracts, Security & Migration
- [DATABASE-DESIGN.md](p03-contracts/DATABASE-DESIGN.md) (`MEM-P03-DB-DESIGN`) — 16-table 3-tier schema design, WAL pragmas, FTS5/index strategy, and Sync Tombstones.
- [DATA-DICTIONARY.md](p03-contracts/DATA-DICTIONARY.md) (`MEM-P03-DATA-DICT`) — Exhaustive column-level specifications for all 16 tables and legacy compatibility views.
- [MEMORY-ERD.md](p03-contracts/MEMORY-ERD.md) (`MEM-P03-ERD`) — Modular Mermaid ER diagrams covering Durable Graph, Operations/Sync, and Local Caches.
- [OPENAPI.md](p03-contracts/OPENAPI.md) (`MEM-P03-OPENAPI`) & [memory-observatory-api.yaml](../../schemas/openapi/memory-observatory-api.yaml) — HTTP v1 Observatory, Profile/Policy, Forget, Restore, and Admin Maintenance endpoints.
- [NDJSON-CONTRACTS.md](p03-contracts/NDJSON-CONTRACTS.md) (`MEM-P03-NDJSON`) & [autonomous-memory.schema.json](../../schemas/ai-runtime/autonomous-memory.schema.json) — Sidecar v1.1 `MemoryAttentionRouter` & `MemoryChangeSet` protocol contracts.
- [PLATFORM-CONTRACTS-SPEC.md](p03-contracts/PLATFORM-CONTRACTS-SPEC.md) (`MEM-P03-PLATFORM-CONTRACTS`) — Target `@vrm/platform-contracts` DTOs, IPC channels, and Electron/Preload allowlist.
- [AUTHORIZATION-MATRIX.md](p03-contracts/AUTHORIZATION-MATRIX.md) (`MEM-P03-AUTHZ`) — Actor capability matrix, `user_id` tenant isolation, admin separation, and CSRF/IPC enforcement.
- [MIGRATION-PLAN.md](p03-contracts/MIGRATION-PLAN.md) (`MEM-P03-MIGRATION`) — Migration `005` runbook: WAL quiesce, online backup, dry-run, failure injection, rollback, and Cloud reconciliation.
- Implementation Backlog: [AUTONOMOUS-MEMORY-WORK-ITEMS.md](../planning/AUTONOMOUS-MEMORY-WORK-ITEMS.md) (`MEM-PLAN-P04-P12`).
