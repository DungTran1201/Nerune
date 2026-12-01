---
id: MEM-P03-ERD
title: "P03 Entity-Relationship Diagrams — Durable Graph, Sync Control & Local Cache"
domain: data
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P03 Memory Engine Entity-Relationship Diagrams

## 1. Tier A — Durable Syncable User Knowledge Graph & Policies (`10` Tables)

```mermaid
erDiagram
    users ||--|| user_memory_profiles : owns
    users ||--o{ agent_memory_policies : configures
    agents ||--o{ agent_memory_policies : has_policy
    users ||--o{ memory_topics : owns
    memory_topics ||--o{ memory_claims : groups
    agents o|--o{ memory_claims : "learned_by_agent_id (SET NULL)"
    memory_claims ||--o{ memory_evidence : backed_by
    memory_claims ||--o{ memory_claim_versions : snapshots
    memory_claims ||--o{ memory_synapses : "source / target"
    users ||--o{ memory_tombstones : seals
    users ||--o{ memory_learning_events : audits
    users ||--o{ memory_restore_receipts : logs

    user_memory_profiles {
        text user_id PK
        int global_learning_enabled
        int global_memory_usage_enabled
        text sensitive_memory_policy
        int soft_forget_retention_days
        int sync_version
    }
    agent_memory_policies {
        text id PK
        text user_id FK
        text agent_id FK
        int memory_context_enabled
        int memory_learning_enabled
        text default_visibility_scope
    }
    memory_topics {
        text id PK
        text user_id FK
        text canonical_key
        text domain_kind
    }
    memory_claims {
        text id PK
        text user_id FK
        text topic_id FK
        text learned_by_agent_id FK
        text provenance_source
        text trust_state
        text lifecycle_state
        text visibility_scope
        text purge_after_at
    }
    memory_evidence {
        text id PK
        text claim_id FK
        text provenance_source
        text excerpt
    }
    memory_claim_versions {
        text id PK
        text claim_id FK
        int version_number
        text change_reason
    }
    memory_synapses {
        text id PK
        text source_claim_id FK
        text target_claim_id FK
        text rel_type
    }
    memory_tombstones {
        text id PK
        text user_id FK
        text claim_id
        text content_hash_hmac
        text hmac_signature
    }
    memory_learning_events {
        text id PK
        text user_id FK
        text event_type
        text summary
    }
    memory_restore_receipts {
        text id PK
        text user_id FK
        text bundle_checksum_sha256
        int tombstoned_skipped
    }
```

---

## 2. Tier B & Tier C — Operational Queues, Sync Control & Local Ephemeral Caches (`6` Tables)

```mermaid
erDiagram
    users ||--o{ memory_learning_jobs : queues
    users ||--o{ memory_sync_state : tracks_device
    users ||--o{ memory_sync_outbox : replicates
    users ||--o{ memory_index_outbox : schedules_index
    users ||--o{ working_memory_entries : holds_ttl
    memory_claims ||--o| memory_embeddings : embeds

    memory_learning_jobs {
        text id PK
        text user_id FK
        text idempotency_key UK
        text status
        int attempts
    }
    memory_sync_state {
        text device_id PK
        text user_id FK
        text sync_mode
        int last_acked_sync_version
    }
    memory_sync_outbox {
        text id PK
        text user_id FK
        text op_kind
        int sync_version
        text status
    }
    memory_index_outbox {
        text id PK
        text claim_id
        text action
        text status
    }
    working_memory_entries {
        text id PK
        text user_id FK
        text conversation_id
        text scope_kind
        text ttl_expires_at
    }
    memory_embeddings {
        text claim_id PK
        text user_id FK
        text model_id
        text content_hash
    }
```
