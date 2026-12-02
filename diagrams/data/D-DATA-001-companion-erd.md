---
id: D-DATA-001
title: "SQLite Companion & Autonomous Memory Engine ERD (Migration 005)"
domain: data
owner: data-architect
status: verified
last_updated: 2026-12-02
---

# SQLite Companion & Autonomous Memory Engine ERD (Migration 005)

> Authoritative local-first SQLite relational model (`vrm.db`, `node:sqlite` `DatabaseSync` in WAL mode) reflecting Migration `005` (`AMEM-03`..`AMEM-11`). Legacy tables (`memories`, `memory_neurons`, `memory_synapses`) remain backfilled/read-compatible while new reads and writes run on the `13` physical + `1` FTS5 Autonomous Memory tables.

```mermaid
erDiagram
    users ||--o{ agents : "owns"
    users ||--o{ conversations : "owns"
    users ||--|| user_memory_profiles : "configures"
    users ||--o{ agent_memory_policies : "configures"
    users ||--o{ memory_topics : "organizes"
    users ||--o{ memory_claims : "owns_graph"
    users ||--o{ working_memory_entries : "holds_short_term"
    users ||--o{ memory_learning_jobs : "queues"
    users ||--o{ memory_learning_events : "audits"
    users ||--o{ memory_claim_index_outbox : "indexes"
    users ||--o{ memory_tombstones : "blocks_resurrection"

    agents ||--o{ conversations : "participates_in"
    agents ||--|| agent_memory_policies : "overrides_usage_learning"
    agents ||--o{ memory_claims : "learned_by_set_null"
    conversations ||--o{ messages : "contains"
    conversations ||--o{ working_memory_entries : "scopes_session"

    memory_topics ||--o{ memory_claims : "groups_restrict"
    memory_claims ||--o{ memory_evidence : "supported_by"
    memory_claims ||--o{ memory_claim_versions : "tracks_history"
    memory_claims ||--o{ memory_claim_synapses : "links_from"
    memory_claims ||--o{ memory_claim_synapses : "links_to"
    memory_claims ||--o| memory_claim_embeddings : "caches_128d_vec"

    users {
        text id PK
        text email UK
        text display_name
    }

    agents {
        text id PK
        text user_id FK
        text name
        text preferred_provider
        text preferred_model
    }

    user_memory_profiles {
        text user_id PK
        integer global_learning_enabled
        integer global_memory_usage_enabled
        text sensitive_memory_policy
        integer soft_forget_retention_days
        text graph_preferences_json
    }

    agent_memory_policies {
        text id PK
        text user_id FK
        text agent_id FK
        integer memory_context_enabled
        integer memory_learning_enabled
    }

    memory_topics {
        text id PK
        text user_id FK
        text canonical_key
        text label
        text domain_kind
        integer needs_consolidation
    }

    memory_claims {
        text id PK
        text user_id FK
        text topic_id FK
        text learned_by_agent_id FK
        text statement
        text normalized_hash
        text subject_slot
        text provenance_source
        text trust_state
        text lifecycle_state
        text visibility_scope
        text privacy_classification
        real confidence
        real importance
        real salience_score
    }

    memory_evidence {
        text id PK
        text user_id FK
        text claim_id FK
        text conversation_id
        text message_id
        text provenance_source
        text stance
        text excerpt
    }

    memory_claim_versions {
        text id PK
        text user_id FK
        text claim_id FK
        integer version_number
        text statement_snapshot
        text trust_state_snapshot
        text lifecycle_state_snapshot
    }

    memory_claim_synapses {
        text id PK
        text user_id FK
        text source_claim_id FK
        text target_claim_id FK
        text rel_type
        real weight
    }

    working_memory_entries {
        text id PK
        text user_id FK
        text conversation_id
        text scope_kind
        text content
        text ttl_expires_at
    }

    memory_learning_jobs {
        text id PK
        text user_id FK
        text status
        integer attempts
        text idempotency_key
    }

    memory_learning_events {
        text id PK
        text user_id FK
        text event_type
        text claim_id
        text summary
        text redacted_at
    }

    memory_claim_index_outbox {
        text id PK
        text user_id FK
        text claim_id
        text action
        text status
    }

    memory_claim_embeddings {
        text id PK
        text user_id FK
        text claim_id FK
        text embedding_model
        text vector_json
    }

    memory_tombstones {
        text id PK
        text user_id FK
        text claim_id
        text content_sha256
        text reason_kind
    }
```

## Notes
- Single-writer ownership: only the Node.js/TypeScript Control Plane opens `vrm.db` via `node:sqlite`.
- `memory_claims_fts` is the FTS5 virtual table kept in sync for `lifecycle_state = 'active'` claims.
- Cloud sync tables (`memory_sync_state`, `memory_sync_outbox`) remain **DEFERRED**.
