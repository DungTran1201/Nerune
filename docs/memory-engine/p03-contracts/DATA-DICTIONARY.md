---
id: MEM-P03-DATA-DICT
title: "P03 Data Dictionary — All 16 Physical Tables & Column Contracts"
domain: data
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P03 Data Dictionary (`16` Physical Tables Across 3 Tiers)

## Tier A — Durable Syncable Entities (`10` Tables)

### 1. `user_memory_profiles`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `user_id` | `TEXT` | `PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | Graph owner tenant ID |
| `global_learning_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (IN (0,1))` | Global master switch for async learning |
| `global_memory_usage_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (IN (0,1))` | Global master switch for prompt & `memory_recall` usage |
| `sensitive_memory_policy` | `TEXT` | `NOT NULL DEFAULT 'redact' CHECK (IN ('block','redact','allow_with_consent'))` | PII/sensitive guardrail |
| `soft_forget_retention_days` | `INTEGER` | `NOT NULL DEFAULT 30 CHECK (BETWEEN 1 AND 365)` | Grace window before automatic Hard Forget purge |
| `sync_version` | `INTEGER` | `NOT NULL DEFAULT 1` | Monotonic version for Cloud Sync |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 2. `agent_memory_policies`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Policy row UUID |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owner user ID |
| `agent_id` | `TEXT` | `NOT NULL REFERENCES agents(id) ON DELETE CASCADE` | Companion Agent ID |
| `memory_context_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (IN (0,1))` | Agent-level recall toggle |
| `memory_learning_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (IN (0,1))` | Agent-level learning toggle |
| `default_visibility_scope` | `TEXT` | `NOT NULL DEFAULT 'user_global' CHECK (IN ('user_global','agent_scoped','project_scoped'))` | Default scope for claims learned via this agent |
| `sync_version` | `INTEGER` | `NOT NULL DEFAULT 1` | Sync version |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC (`UNIQUE(user_id, agent_id)`) |

