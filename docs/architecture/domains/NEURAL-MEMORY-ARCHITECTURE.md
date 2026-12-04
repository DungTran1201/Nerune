---
id: ARCH-NEURAL-MEMORY
title: Neural Memory Graph System & Data Architecture
domain: architecture
owner: system-architect
status: approved
last_updated: 2026-11-29
---

# Neural Memory Graph System & Data Architecture (`ARCH-NEURAL-MEMORY`)

## 1. Architecture Overview & Responsibility Split

The Neural Memory Graph extends `YourCustomWaifu` while strictly preserving all desktop and sidecar invariants (`AGENTS.md`, [`ADR-0004`](../decisions/ADR-0004-hybrid-ts-python-ai-runtime.md), [`ADR-0005`](../decisions/ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md), [`ADR-0006`](../decisions/ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md)):

| Layer | Component | Responsibility | Forbidden Actions |
|---|---|---|---|
| **Workspace UI (`Vue 3`)** | `MemoryView.vue`, `NeuralGraphCanvas.vue`, `store.ts` | Vault List, interactive bounded SVG Neural Graph, search/filters, Neuron/Synapse/Provenance inspector, Confirm/Edit/Archive/Delete controls | Direct SQLite, Node `fs`, or Python process access |
| **TS Control Plane (`Electron Main`)** | `apps/desktop/electron/server/memory/*`, `memory-graph.routes.ts`, `companion-repository.ts` | SQLite WAL persistence (`vrm.db`), Migration `004`, user/agent scope isolation, deduplication, conflict/supersede transitions, `LexicalIndexer`, `SemanticIndexer`, `GraphIndexer`, Outbox reconciliation, `MemoryCapsule` compilation, backup/restore | Executing unconfirmed tools from memory text; exposing cross-user rows |
| **Python AI Sidecar (`services/ai-runtime`)** | `ycw_runtime/memory/{extractor.py,retriever.py,embeddings.py}` | Stateless candidate extraction (`memory_extract_request`), hybrid vector/lexical re-ranking (`memory_rank_request`), LangGraph prompt assembly | Opening `vrm.db`, caching user memories to disk, holding credentials |

---

## 2. Core Data Flows

### 2.1 Memory Write Path (`D-MEM-001`)
`Conversation / Manual Input → Extraction → Normalization → Entity & Slot Resolution → Deduplication & Conflict Check → SQLite Transaction (Neuron + Provenance + Version + Synapse + Outbox) → Secondary Indexing (Semantic + Graph) → Outbox Complete`

1. **Trigger**: User sends a chat message (`chat.routes.ts` when `memoryRetention !== false`) or submits a manual memory (`POST /api/v1/memories` or `POST /api/v1/memory-graph/neurons` or `POST /api/v1/memory-graph/ingest`).
2. **Extraction**: `MemoryIngestionService` invokes Python Sidecar `memory_extract_request` (with deterministic TS fallback if sidecar is unavailable) to extract atomic candidate statements with `category`, `subjectKey`, `topicTags`, `epistemicStatus`, `confidence`, and `importance`.
3. **Normalization & Deduplication**: Content is whitespace-normalized, stripped of control characters, and hashed (`SHA-256` `content_hash`). Exact or near-duplicate active neurons (`cosine >= 0.92` or identical normalized content within `(user_id, scope)`) reinforce the existing neuron (`access_count + 1`, `updated_at`, provenance appended) rather than creating duplicates. Retry with the same `idempotency_key` returns the already-recorded provenance result without side effects.
4. **Conflict & Supersede Resolution**: If an active neuron shares the same `(user_id, category, subject_key)` with divergent value:
   - Explicit user update (`user_stated` / `confirmed`) transitions the older neuron to `lifecycle_status = 'superseded'`, persists the new neuron, and links `new --[supersedes]--> old`.
   - Ambiguous or inferred disagreement preserves both active neurons and links `new --[contradicts]--> existing` for user inspection.
5. **Transactional Persistence & Outbox**: Inside a single SQLite transaction, `NeuronService` writes `memory_neurons`, `memory_provenance`, `memory_neuron_versions`, `memory_synapses`, and a `memory_index_outbox` record (`status = 'pending'`).
6. **Secondary Indexing**: `SemanticIndexer` writes the 128-d L2-normalized vector into `memory_embeddings` and `GraphIndexer` links shared-entity synapses (`related_to`, `supports`, `part_of`, `associated_with`), marking the outbox entry `'completed'` (or `'failed'` with `last_error` for background `reconcile()`).

### 2.2 Memory Read Path (`D-MEM-002`)
`User Query → Scope & Lifecycle Filter → Lexical Scoring + Semantic Cosine Scoring → Bounded Graph Expansion (<= 2 hops) → Multi-Factor Ranking → MemoryCapsule Compilation → LLM Provider`

