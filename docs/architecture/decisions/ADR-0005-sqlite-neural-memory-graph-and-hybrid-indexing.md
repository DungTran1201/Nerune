---
id: ADR-0005
title: "ADR-0005: SQLite Authoritative Neural Memory Graph, Hybrid Indexing, and Transactional Outbox"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-11-29
---

# ADR-0005: SQLite Authoritative Neural Memory Graph, Hybrid Indexing, and Transactional Outbox

## Status
Accepted (2026-11-29)

## Context
`YourCustomWaifu` is a desktop-first, local-first Electron Personal AI Companion (`AGENTS.md`, `ADR-0002`, `ADR-0004`). Prior to v0.5.0, user memories were stored in a single flat `memories` SQLite table (`category`, `content`, `confidence`, `source_type`) and retrieved primarily via lexical substring overlap (`companion-repository.ts`) plus transient Python `HashedBoWEmbeddingProvider` cosine scoring over the candidate batch (`services/ai-runtime/src/ycw_runtime/memory/retriever.py`).

Phase `P01` (`FEAT-007-NEURAL-REQ`) requires upgrading the companion to a **Neural Memory Graph** supporting typed `Neuron` and `Synapse` entities (8 relationship types), 15-stage lifecycle, epistemic separation (`candidate`, `inferred`, `user_stated`, `confirmed`), provenance & version history, hybrid lexical + semantic + bounded graph retrieval, idempotent writes, and crash-safe index recovery — while preserving 100% backward compatibility with `/api/v1/memories` and zero external daemon installation burden for desktop end users.

## Problem
How should the Neural Memory Graph store authoritative graph entities, vector embeddings, and secondary index state across the TypeScript Control Plane and Python AI Sidecar without introducing operational fragility, split-brain persistence, or mandatory external servers (Neo4j, Qdrant, Redis)?

## Options Considered

### Option A — External Polyglot Databases (SQLite + Qdrant + Neo4j + Redis)
- **Pros**: Native HNSW vector indexing and Cypher graph queries at million-node scale.
- **Cons**: Violates local-first desktop simplicity; requires bundling or installing three background database servers on Windows/macOS/Linux; introduces distributed two-phase commit failure modes and high idle RAM (>1 GB).

### Option B — Split Persistence Between TypeScript SQLite and Python Local Vector Store (Chroma/FAISS file)
- **Pros**: Leverages Python ML libraries directly on disk.
- **Cons**: Violates Global Invariant #4 (`ADR-0004`: Python Sidecar must remain stateless and never directly own persistent user storage); creates split-brain corruption on account deletion, backup/restore, or sidecar crash.

### Option C — Single Authoritative SQLite (`node:sqlite` WAL) + Rebuildable Secondary Index Tables + Transactional Outbox (Selected)
- **Pros**: Single ACID source of truth (`vrm.db`) owned exclusively by TypeScript Control Plane; `ON DELETE CASCADE` guarantees atomic user erasure; single-file backup/restore; deterministic L2-normalized vector storage (`memory_embeddings`) and adjacency indexes (`memory_synapses`) live in SQLite with in-process cosine + bounded BFS; Python Sidecar remains 100% stateless over NDJSON `v1.0`; `memory_index_outbox` tracks secondary indexing and enables deterministic `reconcile()` rebuilds.
- **Cons**: Brute-force/batched cosine similarity in SQLite/TS scales cleanly to ~10k–50k personal memories per user rather than tens of millions (well within personal desktop companion bounds, with clean `SemanticIndexer` interface if native `sqlite-vec` is adopted later).

## Decision
Adopt **Option C**:
1. **Authoritative Source of Truth**: Keep `node:sqlite` (`vrm.db`, WAL mode, `foreign_keys = ON`) in the TypeScript Control Plane as the sole persistent store.
2. **Additive Migration `004_neural_memory_graph`**: Add `memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, and `memory_index_outbox` without dropping or breaking the existing `memories` table. Backfill existing `memories` rows idempotently via `legacy_memory_id`.
3. **Bidirectional Legacy Sync**: `CompanionRepository` synchronizes legacy `/api/v1/memories` mutations with `NeuronService` so legacy callers and new `/api/v1/memory-graph/*` callers observe one unified state.
4. **Rebuildable Hybrid Indexers (`LexicalIndexer`, `SemanticIndexer`, `GraphIndexer`)**: Embeddings (`memory_embeddings`) and graph traversal (`memory_synapses`) are strictly secondary/derived capabilities. Every Neuron write records an outbox entry in `memory_index_outbox` within the same transaction; if embedding computation or graph linking fails, the Neuron remains durable, lexical search works immediately (read-after-write), and `MemoryConsistencyService.reconcile()` rebuilds missing/stale indexes from `memory_neurons`.

## Reasons
- Respects all desktop and sidecar security boundaries (`AGENTS.md`, `ADR-0004`).
- Zero external service dependencies; works offline and survives sidecar restarts.
- Atomic account deletion (`FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE`) and trivial local backup/restore.

## Consequences
- All graph traversal enforces hard bounds (`maxDepth <= 2`, `maxVisited <= 40`, cycle-safe `visited` set) to guarantee predictable desktop latency.
- `SemanticIndexer` computes deterministic 128-dimensional L2-normalized hashed token/character-ngram vectors in TypeScript (matching offline availability) and optionally accepts enriched embeddings/rankings from Python Sidecar when online.

## Risks & Mitigations
- **Risk**: Large personal vaults (>10,000 neurons) could slow linear vector scans.
  - **Mitigation**: Pre-filter active/scoped neurons via composite SQLite B-tree indexes (`idx_neurons_user_status_scope`) and cap candidate scan windows (`maxCandidates = 500`) ordered by importance and recency before cosine scoring.
- **Risk**: Partial failure during post-write relationship or embedding indexing.
  - **Mitigation**: `memory_index_outbox` records `pending` / `failed` status with error details and retry counter; `MemoryConsistencyService.reconcile()` deterministically reconstructs all embeddings and synapses.
