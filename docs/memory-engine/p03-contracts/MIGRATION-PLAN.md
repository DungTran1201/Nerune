---
id: MEM-P03-MIGRATION
title: "P03 Migration 005 Runbook — Local-First Quiesce, Backup, 004->005 Mapping & Rollback"
domain: data
owner: data-architect
status: accepted
last_updated: 2026-12-02
---

# P03 Migration `005` Execution & Safety Runbook (`004 -> 005` & Fresh Install)

> **Reconciled in AMEM-02**: Uses `node:sqlite` (`DatabaseSync`), eliminates `COALESCE(subject_key, category)` mechanical topic grouping, enforces lossless 1:1 backfill inside the migration transaction (deferring optional compound-claim splitting to an async post-migration consolidation pass), defines deterministic synapse `rel_type` mapping, and removes Cloud Sync reconciliation.

## 1. Pre-Migration Quiesce & Online Backup Protocol

1. **Drain Active Writers**: Pause background workers before executing Migration `005`.
2. **WAL Quiesce Checkpoint**:
   ```sql
   PRAGMA wal_checkpoint(TRUNCATE);
   ```
3. **Crash-Safe Snapshot (File-Backed DBs)**: When upgrading an existing file-backed `vrm.db` from version `< 5`, run `VACUUM INTO '<dir>/vrm.db.pre-005.bak'` (never naive file copy while WAL is open) and verify `PRAGMA integrity_check` on the backup BEFORE modifying the primary database.

---

## 2. Deterministic `004 -> 005` Data Mapping Rules

| Legacy Table / Column | Target Table / Column | Deterministic Transformation Rule |
|---|---|---|
| `users` + `agents.behavior_preferences` | `user_memory_profiles` + `agent_memory_policies` | Seed default `user_memory_profiles` per user. `behavior_preferences.memoryRetention === false -> { memory_context_enabled: 0, memory_learning_enabled: 0 }`; else `1`. |
| `memory_neurons.(category, subject_key, topic_tags_json)` | `memory_topics` | If `subject_key` is present -> normalize (`identity:location` -> `identity.location`, `needs_consolidation=0`). If `subject_key` is null -> derive slug from top `topic_tags_json` (`legacy.<category>.<tag1>_<tag2>`) or `legacy.<category>.<hash8>` with `needs_consolidation=1`. **Never group all null-key `fact` rows into one `"fact"` topic.** |
| `memory_neurons` (`lifecycle_status <> 'deleted'`) | `memory_claims` (1:1 lossless) | `agent_id -> learned_by_agent_id` (`ON DELETE SET NULL`); `visibility_scope = agent_id ? 'agent_scoped' : 'user_global'`; `confirmed \| user_stated -> ('user_direct','corroborated')`; `candidate \| inferred -> ('inferred_unverified','unverified')`; `lifecycle_status: expired -> archived`; `privacy_classification` preserved (`public_profile \| standard \| sensitive \| restricted`); `legacy_neuron_id = id`, `legacy_memory_id = legacy_memory_id`. |
| `memories` (unlinked orphan rows) | `memory_claims` + `memory_evidence` | Only insert rows without a `memory_neurons.legacy_memory_id` backlink and not already present by `(user_id, normalized_hash)`. Freeze `memories` & `004` tables cleanly without data loss. |
| `memory_provenance` | `memory_evidence` | Remap `neuron_id -> claim_id` via `legacy_neuron_id`; map `source_kind` (`manual_user \| conversation -> user_direct`, `import_restore -> user_direct`, `system_reconcile -> inferred_unverified`); preserve `idempotency_key`, `actor`, `excerpt`. |
| `memory_neuron_versions` | `memory_claim_versions` | Remap `neuron_id -> claim_id`, map `epistemic_status -> trust_state_snapshot`, preserve `version_number` & `change_reason`. |
| `memory_synapses` (`004`) | `memory_claim_synapses` (`005` Claim-Claim) | Remap `source_neuron_id / target_neuron_id -> source_claim_id / target_claim_id`; deterministic 1-to-1 `rel_type` map: `supersedes -> temporal_next`, `contradicts -> contradicts`, `supports -> supports`, `derived_from \| part_of -> refines`, `related_to \| associated_with -> co_occurs`, `depends_on -> depends_on`. |
| `memory_embeddings` (`004`) | `memory_claim_embeddings` (`005`) + `memory_claims_fts` | Rekey `neuron_id -> claim_id`; populate `memory_claims_fts` for `lifecycle_state = 'active'` claims and seed `memory_claim_index_outbox` for any missing embeddings. |

*(Migration `005` is strictly additive: `004` tables remain intact and compatible during the incremental transition through `AMEM-08`, and are frozen read-only at `AMEM-09` cutover.)*

---

## 3. Post-Migration Verification, Dry-Run & Rollback Gates

1. **Automated Integrity Assertions (Inside TX before `COMMIT`)**:
   - `PRAGMA integrity_check;` === `"ok"`.
   - `PRAGMA foreign_key_check;` returns **0 rows**.
   - Row-count reconciliation: non-deleted `memory_neurons` + unlinked non-duplicate `memories` == migrated `memory_claims`.
   - Zero orphan `topic_id` or `claim_id` references.
2. **Dry-Run & Failure-Injection Protocol (`AMEM-03` Test Suite)**:
   - Test both **Fresh Install** (`001 -> 005` on empty DB) and **Existing DB Upgrade** (`004 -> 005` with legacy `memories`, unkeyed `fact` neurons, deleted `agent_id`, synapses, versions, embeddings).
   - Inject simulated crash mid-migration -> assert full atomic `ROLLBACK` leaves `004` schema and row counts 100% intact.
3. **Deterministic Rollback Strategy**:
   - On failure during file-backed startup upgrade: `ROLLBACK` SQLite TX, restore `vrm.db.pre-005.bak`, and log diagnostic error without partial tables.
