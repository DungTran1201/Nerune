---
id: FEAT-007
title: "F07 — Autonomous Companion Memory Engine & Observatory"
domain: features
owner: application-developer
status: verified
last_updated: 2026-12-02
---

# F07 — Autonomous Companion Memory Engine & Privacy

## 1. Functional Scope & Purpose
F07 delivers an autonomous, local-first personal companion memory engine stored exclusively in SQLite (`vrm.db`, Migration `005` 13 physical tables + `memory_claims_fts`). Users do not manually author memory graphs or edit claims; instead, the engine captures durable user facts, preferences, habits, goals, constraints, and working session context asynchronously after chat turns while exposing a strict Read-Only Memory Observatory and safe Governance console.

## 2. Current Implementation (`AMEM-01`..`AMEM-11`)
- **Single-Owner Local Storage (`database.ts` / `migration 005`)**: 3-tier schema (`user_memory_profiles`, `agent_memory_policies`, `memory_topics`, `memory_claims`, `memory_evidence`, `memory_claim_versions`, `memory_claim_synapses`, `working_memory_entries`, `memory_learning_jobs`, `memory_learning_events`, `memory_claim_index_outbox`, `memory_tombstones`, `memory_claim_embeddings`, and `memory_claims_fts`). Cloud sync and external daemons remain **DEFERRED**.
- **5-Setting Policy Matrix (`MemoryPolicyService`)**: Separately enforces `globalLearningEnabled`, `globalMemoryUsageEnabled`, `agent.memoryContextEnabled`, `agent.memoryLearningEnabled`, and `agent.behaviorPreferences.memoryRetention`, plus `sensitiveMemoryPolicy` (`block`, `redact`, `allow_with_consent`) and `softForgetRetentionDays`.
- **Non-Blocking Post-Turn Learning (`LearningJobScheduler`)**: Enqueues chat turns with `< 5ms` pre-stream overhead, delegates utterance routing to Python Sidecar `MemoryAttentionRouter` over NDJSON (`memory_route_request` / `memory_route_result`) with automatic local fallback and subprocess crash recovery, validates proposals via `ChangeSetValidator` (secret, prompt injection, PII, provenance, and tombstone guards), and integrates claims deterministically in TypeScript (`MemoryIntegrationService`).
- **Unified Hybrid Retrieval (`AutonomousRetrievalService`)**: Scores active claims across FTS5 lexical match, 128-d deterministic cosine similarity, 2-hop synapse graph traversal, recency, and trust/confidence, merges non-expired Working Memory, escapes untrusted XML fragments, and compiles `<memory_capsule>` identically across `openai`, `anthropic`, and `gemini`.
- **Spatial 3D Memory Observatory (`MemoryView.vue` & `NeuralGraphCanvas.vue`)**: Full-bleed Three.js WebGL 3D Neural Graph (`OrbitControls` xoay/zoom/pan, tên tóm tắt ngắn `<= 24` ký tự với LOD khoảng cách, phân vùng không gian mặc định theo **Topic** và tùy biến trong Cài đặt theo **Content [cụm embedding 128-d]**, **Type**, **Trust**, **Visibility**, **Agent**). Đồng bộ 2 chiều với thanh **Liquid Glass bên phải** (Tìm kiếm, Bộ lọc, Danh sách neural tự cuộn, nút Cài đặt dưới đáy) và **cửa sổ mở rộng sang bên trái** (Chi tiết Neural + nút chức năng nổi bật kèm icon SVG: Corroborate, Contest, Hide/Unhide, Soft Forget, Hard Forget; hoặc Cài đặt Graph, 5-Setting Matrix, Learning Log, Trash & Verified SHA-256 Backup). Legacy manual CRUD routes trả về `410 Gone`.

## 3. Requirements & Acceptance Criteria
- AC-01: Authoritative SQLite ownership remains strictly in the TypeScript Control Plane (`node:sqlite` WAL); Python Sidecar never opens `vrm.db`.
- AC-02: Prompt composition and `memory_recall` respect the 5-Setting Policy Matrix and User Private / Incognito boundaries.
- AC-03: Soft Forget removes FTS5 visibility immediately and allows restore within `softForgetRetentionDays`; Hard Forget executes a 12-target sweep + `VACUUM` + WAL truncate + SHA-256 anti-resurrection tombstone.
- AC-04: Failed optimistic UI mutations in `store.ts` roll back cleanly; `/api/v1/memory/*` mutations require a valid `X-CSRF-Token`.

## Traceability & Cross-References

- **Feature ID**: `F-007` — **Autonomous Companion Memory Engine & Observatory**

