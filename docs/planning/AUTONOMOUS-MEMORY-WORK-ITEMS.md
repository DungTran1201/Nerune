---
id: MEM-PLAN-P04-P12
title: "Autonomous Memory Engine — P04 through P12 Implementation Backlog"
domain: planning
owner: project-manager
status: draft
last_updated: 2026-12-01
---

# Autonomous Companion Memory Engine — Execution Backlog (`P04`–`P12`)

> **Governance Gate**: `P00`–`P03` form the approved specification & contract baseline on `feat/autonomous-memory-redesign`. Work items `P04`–`P12` below remain **NOT STARTED** until reviewed and explicitly greenlit post-P03.

| Phase | Work Item ID | Scope & Primary Deliverables | Depends On | Key Acceptance Criteria |
|---|---|---|---|---|
| **P04** | `MEM-P04-DATA-LOCK` | Implement Migration `005` (16 tables + FTS5), update `@vrm/platform-contracts`, freeze legacy `/api/v1/memories*` & `/memory-graph/*` CRUD (`410 Gone`), harden `ToolExecutor.memory_recall`, enforce `ChangeSetValidator` skeleton + dry-run/failure-injection migration tests. | `P03` | `AC-MEM-02`, `AC-MEM-05`, `AC-MEM-15`, `AC-MEM-20` |
| **P05** | `MEM-P05-ATTENTION-ROUTER` | Build Python `MemoryAttentionRouter` (`NDJSON v1.1`), noise/filler filter, TTL Working Memory proposals, `MemoryChangeSet` extraction, Tri-Axis provenance classifier, contradiction detector, and `user_direct` Conversational Forget guard. | `P04` | `AC-MEM-03`, `AC-MEM-04`, `AC-MEM-06`, `AC-MEM-07`, `AC-MEM-12` |
| **P06** | `MEM-P06-GOVERNANCE-POLICIES` | Implement 5-Setting Policy Matrix (`user_memory_profiles` + `agent_memory_policies`), Hide/Exclude (`user_private`), 30d Soft Forget + Restore GC, 12-Target Hard Forget Purge + HMAC Signed Tombstones, and Verified Export/Restore. | `P04`, `P05` | `AC-MEM-08`, `AC-MEM-09`, `AC-MEM-10`, `AC-MEM-11`, `AC-MEM-14` |
| **P07** | `MEM-P07-UNIFIED-GRAPH` | Complete cross-agent/provider retrieval weighting (`trust_state` multiplier + Topic->Claim->Synapse expansion), eliminate `(agent_id = ?)` partitioning, verify Gemini <-> OpenAI/Anthropic parity. | `P04`, `P06` | `AC-MEM-01`, `AC-MEM-22` |
| **P08** | `MEM-P08-ASYNC-WORKER` | Implement SQLite-backed `LearningJobScheduler` worker (`pending -> processing -> completed / dead_letter`), startup recovery, exponential backoff, idempotency verification, and hot-path zero-extraction chat wiring. | `P05` | `AC-MEM-03`, `AC-MEM-17`, `AC-MEM-18` |
| **P09** | `MEM-P09-SYNC-ADMIN` | Implement `memory_sync_outbox` + `memory_sync_state` (Phase A Local Bridge envelope + Tombstone Wins conflict simulator) and move `/reconcile` to `/api/v1/admin/memory/reconcile` with role check & audit log. | `P06` | `AC-MEM-16`, `AC-MEM-23` |
| **P10** | `MEM-P10-OBSERVATORY-UI` | Refactor Pinia `store.ts` & `MemoryView.vue` into the **6-Area Read-Only Memory Observatory** (Overview/Settings Matrix, Topics/Claims Explorer, Evidence Drawer, Learning Log/Working Memory, Read-Only Interactive Graph, Trash/Verified Restore). | `P06`, `P07`, `P09` | `AC-MEM-02`, `AC-MEM-13` |
| **P11** | `MEM-P11-SECURITY-BENCH` | Execute adversarial prompt-injection suite (20+ vectors), `tool_or_document` Conversational Forget fuzzing, forensic 12-target SQLite plaintext scan, and 5,000-claim retrieval p95 <= 50ms latency benchmark. | `P08`, `P10` | `AC-MEM-17`, `AC-MEM-19` |
| **P12** | `MEM-P12-E2E-RELEASE` | Update full Vitest + Pytest + Playwright desktop E2E suites, verify clean Electron build & packaging, update `TRACEABILITY-INDEX.md` to verified, prepare release PR checklists. | `P11` | `AC-MEM-01..24` |
