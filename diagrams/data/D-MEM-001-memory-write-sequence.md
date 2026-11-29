---
id: D-MEM-001
title: Neural Memory Write Path, Deduplication, Conflict Resolution & Outbox Sequence
domain: data
type: sequence
status: verified
owner: data-engineer
related_docs:
  - docs/architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md
  - docs/architecture/decisions/ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md
  - docs/features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md
related_features:
  - F07-MEMORY
  - F06-CHAT
last_verified: 2026-11-29
---

# Neural Memory Write Path, Deduplication, Conflict Resolution & Outbox Sequence (`D-MEM-001`)

## Purpose
Illustrates how conversational utterances and manual Vault entries flow through extraction, normalization, idempotency/deduplication checks, slot-conflict (`supersedes` / `contradicts`) resolution, single-transaction SQLite persistence, and rebuildable Outbox indexing.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant API as TS Routes (chat / memory-graph)
    participant Ingest as MemoryIngestionService (TS)
    participant Py as Python Sidecar (MemoryExtractor)
    participant NeuronSvc as NeuronService + Dedup (TS)
    participant DB as SQLite WAL (vrm.db)
    participant Idx as Semantic + Graph Indexers (TS)

    User->>API: Chat message or POST /api/v1/memory-graph/ingest
    API->>Ingest: ingest(userId, text, idempotencyKey, agentId)
    Ingest->>DB: Check memory_provenance(user_id, idempotency_key)
    alt Idempotent retry hit
        DB-->>Ingest: Existing neuron_id(s)
        Ingest-->>API: 200 OK (deduplicated=true, zero duplicate writes)
    else New ingestion
        opt Python Sidecar available
            Ingest->>Py: NDJSON memory_extract_request
            Py-->>Ingest: memory_extract_result (candidates[])
        end
        Note over Ingest: Fallback to deterministic TS extractor on timeout/offline
        loop Each candidate statement
            Ingest->>NeuronSvc: normalize + SHA-256 hash + slot resolution
            NeuronSvc->>DB: Lookup hash / near-duplicate / subject_key
            alt Exact or >=0.92 semantic duplicate
                NeuronSvc->>DB: Reinforce neuron + append provenance (200 OK)
            else Subject slot update or contradiction
                NeuronSvc->>DB: BEGIN IMMEDIATE TRANSACTION
                NeuronSvc->>DB: Mark old neuron 'superseded' (or keep active on 'contradicts')
                NeuronSvc->>DB: INSERT memory_neurons + provenance + version + synapse + outbox('pending')
                NeuronSvc->>DB: COMMIT
            else Brand-new knowledge unit
                NeuronSvc->>DB: BEGIN IMMEDIATE TRANSACTION
                NeuronSvc->>DB: INSERT memory_neurons + provenance + version + outbox('pending')
                NeuronSvc->>DB: COMMIT
            end
            NeuronSvc->>Idx: processOutbox(neuronId)
            alt Indexing succeeds
                Idx->>DB: UPSERT memory_embeddings + related synapses + outbox('completed')
            else Secondary index failure
                Idx->>DB: UPDATE memory_index_outbox SET status='failed', last_error=...
                Note over DB: Source neuron remains durable; Lexical search active immediately
            end
        end
        Ingest-->>API: 201 Created / 200 OK (neurons, synapses, outboxStatus)
    end
```

## Components
- **MemoryIngestionService**: Coordinates idempotency, Sidecar/local candidate extraction, and epistemic tagging (`user_stated` vs `inferred`).
- **NeuronService & MemoryDeduplicationService**: Enforces SHA-256 content normalization, near-duplicate reinforcement, `supersedes` / `contradicts` synapse generation, and ACID outbox writes.
- **SemanticIndexer & GraphIndexer**: Maintain rebuildable secondary embeddings and bounded entity-relationship edges; failures never roll back authoritative neuron persistence.
