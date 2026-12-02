---
id: MEM-P03-ERD
title: "P03 Entity-Relationship Diagrams — Local-First 13-Table & FTS5 Model"
domain: data
owner: data-architect
status: accepted
last_updated: 2026-12-02
---

# P03 Memory Engine Entity-Relationship Diagrams (Local-First)

> **Reconciled in AMEM-02**: Removed deferred Cloud Sync entities (`memory_sync_state`, `memory_sync_outbox`, `memory_restore_receipts`).

## 1. Tier A — Core Knowledge, Policies & Working Memory (`8` Physical Tables)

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
    memory_claims ||--o{ memory_claim_synapses : "source / target"
    users ||--o{ working_memory_entries : holds_ttl

    user_memory_profiles {
        text user_id PK
        int global_learning_enabled
        int global_memory_usage_enabled
        text sensitive_memory_policy
        int soft_forget_retention_days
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
        int needs_consolidation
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
        text privacy_classification
        text purge_after_at
    }
    memory_evidence {
        text id PK
        text claim_id FK
        text provenance_source
        text actor
        text stance
        text excerpt
    }
    memory_claim_versions {
        text id PK
        text claim_id FK
        int version_number
        text change_reason
    }
    memory_claim_synapses {
        text id PK
        text source_claim_id FK
        text target_claim_id FK
        text rel_type
    }
    working_memory_entries {
        text id PK
        text user_id FK
        text conversation_id
        text scope_kind
        text ttl_expires_at
    }
```

---

## 2. Tier B & Tier C — Operational Queues, Anti-Resurrection & Local Caches (`5` Physical + `1` FTS5 Virtual)

```mermaid
erDiagram
    users ||--o{ memory_learning_jobs : queues
    users ||--o{ memory_learning_events : audits
    users ||--o{ memory_tombstones : seals
    memory_claims ||--o{ memory_claim_index_outbox : schedules_index
    memory_claims ||--o| memory_claim_embeddings : embeds

    memory_learning_jobs {
        text id PK
        text user_id FK
        text idempotency_key UK
        text status
        int attempts
    }
    memory_learning_events {
        text id PK
        text user_id FK
        text event_type
        text summary
    }
    memory_claim_index_outbox {
        text id PK
        text claim_id FK
        text action
        text status
    }
    memory_tombstones {
        text id PK
        text user_id FK
        text claim_id
        text content_sha256
    }
    memory_claim_embeddings {
        text claim_id PK
        text user_id FK
        text model_id
        text content_hash
    }
```
