---
id: MEM-P03-DB-DESIGN
title: "P03 Database Design — 16-Table 3-Tier Architecture & SQLite WAL Guarantees"
domain: data
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P03 Database Design (Migration `005` Blueprint)

## 1. Three-Tier Storage Architecture (`16` Physical Tables)

To satisfy Cloud-first Sync readiness (`ADR-0010`), strict epistemic traceability (`ADR-0011`), and crash-safe offline SQLite performance, the target schema organizes **16 physical tables** across **3 tiers**:

| Tier | Classification | Tables (`16` Total) | Cloud Sync Role | Rebuildability |
|---|---|---|---|---|
| **Tier A (10 Tables)** | **Durable Syncable Entities** | `user_memory_profiles`, `agent_memory_policies`, `memory_topics`, `memory_claims`, `memory_evidence`, `memory_claim_versions`, `memory_synapses`, `memory_tombstones`, `memory_learning_events`, `memory_restore_receipts` | Authoritative state replicated via `sync_version` & Tombstones | **Must preserve** across upgrades & devices |
| **Tier B (4 Tables)** | **Operational & Sync Control** | `memory_learning_jobs`, `memory_sync_state`, `memory_sync_outbox`, `memory_index_outbox` | Coordinates local queues & replication checkpoints | Queues drain cleanly; `sync_state` device-scoped |
| **Tier C (2 Tables)** | **Device-Local Cache & Ephemeral** | `working_memory_entries`, `memory_embeddings` *(plus derived FTS5 virtual index `memory_claims_fts`)* | **Excluded** from long-term Cloud graph sync | Disposable / rebuildable via `POST /api/v1/admin/memory/reconcile` |

---

## 2. Mandatory SQLite Connection Pragmas

Every `better-sqlite3` connection opening `vrm.db` MUST execute:

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
```

During `Hard Forget` (`BR-MEM-14`) and pre-migration quiesce (`MIGRATION-PLAN.md`), the Control Plane issues:
`PRAGMA wal_checkpoint(TRUNCATE);` to ensure deleted WAL frames do not linger indefinitely on disk.

---

## 3. Referential Integrity & Ownership Rules

1. **Tenant Isolation**: Every table carries `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`.
2. **One User = One Graph**: `memory_claims.learned_by_agent_id` uses `REFERENCES agents(id) ON DELETE SET NULL`, ensuring deleting an Agent Persona never destroys user memories.
3. **Topic -> Claim Normalization**: `memory_claims.topic_id` references `memory_topics(id) ON DELETE RESTRICT` (orphan Topics are swept explicitly only by background GC or Hard Forget cleanup).
4. **FTS5 Derived Projection**: Virtual table `memory_claims_fts` indexes `statement`, `subject_slot`, and joined topic label **strictly for rows where `lifecycle_state = 'active'` and `trust_state <> 'soft_forgotten'`**. Soft Forget deletes the FTS5 row immediately; Restore re-inserts it.

---

## 4. 12-Target Hard Forget Atomic Sweep

When `Hard Forget` runs for `(user_id, claim_id)`:
1. Delete row in `memory_claims`.
2. Delete child rows in `memory_claim_versions`.
3. Delete child rows in `memory_evidence`.
4. Delete incident edges in `memory_synapses` (`source_claim_id` or `target_claim_id`).
5. Prune orphan parent in `memory_topics` if zero remaining claims/tombstone refs require it.
6. Purge text entry from `memory_claims_fts`.
7. Delete cached vectors in `memory_embeddings`.
8. Delete matching session context in `working_memory_entries`.
9. Redact plaintext summary (`summary = '[REDACTED_HARD_FORGET]'`, `redacted_at = now`) in `memory_learning_events`.
10. Cancel/purge pending payloads referencing `claim_id` or matching statement in `memory_learning_jobs`.
11. Convert pending `memory_sync_outbox` ops into `redacted_tombstoned` (`tombstone_emit` zero-plaintext payload).
12. Purge `memory_index_outbox` rows & clear in-process retrieval cache + run `PRAGMA wal_checkpoint(PASSIVE/TRUNCATE)`, while inserting HMAC digest into `memory_tombstones`.
