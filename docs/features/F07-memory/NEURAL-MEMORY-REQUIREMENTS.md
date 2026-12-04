---
id: FEAT-007-NEURAL-REQ
title: "P01 Requirements Specification — Neural Memory Graph (F-MEM-01..F-MEM-06)"
domain: features
owner: business-analyst
status: approved
last_updated: 2026-11-29
---

# Neural Memory Graph — Product Scope & Requirements Specification (`FEAT-007-NEURAL-REQ`)

## 1. Product Analysis & Scope (`P01.1`)
- **Vision Alignment**: Upgrade YourCustomWaifu's flat SQLite memory list into an explainable, provider-independent, local-first **Neural Memory Graph** composed of typed **Neurons** (knowledge units) and **Synapses** (semantic/epistemic edges) while keeping 100% compatibility with existing `/api/v1/memories` CRUD and dual-window desktop invariants.
- **Target Users**: Privacy-conscious desktop users who interact across multiple sessions, agents, and LLM providers (`Gemini`, `OpenAI`, `Anthropic`) and expect their companion to remember evolving facts/preferences accurately without cloud lock-in or silent AI hallucination promotion.
- **Functional Boundaries**:
  - **In Scope**: Neuron & Synapse domain model, 15-stage memory lifecycle, epistemic separation (`candidate`, `inferred`, `user_stated`, `confirmed`), hybrid retrieval (lexical + vector + bounded graph), `MemoryCapsule` context compilation with prompt-injection delimiters, interactive Neural Graph Workspace UI, user/agent data isolation, and local export/backup.
  - **Out of Scope**: Multi-tenant cloud memory sync, external graph/vector database daemons requiring user installation, or autonomous tool execution triggered by memory content.

---

## 2. Neural Memory Model Specification (`P01.2`)

### 2.1. Neuron Specification
A **Neuron** represents one atomic, normalized, meaningful unit of user or companion context.

| Field | Type / Values | Requirement & Semantics |
|---|---|---|
| `id` | `string` (`nrn_<uuid>`) | Globally unique immutable Neuron identifier. |
| `legacyMemoryId` | `string \| null` | Optional 1:1 link to legacy `memories.id` for backward compatibility. |
| `userId` | `string` | Mandatory owner scope (`users.id`); cross-user access is strictly forbidden. |
| `agentId` | `string \| null` | `null` = user-global across agents; `<agentId>` = private to that companion profile. |
| `content` | `string` (1..2000 chars) | Human-readable knowledge statement. |
| `normalizedContent` | `string` | Lowercased, whitespace/punctuation-normalized form for deterministic matching. |
| `contentHash` | `string` (SHA-256) | Deterministic hash over `(userId, agentId, category, normalizedContent)` for exact deduplication. |
| `contentType` | `atomic_fact \| preference_rule \| episodic_note \| entity_profile` | Structural representation class. |
| `category` | `preference \| fact \| habit \| interaction \| goal \| relationship \| constraint` | Backward-compatible superset of legacy `MemoryItem.category`. |
| `epistemicStatus` | `candidate \| inferred \| user_stated \| confirmed` | **Strict Epistemic Rule**: `inferred` / `candidate` items are never silently promoted to `confirmed` without explicit user action or direct first-person user assertion (`user_stated`). |
| `lifecycleStatus` | `active \| superseded \| archived \| expired \| deleted` | Controls eligibility for active retrieval (`active` only by default). |
| `confidence` | `number` (`0.0`..`1.0`) | Extraction/source certainty (distinct from factual truth). |
| `importance` | `number` (`0.0`..`1.0`) | Salience weight influencing ranking and retention. |
| `reinforcementCount` | `integer` (`>= 1`) | Incremented idempotently when repeated evidence confirms the same Neuron. |
| `privacyClass` | `standard \| sensitive \| restricted` | `restricted` neurons are excluded from LLM prompts unless explicitly allowed by user policy. |
| `validFrom` / `validUntil` | `ISO-8601 \| null` | Temporal validity window (`validUntil < now` transitions neuron to `expired`). |
| `version` | `integer` (`>= 1`) | Incremented on content/status mutation with prior snapshot recorded in `memory_neuron_versions`. |
| `createdAt` / `updatedAt` / `lastAccessedAt` | `ISO-8601` | Audit & recency scoring timestamps. |
| `provenance` | `MemoryProvenance[]` | Source lineage (`manual_user`, `conversation_turn`, `legacy_migration`, `import`, `conversationId`, `messageId`, `idempotencyKey`). |

