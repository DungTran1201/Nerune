---
id: MEM-P00-MIGRATION-RISK
title: "P00 Migration & Transition Risk Report"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# P00 Migration & Transition Risk Report

## 1. Risk Assessment Matrix

| Risk ID | Category | Failure Scenario | Likelihood | Impact | Mitigation Strategy (Enforced in P01–P03 & P04+) |
|---|---|---|---|---|---|
| **RSK-01** | **Data Loss during Migration `005`** | SQLite schema transformation (`memories`/`memory_neurons` -> `memory_topics`/`memory_claims`/`memory_evidence`) crashes mid-transaction under WAL contention or corrupts FK chains. | Medium | **Critical** | Pre-migration WAL checkpoint (`PRAGMA wal_checkpoint(TRUNCATE)`), SQLite Online Backup / `VACUUM INTO` verified snapshot, atomic transaction rollback, post-migration `PRAGMA integrity_check` + `PRAGMA foreign_key_check` + row-count reconciliation gate (P03 `MIGRATION-PLAN.md`). |
| **RSK-02** | **Backup / Sync Resurrection of Hard-Forgotten Data** | User runs `Hard Forget` on Device A, then restores an old backup or reconnects offline Device B that still holds deleted claims, resurrecting erased secrets. | High | **Critical** | Persist cryptographic **`memory_tombstones`** (`claim_id`, `topic_key`, `content_hash`, `hard_deleted_at`, `hmac_signature`). `Verified Restore` and `Sync Reconciler` reject any incoming record matching an active Tombstone (`ADR-0014`). |
| **RSK-03** | **UI Contract Breakage During Write Freeze** | Removing direct-CRUD endpoints (`/api/v1/memories/*`, `/neurons`, `/synapses`) breaks `MemoryView.vue`, `store.ts`, or automated Playwright suites expecting edit modals. | High | **High** | Coordinate Deprecation Window + Clean Cutover in P04–P10: update `@vrm/platform-contracts`, replace `MemoryView.vue` forms with the 6-Area Read-Only Observatory + Governance controls in lockstep, and migrate legacy E2E tests to new Observatory assertions. |
| **RSK-04** | **Prompt Injection via `memory_recall` Tool** | Legacy `tool-executor.ts:183-207` returns unsanitized raw memory text directly into the model's tool-response channel, bypassing `<memory_capsule trust="untrusted_data">` and `restricted` filters. | High | **Critical** | Immediate P04 priority: route `memory_recall` through `HybridRetrievalService` + `MemoryContextCompiler` enforcing `sensitiveMemoryPolicy`, `user_private` isolation, and untrusted-data framing (`BR-MEM-09`). |
| **RSK-05** | **Cloud-First Without Live Cloud Backend (Split-Brain)** | Baseline `8865a76` (`auth-service.ts`) is local-only SQLite; prematurely hardcoding an external cloud vendor stalls desktop operation or loses offline edits. | Medium | **High** | Adopt **Dual-Phase Cloud Transition (`ADR-0010`)**: Phase A runs Local Authoritative Bridge + standard Sync Envelope (`sync_version`, `memory_sync_outbox`); Phase B flips authoritative remote sync cleanly without schema churn or vendor lock-in. |
| **RSK-06** | **Hot-Path Latency Regression from LLM Router** | Running LLM-based `MemoryAttentionRouter` synchronously before streaming chat adds 800–3000ms per turn (worse than current regex). | High | **High** | Strict **Async Post-Turn Pipeline (`ADR-0012`)**: hot path executes fast retrieval + transient `WorkingMemory` read only; Attention Router runs asynchronously inside `memory_learning_jobs` worker after stream completion. |
| **RSK-07** | **Accidental `Soft Forget` Purge or Unrecoverable Wipe** | Background GC purges `soft_forgotten` memories too early, or user triggers `Hard Forget` without understanding irreversibility. | Medium | **High** | Enforce explicit **30-day default retention window** (configurable policy) before Soft Forget GC, separate confirmation dialogs for Soft vs Hard Forget, and signed Tombstone logging without storing plaintext content inside the tombstone. |
| **RSK-08** | **Uncontrolled `WorkingMemory` Leakage** | Short-lived task context (e.g., temporary debugging snippet) leaks into permanent user identity claims or survives indefinitely across unrelated sessions. | Medium | **Medium** | Isolate transient `working_memory_entries` with mandatory `ttl_expires_at` (`session_end | 24h | task_complete`), exclude from long-term Cloud Sync replication by default, and require explicit Attention Router saliance promotion to emit a durable `MemoryChangeSet`. |
| **RSK-09** | **Direct Cross-Agent Leakage of `agent_scoped` Notes** | Making all memories `user_global` leaks Agent A's persona-specific roleplay note into Agent B's serious productivity persona. | Medium | **Medium** | Separate `visibility_scope` (`user_global` for user facts/preferences/constraints vs `agent_scoped` / `project_scoped` / `user_private` for persona/context boundaries), keeping `ONE USER = ONE MEMORY GRAPH` while honoring scope policy (`ADR-0008`). |

---

## 2. Go / No-Go Exit Criteria for P00 -> P01

- [x] Every file in `apps/desktop/electron/server/`, `apps/desktop/src/`, `services/ai-runtime/` touching Memory verified at exact lines against commit `8865a76`.
- [x] All `12` write surfaces (`WS-01..12`) and `3` policy bypasses (`RS-01..03`) cataloged with explicit Freeze / Replace targets.
- [x] Pre-migration SQLite hygiene issues documented (dual-write drift, orphan `agent_id`, permissive `epistemic_status`, missing tombstones).
- [x] Migration & security risks quantified with architectural mitigations mapped into P01–P03 deliverables.
