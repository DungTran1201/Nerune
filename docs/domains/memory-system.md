---
id: DOM-MEMORY-SYSTEM
title: Autonomous Memory Engine — Internal Mechanisms & Data Flow
domain: architecture
owner: data-engineer
status: active
last_verified: 2026-12-07
---

# Autonomous Memory Engine — Internal Mechanisms

## Purpose
Explains **how** long-term memory works end-to-end (without duplicating source code) so engineers understand write/read flows, epistemic trust, forgetting, and crash recovery.

For full schemas and historical P00–P03 specifications, see [`docs/memory-engine/`](../memory-engine/README.md) and [`ADR-0007`](../architecture/decisions/ADR-0007-autonomous-memory-modular-monolith-boundaries.md)–[`ADR-0016`](../architecture/decisions/ADR-0016-multimodal-document-ingestion-and-grant-boundary.md).

## 1. When Is Memory Created? (Never Blocking Chat)
When a user sends a chat message, **durable long-term memory is not written inline on the hot path**:
1. The chat response streams immediately using already-committed claims plus short-term Working Memory.
2. Once the turn completes, `LearningJobScheduler.enqueueTurn()` persists a `chat_turn` job into `memory_learning_jobs` using an idempotency key (`turn:<messageId>`), unless global/agent learning is disabled or incognito mode is active.
3. A background drain loop calls the Python AI Sidecar (`MemoryAttentionRouter`) — or `local-attention-router.ts` as deterministic fallback — to classify the turn into: `discard` (greetings/noise), `working_memory` (bounded 24h TTL session notes), or `durable_changeset` (`MemoryChangeSetDTO` proposal).

## 2. Topics, Claims, Evidence & Versions
- **Topic (`memory_topics`):** Canonical thematic bucket (`domainKind` across 9 domains such as `identity`, `preference`, `constraint`, `goal`, `episode`).
- **Claim (`memory_claims`):** Single atomic statement bound to `user_id` (`ONE USER = ONE GRAPH`). Carries `learned_by_agent_id` for attribution and `visibility_scope` (`user_global`, `agent_scoped`, `user_private`) for cross-agent access.
- **Evidence (`memory_evidence`):** Immutable audit trail explaining *why* a claim exists (chat excerpt, document chunk, or Observatory user feedback).
- **Version (`memory_claim_versions`):** Append-only snapshots recording every edit, trust transition, soft-forget, or restore.

## 3. Epistemic Trust & Contradiction Handling
- **LLM Proposes — Control Plane Commits:** Python never writes SQLite directly. `ChangeSetValidator` (`changeset-validator.service.ts`) enforces length caps, strips/rejects prompt-injection control tags, redacts or blocks PII/credentials according to `sensitive_memory_policy`, checks `memory_tombstones`, and caps `trustState`: non-`user_direct` sources cannot self-promote to `corroborated` (they start as `unverified`).
- **Contradictions & Updates:** Conflicting claims are linked with `contradicts` or `refines` synapses (`memory_claim_synapses`) and surfaced as `conflictWarnings` in retrieved capsules so the companion does not silently erase user history.

## 4. Embeddings & FTS5-First Hybrid Retrieval
- **Where vectors are generated:** TypeScript `LocalIndexWorker` computes vectors inside the Control Plane via `EmbeddingProvider` (default `HashedNgramEmbeddingProvider`, model ID `ycw-hashed-ngram-128d-v1`, 128 dimensions) and stores `model_id` + `dimensions` in `memory_claim_embeddings`. Note that Python's `HashedBoWEmbeddingProvider` (`hashed-bow-128`) is a separate sidecar fallback and is not vector-compatible with TS hash vectors.
- **How retrieval avoids blind spots:** `AutonomousRetrievalService.retrieve()` runs **FTS5 BM25 first** (`searchFts(..., 120)`) and merges matched active claims with the top-500 active claims window before filtering by privacy (`restricted` / `user_private` never enter context), expiry, and `visibility_scope`.
- **Scoring & Graph Traversal:** Candidates are scored across lexical/BM25, vector cosine similarity (verifying `model_id` compatibility with a bounded 2,000-entry LRU `vectorCache`), recency, and trust weight, then expanded up to **2 hops** over `memory_claim_synapses` (`maxGraphVisited` bounded, cycle-safe). Output is wrapped in `<memory_capsule trust="untrusted_data">` so retrieved text cannot trigger tools or override system prompts.

## 5. Crash Recovery & Forgetting Controls
- **Crash recovery:** `memory_learning_jobs` uses lease timeouts (`locked_until`), `idempotency_key`, and exponential retries; on startup `LearningJobScheduler.start()` calls `reclaimExpiredLeases()`. Durable writes and `memory_claim_index_outbox` entries commit atomically inside SQLite `withImmediateTx`, and `LocalIndexWorker.reconcile()` rebuilds missing/mismatched FTS5 and embedding rows from `memory_claims`.
- **3-Tier User Governance:** Users cannot CRUD raw graph nodes (`410 Gone`, `ADR-0009`). Instead they supervise via:
  1. **Hide (`user_private`)** — excluded from all LLM prompts while retained for user inspection.
  2. **Soft Forget (30-day Trash)** — removes FTS5/vector indexes and schedules purge (`purge_after_at`), restorable within the grace window.
  3. **Hard Forget** — atomically purges claim, evidence, versions, synapses, FTS5, and embeddings (`withImmediateTx` + WAL checkpoint/vacuum) and writes a `memory_tombstones` SHA-256 record so backups/re-extractions cannot resurrect forgotten facts. (Note: `tombstone.repo.ts` currently persists `content_sha256` without HMAC signatures; cryptographic tombstone signing is planned prior to Phase B multi-device cloud sync.)

## Implementation Mapping
- **Control Plane Engine:** `apps/desktop/electron/server/memory/engine/` (`autonomous-retrieval.service.ts`, `changeset-validator.service.ts`, `learning-job-scheduler.service.ts`, `local-index-worker.service.ts`, `memory-governance.service.ts`)
- **Repositories & Indexers:** `apps/desktop/electron/server/memory/repos/`, `apps/desktop/electron/server/memory/indexers.ts`
- **Python Sidecar:** `services/ai-runtime/src/ycw_runtime/memory/` (`attention_router.py`, `document_ingestor.py`, `embeddings.py`)
- **Diagrams:** [`D-MEM-001`](../../diagrams/data/D-MEM-001-memory-write-sequence.md) through [`D-MEM-005`](../../diagrams/data/D-MEM-005-spatial-3d-observatory-interaction.md)
