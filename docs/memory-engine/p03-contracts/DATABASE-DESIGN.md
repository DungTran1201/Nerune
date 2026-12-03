---
id: MEM-P03-DB-DESIGN
title: "P03 Database Design — Local-First 13-Table + FTS5 Architecture (node:sqlite WAL)"
domain: data
owner: data-architect
status: accepted
last_updated: 2026-12-02
---

# P03 Database Design (Migration `005` Local-First Blueprint)

> **Reconciled in AMEM-02**: Replaces the earlier 16-table Cloud-coupled draft. Cloud sync (`memory_sync_state`, `memory_sync_outbox`, `sync_version`) and standalone Cloud KMS/HMAC redesign are **DEFERRED** per [`AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md`](../../planning/AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md).

## 1. Local-First Three-Tier Storage Architecture (`13` Physical Tables + `1` FTS5 Virtual Table)

| Tier | Classification | Tables (`13` Physical + `1` Virtual) | Rebuildability |
|---|---|---|---|
| **Tier A (`8` Physical)** | **Core Knowledge & Policies** | `user_memory_profiles`, `agent_memory_policies`, `memory_topics`, `memory_claims`, `memory_evidence`, `memory_claim_versions`, `memory_claim_synapses`, `working_memory_entries` (`ttl_expires_at` ephemeral) | Authoritative local user state (`working_memory_entries` expires on TTL) |
| **Tier B (`4` Physical)** | **Operational, Audit & Local Anti-Resurrection** | `memory_learning_jobs`, `memory_learning_events`, `memory_claim_index_outbox`, `memory_tombstones` *(hash-only local anti-resurrection)* | Job/outbox queues drain and recover cleanly; tombstones block stale JSON restore |
| **Tier C (`1` Physical + `1` FTS5 Virtual)** | **Rebuildable Derived Indexes** | `memory_claim_embeddings` + virtual FTS5 table `memory_claims_fts` | Disposable / deterministically rebuildable via `/api/v1/admin/memory/reconcile` |

*(Note: `memory_provenance` from Migration `004` is consolidated into `memory_evidence`, and backup/restore audit records log into `audit_logs` + `memory_learning_events`.)*

---

## 2. Mandatory `node:sqlite` (`DatabaseSync`) Connection Pragmas

Every `node:sqlite` (`DatabaseSync`) connection opening `vrm.db` in `apps/desktop/electron/server/database.ts` MUST execute:

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL; -- file-backed DBs
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
```

During `Hard Forget` and pre-migration quiesce ([`MIGRATION-PLAN.md`](MIGRATION-PLAN.md)), the Control Plane issues `PRAGMA wal_checkpoint(TRUNCATE);` to ensure deleted WAL frames do not linger on disk.

---

## 3. Referential Integrity & Ownership Rules

1. **Tenant Isolation**: Every table carries `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`.
2. **One User = One Graph**: `memory_claims.learned_by_agent_id` uses `REFERENCES agents(id) ON DELETE SET NULL`, ensuring deleting an Agent Persona never destroys user memories.
3. **Topic -> Claim Normalization**: `memory_claims.topic_id` references `memory_topics(id) ON DELETE RESTRICT` (orphan Topics are swept explicitly only by background GC or Hard Forget cleanup).
4. **FTS5 Derived Projection**: Virtual table `memory_claims_fts` indexes `statement`, `subject_slot`, and joined topic label **strictly for rows where `lifecycle_state = 'active'`**. Soft Forget deletes the FTS5 row immediately; Restore re-inserts it via `memory_index_outbox`.

---

## 4. Hard Forget Atomic Sweep (Local Targets)

When `Hard Forget` runs for `(user_id, claim_id)`:
1. Delete row in `memory_claims`.
2. Delete child rows in `memory_claim_versions`.
3. Delete child rows in `memory_evidence`.
4. Delete incident edges in `memory_claim_synapses` (`source_claim_id` or `target_claim_id`).
5. Prune orphan parent in `memory_topics` if zero remaining claims require it.
6. Purge text entry from `memory_claims_fts`.
7. Delete cached vector in `memory_claim_embeddings`.
8. Delete matching session context in `working_memory_entries`.
9. Redact plaintext summary (`summary = '[REDACTED_HARD_FORGET]'`, `redacted_at = now`) in `memory_learning_events`.
10. Cancel/purge pending payloads referencing `claim_id` or matching statement in `memory_learning_jobs`.
11. Purge `memory_claim_index_outbox` rows & clear in-process retrieval cache + run `PRAGMA wal_checkpoint(TRUNCATE)`, while inserting a zero-plaintext SHA-256 hash entry into `memory_tombstones`.
