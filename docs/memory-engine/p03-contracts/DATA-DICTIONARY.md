---
id: MEM-P03-DATA-DICT
title: "P03 Data Dictionary — 13 Local-First Physical Tables & FTS5 Contract"
domain: data
owner: data-architect
status: accepted
last_updated: 2026-12-02
---

# P03 Data Dictionary (`13` Physical Tables + `1` FTS5 Virtual Table)

> **Reconciled in AMEM-02**: Removed deferred Cloud Sync tables/columns (`memory_sync_state`, `memory_sync_outbox`, `sync_version`), removed `soft_forgotten` from `trust_state`, standardized `privacy_classification` to `'public_profile' | 'standard' | 'sensitive' | 'restricted'`, removed `project_scoped` from `visibility_scope`, and consolidated `memory_provenance` into `memory_evidence`.

## Tier A — Core Knowledge, Policies & Working Memory (`8` Tables)

### 1. `user_memory_profiles`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `user_id` | `TEXT` | `PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` | Graph owner tenant ID |
| `global_learning_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (global_learning_enabled IN (0,1))` | Global master switch for async learning |
| `global_memory_usage_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (global_memory_usage_enabled IN (0,1))` | Global master switch for prompt & `memory_recall` usage |
| `sensitive_memory_policy` | `TEXT` | `NOT NULL DEFAULT 'redact' CHECK (sensitive_memory_policy IN ('block','redact','allow_with_consent'))` | PII/sensitive guardrail |
| `soft_forget_retention_days` | `INTEGER` | `NOT NULL DEFAULT 30 CHECK (soft_forget_retention_days BETWEEN 1 AND 365)` | Grace window before automatic purge |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

### 2. `agent_memory_policies`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Policy row UUID |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owner user ID |
| `agent_id` | `TEXT` | `NOT NULL REFERENCES agents(id) ON DELETE CASCADE` | Companion Agent ID |
| `memory_context_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (memory_context_enabled IN (0,1))` | Agent-level recall toggle |
| `memory_learning_enabled` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (memory_learning_enabled IN (0,1))` | Agent-level learning toggle |
| `default_visibility_scope` | `TEXT` | `NOT NULL DEFAULT 'user_global' CHECK (default_visibility_scope IN ('user_global','agent_scoped'))` | Default scope for claims learned via this agent |
| `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC (`UNIQUE(user_id, agent_id)`) |

### 3. `memory_topics`
| Column | SQLite Type | Constraints | Description |
|---|---|---|---|
| `id` | `TEXT` | `PRIMARY KEY` | Topic ID (`top_*`) |
| `user_id` | `TEXT` | `NOT NULL REFERENCES users(id) ON DELETE CASCADE` | Owner user ID |
| `canonical_key` | `TEXT` | `NOT NULL` | Normalized topic slug (`tech.python`, `identity.location`) |
| `label` | `TEXT` | `NOT NULL` | Human-readable Observatory heading |
| `domain_kind` | `TEXT` | `NOT NULL CHECK (domain_kind IN ('identity','preference','fact','habit','goal','constraint','relationship','skill_context','episode'))` | Canonical domain category |
| `needs_consolidation` | `INTEGER` | `NOT NULL DEFAULT 0 CHECK (needs_consolidation IN (0,1))` | Flags unkeyed legacy topics eligible for optional consolidation |
| `created_at` / `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 UTC (`UNIQUE(user_id, canonical_key)`) |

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
| `provenance_source` | `TEXT` | `NOT NULL CHECK (provenance_source IN ('user_direct','tool_or_document','model_generated','inferred_unverified'))` | Axis 1: Origin |
| `trust_state` | `TEXT` | `NOT NULL CHECK (trust_state IN ('unverified','corroborated','contested','retracted'))` | Axis 2: Epistemic trust |
| `lifecycle_state` | `TEXT` | `NOT NULL CHECK (lifecycle_state IN ('active','superseded','archived','soft_forgotten','purged'))` | Axis 3: Operational residency |
| `visibility_scope` | `TEXT` | `NOT NULL DEFAULT 'user_global' CHECK (visibility_scope IN ('user_global','agent_scoped','user_private'))` | Recall visibility boundary |
| `privacy_classification` | `TEXT` | `NOT NULL DEFAULT 'standard' CHECK (privacy_classification IN ('public_profile','standard','sensitive','restricted'))` | Sensitivity tier |
| `confidence` / `importance` / `salience_score` | `REAL` | `NOT NULL CHECK (BETWEEN 0.0 AND 1.0)` | Ranking metrics |
| `access_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Recall reinforcement counter |
| `valid_from` / `valid_until` / `purge_after_at` | `TEXT` | `NOT NULL` / `NULL` | Temporal validity & Soft-Forget 30d expiry |
| `legacy_neuron_id` | `TEXT` | `NULL UNIQUE` | 1:1 backlink from Migration `004` `memory_neurons.id` |
| `legacy_memory_id` | `TEXT` | `NULL UNIQUE` | Backlink from `002` `memories.id` |
| `last_accessed_at` / `created_at` / `updated_at` | `TEXT` | `NULL` / `NOT NULL` | Timestamps |

