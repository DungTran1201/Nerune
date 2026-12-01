---
id: MEM-P00-EXISTING-DATA
title: "P00 Existing Data Audit — Migration 003/004 Schema & Data Hygiene"
domain: data
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P00 Existing Data Audit

## 1. Current Physical Tables Inventory (`apps/desktop/electron/server/database.ts`)

Audited lines `350–620` of `database.ts` confirm **7 physical memory-related tables** exist today in SQLite:

| Table | Origin | Purpose | Primary Key / Tenancy | Cascade & Integrity State |
|---|---|---|---|---|
| `memories` | Migration `003` | Flat legacy string storage | `id TEXT PK`, `user_id`, `agent_id` | No provenance, no lifecycle, no privacy flag, dual-written by `companion-repository.ts`. |
| `memory_neurons` | Migration `004` (`lines 370-399`) | Combined node + proposition + metadata | `id TEXT PK`, `user_id`, `agent_id`, `legacy_memory_id` | Merges Topic (`category`, `subject_key`) and Claim (`content`, `epistemic_status`, `confidence`) in one row. Checks `lifecycle_status` (`active\|superseded\|archived\|deleted`) & `privacy_classification` (`public_profile\|personal\|sensitive\|restricted`). |
| `memory_synapses` | Migration `004` (`lines 408-426`) | Directed typed graph edges | `id TEXT PK`, `source_neuron_id`, `target_neuron_id` | Supports `rel_type`, `weight`, `evidence_count`, `auto_generated`. Will require remapping to Claim/Topic endpoints. |
| `memory_provenance` | Migration `004` (`lines 433-446`) | Extraction source metadata | `id TEXT PK`, `neuron_id`, `conversation_id`, `message_id` | Stores `source_kind` (`manual_user\|chat_user\|...`), `excerpt`, `actor`. Must map into `memory_evidence` with tri-axis provenance enum. |
| `memory_neuron_versions` | Migration `004` (`lines 454-467`) | Historical edit snapshots | `id TEXT PK`, `neuron_id`, `version_number` | Must migrate cleanly into `memory_claim_versions` preserving version sequence and `change_reason`. |
| `memory_embeddings` | Migration `004` (`lines 472-482`) | Cached vector payloads (`embedding_json`) | `neuron_id TEXT PK` | Device-local derived cache; can be safely rebuilt post-migration via `memory_index_outbox` / rebuild worker. |
| `memory_index_outbox` | Migration `004` (`lines 487-502`) | Async lexical/vector/graph index queue | `id TEXT PK`, `entity_type`, `entity_id`, `status` | Must drain/quiesce before Migration `005`, then transition to target outbox + `memory_sync_outbox`. |

---

## 2. Observed Data Anomalies & Migration Hygiene Risks

1. **Duplicate / Split-Brain Rows (`memories` vs `memory_neurons`)**:
   - Migration `004` (`lines 506-620`) backfills `memories` into `memory_neurons` setting `legacy_memory_id`. However, neurons created strictly via `/api/v1/memory-graph/neurons` have `legacy_memory_id IS NULL`, while legacy rows have `epistemic_status = 'confirmed'` unconditionally regardless of actual evidence.
   - **Mapping Rule**: Map `legacy_memory_id` back-references 1:1 into target `memory_claims.legacy_neuron_id` and deduplicate by `(user_id, normalized_content_hash)` keeping highest trust rank and preserving all provenance in `memory_evidence`.
2. **Permissive Epistemic Over-Trust**:
   - Existing `user_stated` or backfilled `confirmed` rows in `memory_neurons` have no distinction between `user_direct` and `tool_or_document`. Pre-005 records imported from legacy regex (`source_kind = 'chat_user'`) remain `user_direct` + `corroborated` only if authored by user chat; `system`/`tool` rows downgrade to `tool_or_document` + `unverified`.
3. **Orphan `agent_id` References**:
   - Deleting an `AgentProfile` in `companion-repository.ts` leaves historical `memories.agent_id` / `memory_neurons.agent_id` dangling or triggers cascading loss depending on store cleanup.
   - **Target Guarantee**: `learned_by_agent_id` in `memory_claims` is nullable attribution metadata with `ON DELETE SET NULL`; deleting a companion persona **never deletes** the user's shared knowledge graph (`ONE USER = ONE MEMORY GRAPH`).
4. **Hard-Deleted Rows Without Tombstones**:
   - Prior `deleteMemory` / `deleteGraphNeuron` calls erased rows permanently without tombstones. Any pre-005 exported JSON files (`GET /api/v1/memory-graph/export`) could re-introduce forgotten secrets if imported post-005 without checksum/tombstone tracking.
5. **Unbounded Temporal / Filler Noise**:
   - Regex ingestion prior to `8865a76` often captured ephemeral conversational phrases into `memory_neurons` without `expires_at` (`valid_until`), polluting retrieval results. Post-migration Consolidation Pass flags low-salience unaccessed candidates for review or expiry without data destruction.

---

## 3. Target Physical Inventory Comparison

| Aspect | Baseline `8865a76` | Target Redesign (`Migration 005` in P03) |
|---|---|---|
| **Table Count** | `7` tables (`memories` + `6` neural-memory tables) | **`16` physical tables across 3 tiers** (`10` Durable Syncable + `4` Operational/Sync Control + `2` Local Cache/Ephemeral) |
| **Topic / Claim Normalization** | Collapsed in `memory_neurons` | Normalized into `memory_topics`, `memory_claims`, `memory_evidence`, `memory_claim_versions`, `memory_synapses` |
| **Settings Storage** | Single boolean in `agents.behavior_preferences` JSON | Dedicated `user_memory_profiles` + `agent_memory_policies` (5-setting matrix) |
| **Deletion Guarantee** | Immediate `DELETE` only | `soft_forgotten` (30d grace) + 12-target `Hard Forget` + `memory_tombstones` |
| **Multi-Device Readiness** | None (local SQLite only) | `memory_sync_state` + `memory_sync_outbox` + `sync_version` / `device_id` metadata |