### 2.2. Synapse Specification
A **Synapse** represents a typed, weighted semantic or lifecycle relationship between two Neurons owned by the same `userId`.

| Field | Type / Values | Requirement & Semantics |
|---|---|---|
| `id` | `string` (`syn_<uuid>`) | Unique Synapse identifier. |
| `userId` / `agentId` | `string` / `string \| null` | Must match owner scope of both endpoint Neurons (cross-user synapses prohibited). |
| `sourceNeuronId` | `string` | Origin Neuron ID (`sourceNeuronId !== targetNeuronId`, self-loops rejected). |
| `targetNeuronId` | `string` | Destination Neuron ID. |
| `relationshipType` | `related_to \| supports \| contradicts \| depends_on \| derived_from \| supersedes \| part_of \| associated_with` | Distinct semantic & conflict behaviors (see table below). |
| `direction` | `directed \| bidirectional` | `related_to` & `associated_with` traverse bidirectionally; `supersedes`, `depends_on`, `derived_from`, `part_of` are strictly directed. |
| `weight` | `number` (`0.0`..`1.0`) | Edge strength used during graph expansion decay. |
| `confidence` | `number` (`0.0`..`1.0`) | Certainty of relationship assignment. |
| `provenance` | `string` | Explanation/origin (`lexical_entity_overlap`, `preference_update`, `contradiction_detector`, `manual_user`). |
| `lifecycleStatus` | `active \| weakened \| archived \| deleted` | Inactive/deleted synapses are skipped during active retrieval. |
| `createdAt` / `updatedAt` | `ISO-8601` | Creation and reinforcement timestamps. |

#### Relationship Type Semantics
- `related_to` / `associated_with`: Topical or co-occurring conceptual link (positive expansion boost `0.55x`).
- `supports`: Corroborating evidence reinforcing target neuron (`0.75x`).
- `part_of` / `depends_on` / `derived_from`: Structural composition or causal prerequisite (`0.65x`).
- `supersedes`: Newer neuron replaces outdated preference/fact; target neuron transitions to `lifecycleStatus = 'superseded'` (`0.0x` active expansion on superseded target unless historical inspection requested).
- `contradicts`: Explicit conflict between two active assertions; surfaces conflict metadata to `ContextCompilerService` without silently deleting user history.

---

## 3. 15-Stage Memory Lifecycle (`P01.3`)

1. **Extraction**: Parse user message / conversation turn into candidate knowledge statements (distinguishing `user_stated` first-person facts/preferences from `inferred` assistant hypotheses).
2. **Normalization**: Trim, collapse whitespace, canonicalize casing/punctuation, and strip control/prompt-injection markers.
3. **Entity & Topic Resolution**: Identify subject keys (e.g., `diet`, `beverage`, `programming_language`, `work_schedule`, `timezone`) to link related or competing neurons.
4. **Deduplication**: Compute `contentHash` + token Jaccard / vector cosine similarity (`>= 0.88`); idempotent `idempotencyKey` retries return existing Neuron without duplication.
5. **Validation**: Enforce length (`1..2000`), numeric bounds (`0..1`), scope ownership, and privacy classification rules.
6. **Confidence & Epistemic Assignment**: Assign initial `epistemicStatus` (`manual_user -> confirmed`, explicit user statement -> `user_stated`, heuristic/AI guess -> `inferred` or `candidate` capped at `confidence <= 0.70`).
7. **Persistence**: Write Neuron, Provenance, Version `1`, and Transactional Index Outbox entry atomically in SQLite.
8. **Relationship Creation**: Link to topical peers (`related_to` / `supports`) or prior conflicting/updated neurons (`contradicts` / `supersedes`).
9. **Hybrid Retrieval**: Combine lexical, semantic vector, and bounded 1–2 hop synapse expansion filtered by `userId`, `agentId`, `lifecycleStatus = 'active'`, and `privacyClass != 'restricted'`.
10. **Reinforcement**: Increment `reinforcementCount`, refresh `lastAccessedAt`, and strengthen supporting synapse weights upon recall or repeated confirmation.
11. **Update & Versioning**: User or superseding edits increment `version`, append immutable `memory_neuron_versions` snapshot, and queue re-indexing.
12. **Conflict Resolution**: When a new `user_stated` preference contradicts an older preference on the same subject slot, mark old neuron `superseded` and link `new --[supersedes]--> old`; when ambiguous, link `contradicts` for user review.
13. **Expiration**: Neurons with `validUntil < now` transition automatically to `expired` during lifecycle sweeps or read filtering.
14. **Archival**: Low-salience historical neurons can be archived (`lifecycleStatus = 'archived'`) — hidden from prompt injection but inspectable in UI.
15. **Deletion**: User delete removes/tombstones Neuron, cascades `memory_synapses`, `memory_embeddings`, and synced `memories` row immediately so deleted knowledge never re-enters prompts.