### 5. `memory_evidence` *(Consolidates legacy `memory_provenance`)*
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `claim_id TEXT NOT NULL FK ON DELETE CASCADE`, `conversation_id TEXT NULL`, `message_id TEXT NULL`, `agent_id TEXT NULL FK ON DELETE SET NULL`, `provenance_source TEXT NOT NULL`, `source_kind TEXT NOT NULL DEFAULT 'conversation'`, `actor TEXT NOT NULL DEFAULT 'user' CHECK (IN ('user','ai_extractor','system','migration'))`, `idempotency_key TEXT NULL`, `stance TEXT NOT NULL DEFAULT 'supports' CHECK (IN ('supports','contradicts'))`, `excerpt TEXT NOT NULL`, `trust_delta REAL NOT NULL DEFAULT 0.0`, `captured_at TEXT NOT NULL` *(with `UNIQUE(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`)*.

### 6. `memory_claim_versions`
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `claim_id TEXT NOT NULL FK ON DELETE CASCADE`, `version_number INTEGER NOT NULL`, `statement_snapshot TEXT NOT NULL`, `trust_state_snapshot TEXT NOT NULL`, `lifecycle_state_snapshot TEXT NOT NULL`, `change_reason TEXT NOT NULL`, `learning_event_id TEXT NULL`, `created_at TEXT NOT NULL`.

### 7. `memory_claim_synapses` *(Claim <-> Claim; additive alongside legacy `004` `memory_synapses`)*
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `source_claim_id TEXT NOT NULL FK ON DELETE CASCADE`, `target_claim_id TEXT NOT NULL FK ON DELETE CASCADE`, `rel_type TEXT NOT NULL CHECK (IN ('supports','contradicts','refines','temporal_next','co_occurs','depends_on'))`, `weight REAL NOT NULL CHECK (BETWEEN 0.0 AND 1.0)`, `evidence_count INTEGER NOT NULL DEFAULT 1`, `auto_generated INTEGER NOT NULL DEFAULT 1`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL` (`CHECK(source_claim_id <> target_claim_id)`, `UNIQUE(user_id, source_claim_id, target_claim_id, rel_type)`).

### 8. `working_memory_entries`
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `conversation_id TEXT NOT NULL`, `agent_id TEXT NULL FK ON DELETE SET NULL`, `scope_kind TEXT NOT NULL CHECK (IN ('session','task_24h'))`, `content TEXT NOT NULL`, `normalized_hash TEXT NOT NULL`, `salience_score REAL NOT NULL`, `ttl_expires_at TEXT NOT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.

---

## Tier B — Operational Queues, Audit & Local Anti-Resurrection (`4` Tables)

### 9. `memory_learning_jobs`
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `conversation_id TEXT NOT NULL`, `message_id TEXT NOT NULL`, `agent_id TEXT NULL FK ON DELETE SET NULL`, `provenance_source TEXT NOT NULL`, `payload_json TEXT NOT NULL`, `idempotency_key TEXT NOT NULL UNIQUE`, `status TEXT NOT NULL CHECK (IN ('pending','processing','completed','failed_retry','dead_letter','cancelled'))`, `attempts INTEGER NOT NULL DEFAULT 0`, `max_attempts INTEGER NOT NULL DEFAULT 3`, `locked_until TEXT NULL`, `next_retry_at TEXT NULL`, `last_error TEXT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.

### 10. `memory_learning_events`
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `job_id TEXT NULL`, `event_type TEXT NOT NULL`, `claim_id TEXT NULL`, `actor_kind TEXT NOT NULL CHECK (IN ('router','validator','user_governance','gc_worker','migration'))`, `provenance_source TEXT NULL`, `summary TEXT NOT NULL`, `redacted_at TEXT NULL`, `created_at TEXT NOT NULL`.

### 11. `memory_claim_index_outbox` *(Additive Claim outbox alongside legacy `004` `memory_index_outbox`)*
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `claim_id TEXT NOT NULL FK ON DELETE CASCADE`, `action TEXT NOT NULL CHECK (IN ('upsert_index','delete_index','rebuild_all'))`, `status TEXT NOT NULL CHECK (IN ('pending','processing','completed','failed'))`, `attempts INTEGER NOT NULL DEFAULT 0`, `last_error TEXT NULL`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.

### 12. `memory_tombstones` *(Hash-only local anti-resurrection)*
`id TEXT PK`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `claim_id TEXT NOT NULL`, `topic_canonical_key TEXT NULL`, `content_sha256 TEXT NOT NULL`, `reason_kind TEXT NOT NULL CHECK (IN ('hard_forget','soft_forget_expired','conversational_forget'))`, `hard_deleted_at TEXT NOT NULL` *(Zero plaintext columns; `UNIQUE(user_id, claim_id)` & index `(user_id, content_sha256)`).*

---

## Tier C — Rebuildable Local Derived Indexes (`1` Physical + `1` FTS5 Virtual)

### 13. `memory_claim_embeddings` *(Physical Cache)* + `memory_claims_fts` *(FTS5 Virtual Table)*
- `memory_claim_embeddings`: `claim_id TEXT PRIMARY KEY REFERENCES memory_claims(id) ON DELETE CASCADE`, `user_id TEXT NOT NULL FK ON DELETE CASCADE`, `model_id TEXT NOT NULL`, `dimensions INTEGER NOT NULL`, `embedding_json TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `updated_at TEXT NOT NULL`.
- `memory_claims_fts`: `CREATE VIRTUAL TABLE IF NOT EXISTS memory_claims_fts USING fts5(claim_id UNINDEXED, user_id UNINDEXED, topic_label, statement, subject_slot);` — deterministically rebuilt from active, non-forgotten `memory_claims` + `memory_topics`.