### 3. `memory_topics`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Topic ID (`top_*`) |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owner user ID |
| `canonical_key` | `TEXT` | `NOT NULL` | Normalized topic slug (`dietary.allergies`, `identity.location`) |
| `label` | `TEXT` | `NOT NULL` | Human-readable Observatory heading |
| `domain_kind` | `TEXT` | `NOT NULL CHECK (IN ('identity','preference','fact','habit','goal','constraint','relationship','skill_context','episode'))` | Canonical domain category |
| `sync_version` | `INTEGER` | `NOT NULL DEFAULT 1` | `UNIQUE(user_id, canonical_key)` |
| `created_at` / `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamps |

### 4. `memory_claims`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Claim ID (`clm_*`) |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Single user graph owner |
| `topic_id` | `TEXT` | `NOT NULL REFERENCES memory_topics(id) ON DELETE RESTRICT` | Parent Topic |
| `learned_by_agent_id` | `TEXT` | `NULL REFERENCES agents(id) ON DELETE SET NULL` | Attribution only (never partitions graph) |
| `statement` | `TEXT` | `NOT NULL` | Canonical claim text |
| `normalized_hash` | `TEXT` | `NOT NULL` | SHA-256 of normalized lowercase text |
| `subject_slot` | `TEXT` | `NULL` | Conflict/update slot key (e.g. `identity:location`) |
| `provenance_source` | `TEXT` | `NOT NULL CHECK (IN ('user_direct','tool_or_document','model_generated','inferred_unverified'))` | Axis 1: Origin |
| `trust_state` | `TEXT` | `NOT NULL CHECK (IN ('unverified','corroborated','contested','retracted','soft_forgotten'))` | Axis 2: Epistemic trust |
| `lifecycle_state` | `TEXT` | `NOT NULL CHECK (IN ('active','superseded','archived','soft_forgotten','purged'))` | Axis 3: Operational lifecycle |
| `visibility_scope` | `TEXT` | `NOT NULL DEFAULT 'user_global' CHECK (IN ('user_global','agent_scoped','project_scoped','user_private'))` | Recall visibility boundary |
| `privacy_classification` | `TEXT` | `NOT NULL DEFAULT 'personal' CHECK (IN ('public_profile','personal','sensitive','restricted'))` | Sensitivity tier |
| `confidence` / `importance` / `salience_score` | `REAL` | `NOT NULL DEFAULT 0.7 CHECK (BETWEEN 0.0 AND 1.0)` | Ranking metrics |
| `valid_from` / `valid_until` / `purge_after_at` | `TEXT` | `NULL` | Temporal validity & Soft-Forget 30d expiry |
| `legacy_neuron_id` | `TEXT` | `NULL` | Backlink from Migration `004` `memory_neurons.id` |
| `sync_version` / `created_at` / `updated_at` | `INTEGER` / `TEXT` | `NOT NULL` | Sync & audit timestamps |

### 5. `memory_evidence`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Evidence ID (`evd_*`) |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Tenant ID |
| `claim_id` | `TEXT` | `NOT NULL REFERENCES memory_claims(id) ON DELETE CASCADE` | Supported Claim |
| `conversation_id` / `message_id` | `TEXT` | `NULL` | Source chat turn links |
| `learned_by_agent_id` | `TEXT` | `NULL REFERENCES agents(id) ON DELETE SET NULL` | Attribution |
| `provenance_source` | `TEXT` | `NOT NULL CHECK (IN ('user_direct','tool_or_document','model_generated','inferred_unverified'))` | Immutable origin |
| `excerpt` | `TEXT` | `NOT NULL` | Grounded quote/excerpt (max 500 chars) |
| `trust_delta` | `REAL` | `NOT NULL DEFAULT 0.0` | Epistemic contribution weight |
| `sync_version` / `captured_at` | `INTEGER` / `TEXT` | `NOT NULL` | Sync & capture time |

### 6. `memory_claim_versions`
`id TEXT PK`, `user_id TEXT FK`, `claim_id TEXT FK ON DELETE CASCADE`, `version_number INTEGER`, `statement_snapshot TEXT`, `trust_state_snapshot TEXT`, `lifecycle_state_snapshot TEXT`, `change_reason TEXT`, `learning_event_id TEXT NULL`, `sync_version INTEGER`, `created_at TEXT`.

### 7. `memory_synapses`
`id TEXT PK`, `user_id TEXT FK`, `source_claim_id TEXT FK ON DELETE CASCADE`, `target_claim_id TEXT FK ON DELETE CASCADE`, `rel_type TEXT CHECK (IN ('supports','contradicts','refines','temporal_next','co_occurs'))`, `weight REAL CHECK (BETWEEN 0.0 AND 1.0)`, `evidence_count INTEGER DEFAULT 1`, `auto_generated INTEGER DEFAULT 1`, `sync_version INTEGER`, `created_at TEXT`, `updated_at TEXT`.

### 8. `memory_tombstones`
`id TEXT PK`, `user_id TEXT FK`, `claim_id TEXT NOT NULL`, `topic_canonical_key TEXT NULL`, `content_hash_hmac TEXT NOT NULL`, `hmac_signature TEXT NOT NULL`, `reason_kind TEXT CHECK (IN ('hard_forget','soft_forget_expired','conversational_forget'))`, `hard_deleted_at TEXT NOT NULL`, `sync_version INTEGER NOT NULL` *(Zero plaintext columns; unique `(user_id, claim_id)` & index `(user_id, content_hash_hmac)`).*

### 9. `memory_learning_events`
`id TEXT PK`, `user_id TEXT FK`, `job_id TEXT NULL`, `event_type TEXT CHECK (IN ('learned','reinforced','contested','retracted','superseded','discarded_noise','working_mem_updated','soft_forgot','hard_forgot','restored','blocked_untrusted_forget'))`, `claim_id TEXT NULL`, `actor_kind TEXT CHECK (IN ('router','validator','user_governance','gc_worker'))`, `provenance_source TEXT NULL`, `summary TEXT NOT NULL`, `redacted_at TEXT NULL`, `sync_version INTEGER`, `created_at TEXT`.

### 10. `memory_restore_receipts`
`id TEXT PK`, `user_id TEXT FK`, `operation_kind TEXT CHECK (IN ('export','restore'))`, `bundle_checksum_sha256 TEXT NOT NULL`, `hmac_verified INTEGER CHECK (IN (0,1))`, `claims_processed INTEGER`, `tombstoned_skipped INTEGER`, `sync_version INTEGER`, `executed_at TEXT`.

---

## Tier B — Operational & Sync Control (`4` Tables)

### 11. `memory_learning_jobs`
`id TEXT PK`, `user_id TEXT FK`, `conversation_id TEXT NOT NULL`, `message_id TEXT NOT NULL`, `agent_id TEXT NULL`, `provenance_source TEXT NOT NULL`, `payload_json TEXT NOT NULL`, `idempotency_key TEXT UNIQUE NOT NULL`, `status TEXT CHECK (IN ('pending','processing','completed','dead_letter','cancelled','purged'))`, `attempts INTEGER DEFAULT 0`, `max_attempts INTEGER DEFAULT 3`, `locked_until TEXT NULL`, `next_retry_at TEXT NULL`, `last_error TEXT NULL`, `created_at TEXT`, `updated_at TEXT`.

### 12. `memory_sync_state`
`device_id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE`, `sync_mode TEXT NOT NULL CHECK (IN ('phase_a_local_bridge','phase_b_cloud_auth'))`, `last_acked_sync_version INTEGER DEFAULT 0`, `last_pulled_sync_version INTEGER DEFAULT 0`, `last_sync_at TEXT NULL`.

### 13. `memory_sync_outbox`
`id TEXT PK`, `user_id TEXT FK`, `device_id TEXT NOT NULL`, `entity_type TEXT NOT NULL`, `entity_id TEXT NOT NULL`, `op_kind TEXT CHECK (IN ('upsert','tombstone','profile_patch'))`, `sync_version INTEGER NOT NULL`, `payload_json TEXT NOT NULL`, `status TEXT CHECK (IN ('queued','in_flight','acked','redacted_tombstoned','conflict_tombstoned'))`, `created_at TEXT`.

### 14. `memory_index_outbox`
`id TEXT PK`, `user_id TEXT FK`, `claim_id TEXT NOT NULL`, `action TEXT CHECK (IN ('upsert_index','delete_index','rebuild_all'))`, `status TEXT CHECK (IN ('pending','processing','completed','failed'))`, `attempts INTEGER DEFAULT 0`, `created_at TEXT`.

---

## Tier C — Device-Local Cache & Ephemeral (`2` Physical Tables + Derived FTS5)

### 15. `working_memory_entries`
`id TEXT PK`, `user_id TEXT FK`, `conversation_id TEXT NOT NULL`, `agent_id TEXT NULL`, `scope_kind TEXT CHECK (IN ('session','task_24h'))`, `content TEXT NOT NULL`, `salience_score REAL`, `ttl_expires_at TEXT NOT NULL`, `created_at TEXT NOT NULL`.

### 16. `memory_embeddings` *(+ Derived FTS5 Virtual Table `memory_claims_fts`)*
`claim_id TEXT PRIMARY KEY REFERENCES memory_claims(id) ON DELETE CASCADE`, `user_id TEXT FK`, `model_id TEXT NOT NULL`, `dimensions INTEGER NOT NULL`, `embedding_json TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `updated_at TEXT NOT NULL`.
*(Virtual FTS5 `memory_claims_fts(claim_id UNINDEXED, user_id UNINDEXED, topic_label, statement, subject_slot)` is deterministically derived & rebuilt from active claims on `admin/memory/reconcile`.)*