### Related Diagrams
- **`D-DATA-001`** (SQLite Companion & Autonomous Memory Engine ERD) — [`diagrams/data/D-DATA-001-companion-erd.md`](../../../diagrams/data/D-DATA-001-companion-erd.md)
- **`D-DATA-002`** (Autonomous Memory Retrieval & Context Composition Data Flow) — [`diagrams/data/D-DATA-002-memory-data-flow.md`](../../../diagrams/data/D-DATA-002-memory-data-flow.md)
- **`D-DATA-003`** (Local Persistence Ownership, Read-Only Observatory & Vault Flow) — [`diagrams/data/D-DATA-003-persistence-flow.md`](../../../diagrams/data/D-DATA-003-persistence-flow.md)
- **`D-MEM-001`** (Autonomous Memory Learning Pipeline, ChangeSet Validation & Index Outbox Sequence) — [`diagrams/data/D-MEM-001-memory-write-sequence.md`](../../../diagrams/data/D-MEM-001-memory-write-sequence.md)
- **`D-MEM-002`** (Autonomous Hybrid Read Path, Policy Gate & Untrusted Capsule Compilation) — [`diagrams/data/D-MEM-002-memory-read-hybrid-retrieval.md`](../../../diagrams/data/D-MEM-002-memory-read-hybrid-retrieval.md)
- **`D-MEM-003`** (Claim Trust, Lifecycle, Soft Forget Grace & Hard Forget State Machine) — [`diagrams/data/D-MEM-003-neuron-lifecycle-state.md`](../../../diagrams/data/D-MEM-003-neuron-lifecycle-state.md)
- **`D-MEM-004`** (Migration 005 3-Tier Memory Schema, Observatory Projection & Recovery Model) — [`diagrams/data/D-MEM-004-neuron-synapse-graph-model.md`](../../../diagrams/data/D-MEM-004-neuron-synapse-graph-model.md)
- **`D-MEM-005`** (Spatial 3D Neural Graph & Liquid Glass Observatory Interaction) — [`diagrams/data/D-MEM-005-spatial-3d-observatory-interaction.md`](../../../diagrams/data/D-MEM-005-spatial-3d-observatory-interaction.md)

### Related Documents
- **`MEM-ENGINE-INDEX`** (Autonomous Companion Memory Engine Hub) — [`docs/memory-engine/README.md`](../../memory-engine/README.md)
- **`MEM-P01-SRS`** (P01 Autonomous Memory SRS & 5-Setting Matrix) — [`docs/memory-engine/p01-requirements/SRS.md`](../../memory-engine/p01-requirements/SRS.md)
- **`MEM-P02-SYS-ARCH`** (P02 Local-First System Architecture) — [`docs/memory-engine/p02-architecture/SYSTEM-ARCHITECTURE.md`](../../memory-engine/p02-architecture/SYSTEM-ARCHITECTURE.md)
- **`MEM-P03-DB-DESIGN`** (P03 Local-First 13-Table + FTS5 Database Design) — [`docs/memory-engine/p03-contracts/DATABASE-DESIGN.md`](../../memory-engine/p03-contracts/DATABASE-DESIGN.md)
- **`FEAT-007-NEURAL-REQ`** (Historical Migration `004` Requirements — `F-MEM-01..F-MEM-06`) — [`docs/features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md`](NEURAL-MEMORY-REQUIREMENTS.md)

### Source Code & Tests
- **Control Plane Engine**: [`apps/desktop/electron/server/memory/engine/index.ts`](../../../apps/desktop/electron/server/memory/engine/index.ts)
- **Observatory Routes**: [`apps/desktop/electron/server/routes/memory-observatory.routes.ts`](../../../apps/desktop/electron/server/routes/memory-observatory.routes.ts)
- **Python Attention Router**: [`services/ai-runtime/src/ycw_runtime/memory/attention_router.py`](../../../services/ai-runtime/src/ycw_runtime/memory/attention_router.py)
- **Observatory UI**: [`apps/desktop/src/workspace/views/MemoryView.vue`](../../../apps/desktop/src/workspace/views/MemoryView.vue)
- **Read-Only Canvas**: [`apps/desktop/src/workspace/components/NeuralGraphCanvas.vue`](../../../apps/desktop/src/workspace/components/NeuralGraphCanvas.vue)
- **Telemetry UI**: [`apps/desktop/src/workspace/views/DiagnosticsView.vue`](../../../apps/desktop/src/workspace/views/DiagnosticsView.vue)
- **Migration & Core Tests**: [`apps/desktop/tests/autonomous-memory-migration.spec.ts`](../../../apps/desktop/tests/autonomous-memory-migration.spec.ts), [`apps/desktop/tests/autonomous-memory-engine.spec.ts`](../../../apps/desktop/tests/autonomous-memory-engine.spec.ts)
- **Retrieval & Security Tests**: [`apps/desktop/tests/autonomous-memory-retrieval-cutover.spec.ts`](../../../apps/desktop/tests/autonomous-memory-retrieval-cutover.spec.ts), [`apps/desktop/tests/amem-11-regression-audit.spec.ts`](../../../apps/desktop/tests/amem-11-regression-audit.spec.ts)
- **Observatory UI & Rollback Tests**: [`apps/desktop/tests/memory-graph-ui.spec.ts`](../../../apps/desktop/tests/memory-graph-ui.spec.ts), [`apps/desktop/tests/store-rollback.spec.ts`](../../../apps/desktop/tests/store-rollback.spec.ts)
- **Python Runtime Tests**: [`services/ai-runtime/tests/test_autonomous_memory_router.py`](../../../services/ai-runtime/tests/test_autonomous_memory_router.py)