1. **Candidate Pre-Filter**: Query `memory_neurons` where `user_id = ?`, `(agent_id IS NULL OR agent_id = ?)`, `lifecycle_status = 'active'`, `privacy_classification != 'restricted'`, and `(valid_until IS NULL OR valid_until > now)`.
2. **Hybrid Scoring**:
   - `lexicalScore`: Normalized token + bigram overlap against `content`, `summary`, and `subject_key`.
   - `semanticScore`: Cosine similarity between query 128-d vector and `memory_embeddings.vector_json` (gracefully degrades to `0` with weight redistribution if vector row is missing/corrupted).
   - `graphScore`: Bounded BFS (`maxDepth = 2`, `maxVisited = 40`, cycle-safe `visited` set) from top seed neurons across active synapses (`weight * confidence * hopDecay`), surfacing connected context (`supports`, `depends_on`, `part_of`, `related_to`) and flagging `contradicts`.
3. **Composite Ranking Formula**:
   $$\text{finalScore} = 0.32 \cdot \text{lexical} + 0.30 \cdot \text{semantic} + 0.16 \cdot \text{graph} + 0.12 \cdot \text{confidence} \cdot \text{epistemicWeight} + 0.06 \cdot \text{importance} + 0.04 \cdot \text{recency}$$
   where `epistemicWeight` is `1.0` (`confirmed`), `0.92` (`user_stated`), `0.70` (`inferred`), `0.55` (`candidate`).
4. **Capsule Compilation (`MemoryContextCompiler`)**: Deduplicates, annotates epistemic status (`[confirmed]`, `[user_stated]`, `[inferred - unverified]`), enforces `maxChars` token budget, sanitizes injection markers, and wraps output in `<memory_capsule trust="untrusted_data">`.

---

## 3. SQLite Relational Schema — Migration `004_neural_memory_graph` (`D-MEM-004`)

All tables enforce `FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE`:

