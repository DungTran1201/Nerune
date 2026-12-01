---
id: MEM-P03-MIGRATION
title: "P03 Migration 005 Runbook — Quiesce, Backup, Dry-Run, Failure Injection & Rollback"
domain: data
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P03 Migration `005` Execution & Safety Runbook

> **Note**: P03 specifies the authoritative Migration `005` design and safety protocol. No SQL migration script executes during P00–P03; implementation executes in **P04**.

## 1. Pre-Migration Quiesce & Online Backup Protocol

1. **Drain Active Writers**: Pause `LearningJobScheduler` and wait up to `5s` for in-flight `ChangeSetValidator` transactions to complete.
2. **WAL Quiesce Checkpoint**:
   ```sql
   PRAGMA wal_checkpoint(TRUNCATE);
   ```
3. **Crash-Safe Snapshot**: Copy `vrm.db` via SQLite Online Backup API / `VACUUM INTO 'vrm.db.pre-005.bak'` (never naive file copy while WAL is open). Verify snapshot SHA-256 and `PRAGMA integrity_check` on the backup BEFORE modifying primary DB.

---

## 2. Deterministic `004 -> 005` Data Mapping Rules

| Legacy Table / Column | Target Table / Column | Deterministic Transformation Rule |
|---|---|---|
| `agents.behavior_preferences.memoryRetention` | `user_memory_profiles` + `agent_memory_policies` | `false -> { memoryContextEnabled: false, memoryLearningEnabled: false }`; default `true`. |
| `memory_neurons.category + subject_key` | `memory_topics` | Group by `(user_id, COALESCE(subject_key, category))` -> normalized `canonical_key`. |
| `memory_neurons` (`lifecycle_status <> 'deleted'`) | `memory_claims` | `agent_id -> learned_by_agent_id`; `visibility_scope = agent_id ? 'agent_scoped' : 'user_global'` (or upgrade preferences/constraints -> `'user_global'`); map `epistemic_status`: `confirmed \| user_stated -> (user_direct, corroborated)` vs `candidate \| inferred -> (inferred_unverified, unverified)`; `legacy_neuron_id = id`. |
| `memories` (unlinked orphan rows) | `memory_claims` + `memory_evidence` | Deduplicate against `memory_claims` by `(user_id, normalized_hash)`. Only insert orphans missing a `legacy_memory_id` backlink. Freeze `memories` as deprecated snapshot (`0` new writes). |
| `memory_provenance` | `memory_evidence` | Map `source_kind` (`manual_user \| chat_user -> user_direct`; `tool* -> tool_or_document`; `model* -> model_generated`; else `inferred_unverified`). |
| `memory_neuron_versions` | `memory_claim_versions` | Copy version sequence preserving `version_number` & `change_reason`. |
| `memory_synapses` | `memory_synapses` | Remap `source_neuron_id` / `target_neuron_id` -> `source_claim_id` / `target_claim_id`; coerce legacy `rel_type` (`supersedes -> temporal_next`, `derived_from/part_of/related_to -> refines | co_occurs`). |
| `memory_embeddings` | `memory_embeddings` + `memory_claims_fts` | Rekey `neuron_id -> claim_id` and schedule clean async FTS5 rebuild via `memory_index_outbox`. |

---

## 3. Post-Migration Verification, Dry-Run & Rollback Gates

1. **Automated Integrity Assertions (Must Pass in Atomic TX before `COMMIT`)**:
   - `PRAGMA integrity_check;` === `"ok"`.
   - `PRAGMA foreign_key_check;` returns **0 rows**.
   - Row-count reconciliation: `COUNT(non-deleted memory_neurons)` == `COUNT(migrated memory_claims)`.
   - Zero orphan `topic_id` or `claim_id` references.
2. **Dry-Run & Failure-Injection Protocol (P04/P09 Test Suite)**:
   - Run Migration `005` first against anonymized/cloned copy of production SQLite DBs (`vrm.db` fixtures).
   - Inject simulated crash mid-migration (after Topic creation, before Claim backfill) -> assert full atomic rollback leaves `004` schema and row counts 100% intact.
   - Inject duplicate legacy rows + deleted `agent_id` + pre-deleted `memories` rows -> assert idempotent completion and `learned_by_agent_id = NULL`.
3. **Deterministic Rollback Strategy**:
   - If upgrade fails in production start-up: rollback SQLite TX, restore `vrm.db.pre-005.bak`, stamp `migration_005_failed` diagnostic event, and boot safely on prior version without partial tables.
4. **Cloud Sync Reconciliation After Upgrade**:
   - Enqueue initial baseline checkpoint in `memory_sync_state` (`sync_mode = 'phase_a_local_bridge'`) and generate initial `memory_sync_outbox` deltas for Phase B synchronization without re-emitting tombstoned items.