---

## 4. Core Use Cases (`P01.4`)

| Use Case ID | Scenario | Expected System Behavior |
|---|---|---|
| `UC-MEM-01` | User states new personal fact/preference ("I drink oat milk lattes every morning") | Extracted as `user_stated` Neuron (`category: preference`), provenance linked to `conversationId`/`messageId`, indexed in lexical + vector stores. |
| `UC-MEM-02` | User repeats an already stored fact | Deduplicator matches existing Neuron, increments `reinforcementCount` & `updatedAt`, creates zero duplicate Neurons. |
| `UC-MEM-03` | User changes preference ("I switched from coffee to matcha tea") | Creates new `preference` Neuron, marks conflicting beverage preference `superseded`, creates directed `supersedes` Synapse. |
| `UC-MEM-04` | User/turn introduces ambiguous contradiction | Retains both Neurons, creates `contradicts` Synapse, surfaces conflict note safely in UI & `MemoryCapsule`. |
| `UC-MEM-05` | New conversation requires prior context | Hybrid retrieval recalls top-K Neurons + 1-hop supporting neighbors within `maxChars` budget and injects `MemoryCapsule`. |
| `UC-MEM-06` | User switches provider (`Gemini` -> `OpenAI` / `Anthropic`) | Provider-independent `MemoryCapsule` is compiled identically from SQLite without re-ingesting or losing memories. |
| `UC-MEM-07` | User inspects related Neurons in Workspace | Neural Graph UI renders selected Neuron, connected Synapses, relationship types, provenance, confidence, and version history. |
| `UC-MEM-08` | User edits, confirms, or deletes a single Neuron | Edit bumps `version` + re-indexes; Confirm promotes `candidate/inferred -> confirmed`; Delete cascades synapses & embeddings immediately. |
| `UC-MEM-09` | User clears all memories (global or agent-scoped) | Confirmation-gated clear removes only targeted scope (`userId` + optional `agentId`) and purges associated indexes. |
| `UC-MEM-10` | Desktop application restarts | All Neurons, Synapses, Provenance, and Embeddings persist durably in SQLite WAL (`vrm.db`) and reload immediately. |
| `UC-MEM-11` | Neuron write succeeds in SQLite, but vector/graph indexing fails | Source Neuron remains committed; `memory_index_outbox` records failed/pending job; lexical fallback works immediately; `reconcile()` rebuilds missing index cleanly. |
| `UC-MEM-12` | Cross-user or cross-agent access attempt | Strict `userId` and `(agent_id IS NULL OR agent_id = activeAgentId)` predicates reject unauthorized read/update/delete (`404`/`403`). |

---

## 5. Non-Functional Requirements (`P01.5`)