1. **`memory_neurons`**:
   - `id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL`, `agent_id TEXT`, `legacy_memory_id TEXT UNIQUE`
   - `content TEXT NOT NULL`, `normalized_content TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `summary TEXT NOT NULL`
   - `content_type TEXT NOT NULL DEFAULT 'text'`, `category TEXT NOT NULL` (`identity`, `preference`, `fact`, `habit`, `goal`, `constraint`, `relationship`, `episode`, `skill_context`, `interaction`)
   - `subject_key TEXT`, `topic_tags_json TEXT NOT NULL DEFAULT '[]'`
   - `confidence REAL NOT NULL`, `importance REAL NOT NULL DEFAULT 0.6`
   - `epistemic_status TEXT NOT NULL` (`candidate`, `inferred`, `user_stated`, `confirmed`)
   - `lifecycle_status TEXT NOT NULL DEFAULT 'active'` (`active`, `superseded`, `archived`, `expired`, `deleted`)
   - `privacy_classification TEXT NOT NULL DEFAULT 'standard'` (`public_profile`, `standard`, `sensitive`, `restricted`)
   - `source_type TEXT NOT NULL`, `version INTEGER NOT NULL DEFAULT 1`, `access_count INTEGER NOT NULL DEFAULT 0`
   - `valid_from TEXT NOT NULL`, `valid_until TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`, `last_accessed_at TEXT`, `deleted_at TEXT`
   - Indexes: `idx_memory_neurons_user_lifecycle(user_id, lifecycle_status, agent_id)`, `idx_memory_neurons_user_hash(user_id, content_hash)`, `idx_memory_neurons_user_subject(user_id, category, subject_key)`.

2. **`memory_synapses`**:
   - `id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL`
   - `source_neuron_id TEXT NOT NULL REFERENCES memory_neurons(id) ON DELETE CASCADE`
   - `target_neuron_id TEXT NOT NULL REFERENCES memory_neurons(id) ON DELETE CASCADE`
   - `relationship_type TEXT NOT NULL` (`related_to`, `supports`, `contradicts`, `depends_on`, `derived_from`, `supersedes`, `part_of`, `associated_with`)
   - `direction TEXT NOT NULL DEFAULT 'directed'` (`directed`, `bidirectional`)
   - `weight REAL NOT NULL DEFAULT 0.7`, `confidence REAL NOT NULL DEFAULT 0.8`
   - `provenance_summary TEXT NOT NULL DEFAULT ''`, `lifecycle_status TEXT NOT NULL DEFAULT 'active'`
   - `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`
   - Constraint: `UNIQUE(user_id, source_neuron_id, target_neuron_id, relationship_type)` + check `source_neuron_id != target_neuron_id`.
   - Indexes: `idx_memory_synapses_source(user_id, source_neuron_id, lifecycle_status)`, `idx_memory_synapses_target(user_id, target_neuron_id, lifecycle_status)`.

3. **`memory_provenance`**:
   - `id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL`, `neuron_id TEXT NOT NULL REFERENCES memory_neurons(id) ON DELETE CASCADE`
   - `source_kind TEXT NOT NULL` (`conversation`, `manual_user`, `legacy_migration`, `import_restore`, `system_reconcile`)
   - `conversation_id TEXT`, `message_id TEXT`, `idempotency_key TEXT`, `actor TEXT NOT NULL`, `excerpt TEXT NOT NULL DEFAULT ''`, `created_at TEXT NOT NULL`
   - Unique idempotency index: `CREATE UNIQUE INDEX idx_memory_provenance_idem ON memory_provenance(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.

4. **`memory_neuron_versions`**:
   - `id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL`, `neuron_id TEXT NOT NULL REFERENCES memory_neurons(id) ON DELETE CASCADE`
   - `version INTEGER NOT NULL`, `content TEXT NOT NULL`, `confidence REAL NOT NULL`, `epistemic_status TEXT NOT NULL`, `lifecycle_status TEXT NOT NULL`, `change_reason TEXT NOT NULL`, `created_at TEXT NOT NULL`.

5. **`memory_embeddings`** (Rebuildable Secondary Index):
   - `neuron_id TEXT PRIMARY KEY REFERENCES memory_neurons(id) ON DELETE CASCADE`, `user_id TEXT NOT NULL`
   - `model_name TEXT NOT NULL`, `dimensions INTEGER NOT NULL`, `vector_json TEXT NOT NULL`, `content_hash TEXT NOT NULL`, `updated_at TEXT NOT NULL`.

6. **`memory_index_outbox`** (Reliability & Recovery Queue):
   - `id TEXT PRIMARY KEY`, `user_id TEXT NOT NULL`, `neuron_id TEXT NOT NULL REFERENCES memory_neurons(id) ON DELETE CASCADE`
   - `operation TEXT NOT NULL` (`upsert_index`, `delete_index`), `status TEXT NOT NULL` (`pending`, `completed`, `failed`)
   - `attempts INTEGER NOT NULL DEFAULT 0`, `last_error TEXT`, `created_at TEXT NOT NULL`, `updated_at TEXT NOT NULL`.

---

## 4. API & NDJSON Integration Contracts

### 4.1 Control Plane HTTP Endpoints (`/api/v1/memory-graph/*`)
All endpoints require authenticated user session (`requireAuth`) + CSRF verification on mutations:
- `GET /api/v1/memory-graph` — Filtered snapshot (`neurons`, `synapses`, `stats`, pagination `limit`/`offset`, `query`, `category`, `epistemicStatus`, `lifecycleStatus`, `agentId`).
- `GET /api/v1/memory-graph/neurons/:id` — Full Neuron detail including `provenance[]`, `versions[]`, and connected `synapses[]`.
- `POST /api/v1/memory-graph/neurons` — Create/deduplicate Neuron (`idempotencyKey` optional).
- `PATCH /api/v1/memory-graph/neurons/:id` — Update content, category, importance, confidence, privacy, epistemic confirmation, or lifecycle status (`archive`/`restore`).
- `DELETE /api/v1/memory-graph/neurons/:id` — Soft or hard delete (`?hard=true` purges row + cascades embeddings/synapses; default transitions `deleted` and removes active embeddings while keeping tombstone audit or purges per user choice).
- `POST /api/v1/memory-graph/synapses` / `DELETE /api/v1/memory-graph/synapses/:id` — Manage explicit relationships.
- `POST /api/v1/memory-graph/ingest` — Run conversational extraction + graph persistence (`conversationId`, `messageId`, `text`, `agentId`, `idempotencyKey`).
- `POST /api/v1/memory-graph/retrieve` — Execute hybrid retrieval + `MemoryCapsule` compilation with explainable `scoreBreakdown`.
- `POST /api/v1/memory-graph/reconcile` — Rebuild missing/stale embeddings and pending/failed outbox entries from `memory_neurons`.
- `GET /api/v1/memory-graph/export` & `POST /api/v1/memory-graph/import` — Portable user-scoped JSON backup and idempotent restore.
- `GET /api/v1/memory-graph/metrics` — Observability counters and latency telemetry (zero sensitive content).

### 4.2 Python Sidecar NDJSON `v1.0` Frames (`schemas/ai-runtime/neural-memory.schema.json`)
- `memory_extract_request` → `memory_extract_result`: Stateless extraction of candidate neurons and suggested relationships from a user utterance.
- `memory_rank_request` → `memory_rank_result`: Backward-compatible hybrid scoring frame enriched with optional graph/epistemic metadata.

---

## 5. Security, Privacy & Recovery Guarantees

1. **Strict Scope Isolation**: Every SQL statement binds `user_id = :authenticatedUserId` from the verified session token — client payloads can never override `user_id`. Agent-scoped neurons (`agent_id IS NOT NULL`) are isolated to that `agent_id` during chat recall while global user memories (`agent_id IS NULL`) apply across personas.
2. **Prompt-Injection Defense**: `MemoryContextCompiler` strips instruction-override patterns and encloses recalled facts inside `<memory_capsule trust="untrusted_data">`. `restricted` memories are excluded from automated LLM context compilation (`FR-MEM-104`, `UC-MEM-12`).
3. **Crash & Corruption Recovery**: Deleting `memory_embeddings` rows or failing sidecar indexing never loses user data; invoking `MemoryConsistencyService.reconcile()` (automatically run on server startup and exposed via API) deterministically regenerates 100% of secondary vector entries from `memory_neurons`.
