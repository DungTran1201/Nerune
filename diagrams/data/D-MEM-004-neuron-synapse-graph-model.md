---
id: D-MEM-004
title: Neural Memory Graph ERD & Outbox Recovery Model
domain: data
type: erd
status: verified
owner: data-engineer
related_docs:
  - docs/architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md
  - docs/data/database-design.md
  - docs/data/migrations.md
related_features:
  - F07-MEMORY
last_verified: 2026-11-29
---

# Neural Memory Graph ERD & Outbox Recovery Model (`D-MEM-004`)

## Purpose
Models the SQLite Migration `004_neural_memory_graph` schema (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`), legacy `memories` bridge, and cascade-delete ownership under `users(id)`.

## Diagram

```mermaid
erDiagram
    USERS ||--o{ MEMORIES : "owns legacy rows (CASCADE)"
    USERS ||--o{ MEMORY_NEURONS : "owns graph nodes (CASCADE)"
    MEMORIES |o--o| MEMORY_NEURONS : "synced via legacy_memory_id"
    MEMORY_NEURONS ||--o{ MEMORY_SYNAPSES : "source_neuron_id (CASCADE)"
    MEMORY_NEURONS ||--o{ MEMORY_SYNAPSES : "target_neuron_id (CASCADE)"
    MEMORY_NEURONS ||--o{ MEMORY_PROVENANCE : "records origin & idempotency (CASCADE)"
    MEMORY_NEURONS ||--o{ MEMORY_NEURON_VERSIONS : "audits content revisions (CASCADE)"
    MEMORY_NEURONS ||--o| MEMORY_EMBEDDINGS : "rebuildable 128d vector (CASCADE)"
    MEMORY_NEURONS ||--o{ MEMORY_INDEX_OUTBOX : "tracks index sync & retry (CASCADE)"

    MEMORY_NEURONS {
        text id PK
        text user_id FK
        text agent_id
        text legacy_memory_id UK
        text content
        text normalized_content
        text content_hash
        text summary
        text category
        text subject_key
        real confidence
        real importance
        text epistemic_status
        text lifecycle_status
        text privacy_classification
        int version
        int access_count
        text valid_from
        text valid_until
        text created_at
        text updated_at
    }

    MEMORY_SYNAPSES {
        text id PK
        text user_id FK
        text source_neuron_id FK
        text target_neuron_id FK
        text relationship_type
        text direction
        real weight
        real confidence
        text provenance_summary
        text lifecycle_status
        text created_at
        text updated_at
    }

    MEMORY_PROVENANCE {
        text id PK
        text user_id FK
        text neuron_id FK
        text source_kind
        text conversation_id
        text message_id
        text idempotency_key UK
        text actor
        text excerpt
        text created_at
    }

    MEMORY_NEURON_VERSIONS {
        text id PK
        text user_id FK
        text neuron_id FK
        int version
        text content
        real confidence
        text epistemic_status
        text lifecycle_status
        text change_reason
        text created_at
    }

    MEMORY_EMBEDDINGS {
        text neuron_id PK
        text user_id FK
        text model_name
        int dimensions
        text vector_json
        text content_hash
        text updated_at
    }

    MEMORY_INDEX_OUTBOX {
        text id PK
        text user_id FK
        text neuron_id FK
        text operation
        text status
        int attempts
        text last_error
        text created_at
        text updated_at
    }
```

## Components
- **Authoritative Tables**: `memory_neurons`, `memory_synapses`, `memory_provenance`, and `memory_neuron_versions` hold durable user knowledge and lineage.
- **Rebuildable & Recovery Tables**: `memory_embeddings` and `memory_index_outbox` allow `MemoryConsistencyService.reconcile()` to rebuild 100% of vectors and graph links if corrupted or interrupted.