| NFR ID | Attribute | Target & Verification Method |
|---|---|---|
| `NFR-MEM-01` | Local Retrieval Latency | Hybrid retrieval + `MemoryCapsule` compilation over 500 local neurons completes in `< 50 ms` P95 on local hardware (verified via P05 benchmark script). |
| `NFR-MEM-02` | Bounded Graph Cost | Graph traversal strictly caps `maxDepth <= 2` and `maxVisitedNodes <= 40` with cycle-safe `visited` set (`O(V + E)` bounded). |
| `NFR-MEM-03` | Storage Overhead | 1,000 neurons + 128-d quantized/JSON embeddings + synapses occupy `< 15 MB` in SQLite WAL. |
| `NFR-MEM-04` | Durability & Restart | SQLite `WAL` + `FOREIGN KEY` constraints preserve 100% of committed neurons/synapses across process restarts. |
| `NFR-MEM-05` | Degraded Fallback | Full read availability via TypeScript `LexicalIndexer` + `GraphIndexer` even when Python Sidecar or semantic vector index is offline/corrupted. |
| `NFR-MEM-06` | Privacy & Zero Cloud Leak | Zero background telemetry; `restricted` neurons never leave local SQLite; logs redact secrets and never dump raw sensitive vaults. |
| `NFR-MEM-07` | Prompt-Injection Immunity | `MemoryCapsule` wraps memories as untrusted quoted data records and strips instruction-hijack delimiters (`<system>`, `IGNORE PREVIOUS INSTRUCTIONS`, tool-call spoofing). |
| `NFR-MEM-08` | Provider Independence | `MemoryCapsule` schema contains zero provider-specific tokens and works identically across Gemini, OpenAI, and Anthropic. |

---

## 6. Functional Requirements & Traceability (`P01.6`)

| Req ID | Feature Slice | Summary | Planned Design / Code | Planned Verification |
|---|---|---|---|---|
| `FR-MEM-101` | `F-MEM-01` | Idempotent memory extraction, normalization, entity slot resolution & deduplication | `ADR-0006`, `ingestion.service.ts`, `extractor.py` | `neural-memory-foundation.spec.ts`, `neural-memory-e2e.spec.ts` |
| `FR-MEM-102` | `F-MEM-01` | Epistemic status enforcement (`inferred` never auto-promoted to `confirmed`) & provenance lineage | `domain.ts`, `repositories.ts` | `neural-memory-foundation.spec.ts` |
| `FR-MEM-103` | `F-MEM-02` | Typed directed/bidirectional Synapse creation, weight reinforcement, supersession & contradiction linking | `SynapseService`, `GraphIndexer` | `neural-memory-foundation.spec.ts`, `neural-memory-e2e.spec.ts` |
| `FR-MEM-104` | `F-MEM-03` | Explainable Hybrid Retrieval (lexical + semantic + bounded BFS graph + recency/importance/confidence) with index fallback | `ADR-0005`, `retrieval.service.ts`, `retriever.py` | `neural-memory-e2e.spec.ts`, `test_neural_memory_runtime.py` |
| `FR-MEM-105` | `F-MEM-04` | Provider-independent `MemoryCapsule` compiler with budget cap, conflict annotations & prompt-injection guard | `context-compiler.service.ts`, `context-composer.service.ts` | `neural-memory-e2e.spec.ts` |
| `FR-MEM-106` | `F-MEM-05` | Interactive Neural Graph Management UI (list + bounded graph canvas, filters, provenance/version inspector, edit/confirm/delete) | `MemoryView.vue`, `NeuralGraphCanvas.vue` | `memory-graph-ui.spec.ts` |
| `FR-MEM-107` | `F-MEM-06` | Backward-compatible dual sync with `/api/v1/memories`, live chat read/write integration, Outbox reconciliation & backup/restore | `database.ts` (Migration `004`), `memory-graph.routes.ts`, `chat.routes.ts` | `companion-memory.spec.ts`, `neural-memory-e2e.spec.ts` |

---

## 7. Glossary
- **Neuron**: Atomic, versioned knowledge node scoped to `(userId, agentId)` with explicit `epistemicStatus` and `lifecycleStatus`.
- **Synapse**: Typed, weighted edge connecting two Neurons (`supports`, `contradicts`, `supersedes`, `related_to`, etc.).
- **Epistemic Status**: Trust origin of a Neuron (`candidate`, `inferred`, `user_stated`, `confirmed`).
- **Memory Capsule**: Token-budgeted, provider-neutral, prompt-injection-guarded context payload compiled for an LLM turn.
- **Index Outbox**: Transactional SQLite table tracking pending/failed secondary embedding or graph index updates so source writes never lose consistency.

## Traceability & Cross-References
- **Feature Spec**: [`FEAT-007` (`docs/features/F07-memory/SPEC.md`)](SPEC.md)
- **System SRS**: [`REQ-SRS-001` (`docs/requirements/system/SRS.md`)](../../requirements/system/SRS.md)
- **Master Catalog**: [`DOC-TRACE-MASTER` (`docs/TRACEABILITY-INDEX.md`)](../../TRACEABILITY-INDEX.md)
