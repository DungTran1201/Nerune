---
id: PLAN-AUTONOMOUS-MEMORY
title: "Autonomous Companion Memory Engine — Local-First Implementation Plan"
domain: planning
owner: principal-system-architect
status: draft
last_updated: 2026-12-02
---

# Implementation Plan: Autonomous Companion Memory Engine (Local-First SQLite)

> **Scope & Execution Mode**: **PLAN ONLY**. This document is the single authoritative implementation orchestrator for redesigning F07 into the **Autonomous Companion Memory Engine** using **Local-First SQLite (`vrm.db`)** exclusively. **Cloud Database / Multi-Device Sync** and **standalone Security Architecture Redesign** are explicitly **DEFERRED** (Section 24).
>
> **Checkout Discrepancy Notice**: At audit time (`2026-12-02`), the local workspace is checked out on `main` (`3d27e7029fab08ee2928e62d9d85d4db5361937f`), whereas Neural Memory Graph v0.5.0 (`P00–P05`) and Autonomous Redesign specifications (`P00–P03`) reside on `origin/feat/autonomous-memory-redesign` (`cb55b81e15b1c590034970691b68838c84b26369`). Per repository safety rules, all forensic audits of `cb55b81` were performed read-only via Git without switching branches or modifying runtime code.

---

## 1. Executive Summary

### Outcome and Scope
- **User Outcome**: Transform YourCustomWaifu's AI companion from a manual-CRUD memory vault into an autonomous, provider-independent learning system that distinguishes noise/small talk from transient Working Memory and durable long-term knowledge, tracks provenance and contradictions, learns naturally from conversation and user corrections without blocking chat streaming, and exposes a read-only Memory Observatory with safe forgetting controls.
- **In Scope**:
  - Reconciliation of `main` (`3d27e70`) and `origin/feat/autonomous-memory-redesign` (`cb55b81`), plus resolution of P00–P03 design contradictions.
  - Local-First SQLite (`node:sqlite` `DatabaseSync` WAL in `vrm.db`) target schema and Migration `005` (`004 -> 005` and fresh install).
  - TypeScript Control Plane sole-writer `ChangeSetValidator`, `MemoryGovernanceService`, `WorkingMemoryService`, `LearningJobScheduler`, and unified `HybridRetrievalService`.
  - Python AI Sidecar (`services/ai-runtime/`) `MemoryAttentionRouter` and structured Knowledge Extraction over NDJSON.
  - Non-blocking post-turn Agent Chatbot integration and `tool-executor.ts` (`memory_recall`) unification.
  - Read-Only 6-Area Memory Observatory UI (`MemoryView.vue`, Pinia `store.ts`).
- **Out of Scope (Explicitly Deferred)**:
  - Cloud Database, Cloud Memory Service, Cloud Sync Gateway, `memory_sync_state`, `memory_sync_outbox`, `sync_version`, device registration, Cloud auth, and remote sync APIs.
  - Standalone Security Audit/Threat Model redesign, Cloud Key Management, Cloud Encryption Architecture, and Cloud HMAC Tombstone sync infrastructure (existing security invariants in `AGENTS.md`, `database.ts`, `auth-service.ts`, `ToolExecutor`, and `<memory_capsule>` MUST be preserved).
  - Project management UI, Git UI, terminal/IDE features, or anime artwork in Chatspace.

### Multi-Role Engineering Synthesis
This plan was synthesized sequentially across 10 specialist governance lenses from `.agents/agents/` (no subagents were spawned; all perspectives were executed sequentially against observed codebase evidence):
1. **Principal System Architect**: Modular Monolith boundaries, Local-First SQLite authority, ADR reconciliation (`ADR-0005`..`ADR-0015`).
2. **Business Analyst**: 5-setting policy matrix, learning behaviors, acceptance criteria (`AC-MEM-*`).
3. **Data Engineer / Data Architect**: `node:sqlite` WAL realities, pruning Cloud tables from P03's 16-table blueprint, lossless `004 -> 005` mapping.
4. **AI Engineer**: Attention Router, LLM-backed structured extraction (replacing regex-only heuristics), Working Memory TTL, novelty/conflict resolution.
5. **Application Developer**: Breaking up monolithic `memory/services.ts`, unifying `ContextComposerService` and `ToolExecutor.memory_recall`.
6. **Electron Runtime Engineer**: Preserving Workspace/Stage independence, `before-quit` job draining, IPC boundary safety.
7. **Performance Engineer**: Eliminating synchronous pre-stream ingestion (`chat.routes.ts:329-346`) and duplicate Python candidate re-ranking (`agent_runner.py:165-173`).
8. **Test / QA Engineer**: Dual migration paths (fresh vs existing `vrm.db`), failure injection, idempotency, cross-provider parity, real benchmark gates.
9. **Technical Writer**: Synchronizing `docs/`, `schemas/`, `diagrams/catalog.yaml`, and `TRACEABILITY-INDEX.md`.
10. **Project Manager**: Re-sequenced `AMEM-01`..`AMEM-11` dependency graph with DoR/DoD and Phase Gates.

---

## 2. Product Vision

YourCustomWaifu implements **One User = One Logical Memory Graph** (`ADR-0008`) stored locally in `vrm.db`:
- **Unified User Ownership**: Durable knowledge belongs to `user_id`, not isolated per Agent persona. `learned_by_agent_id` records attribution (`ON DELETE SET NULL`), while `visibility_scope` (`user_global`, `agent_scoped`, `user_private`) controls recall sharing. Deleting an Agent never destroys user knowledge.
- **Autonomous Curation over Manual CRUD**: Users do not hand-author graph nodes or wire synapses (`ADR-0009`). Companions learn from conversations, distinguish small talk (`DISCARD`), session context (`WORKING MEMORY`), and durable facts (`DURABLE CLAIMS`), surface conflicts transparently, and accept corrections via natural language or Observatory feedback.
- **LLM Proposes, Control Plane Commits**: The Python AI Sidecar (`services/ai-runtime`) is stateless and has zero SQLite access. It proposes structured `MemoryChangeSet` payloads; the TypeScript Control Plane validates schema, policy, sensitivity, and injection boundaries before committing inside an ACID SQLite transaction.
- **Provider Independence**: Switching between Gemini, OpenAI, Anthropic, or local/custom adapters preserves identical recall and memory context via a unified `MemoryCapsule`.
- **Resilient & Observable**: Post-turn learning never blocks chat streaming; interrupted jobs recover cleanly on restart without duplicate claims; users inspect Topics, Claims, Evidence, Versions, Learning Activity, and Trash in a read-only Observatory.

---

## 3. Current Repository Baseline

### 3.1 Git & Branch Inventory (Inspected Read-Only `2026-12-02`)
| Item | Observed Value | Evidence / Notes |
|---|---|---|
| Remote Repository | `https://github.com/DungTran1201/YourCustomWaifu.git` | `git remote -v` |
| **Local Working Tree Branch** | `main` | `git status -sb` -> `## main...origin/main`, clean working tree |
| **Local `main` HEAD** | `3d27e7029fab08ee2928e62d9d85d4db5361937f` | v0.4.0 baseline; flat `memories` table only (`database.ts` Migrations 001–003) |
| **Target Branch (`origin/feat/autonomous-memory-redesign`)** | `cb55b81e15b1c590034970691b68838c84b26369` | Matches remote HEAD (`git ls-remote origin`); contains Memory v0.5.0 (`8865a76`) + Redesign P00–P03 (`cb0dc22`..`cb55b81`) |
| Other Remote Branches | `origin/feat/DEVOPS-001-docker-build-and-deploy` (`4ef6e54`), `origin/test/QA-001-security-benchmarks-and-release` (`8865a76`) | Observed via `git show-ref` |
| Local `vrm.db` Presence | **None found** in repo or `%APPDATA%`/`%LOCALAPPDATA%` | `.agents/rules/data/12-sqlite-and-schemas.md` prohibits committing `.db` files; live production row counts are **`UNKNOWN`** |

> **Critical Prerequisite (`AMEM-01`)**: Before implementing `AMEM-02+`, the repository maintainer must reconcile `main` (`3d27e70`) and `feat/autonomous-memory-redesign` (`cb55b81`) so implementation executes on the target branch containing Migration 004 and P00–P03 artifacts.

### 3.2 Runtime Stack & Tooling Verified
- **Desktop & Control Plane**: Electron + Vue 3 + Vite + Pinia (`apps/desktop`), TypeScript (`^5.7.3`), `vitest` (`^4.1.12`), **Node built-in `node:sqlite` (`DatabaseSync`)** with WAL mode (NOT `better-sqlite3`).
- **Contracts**: `@vrm/platform-contracts` (`packages/platform-contracts`), `@vrm/shared` (`packages/shared`), JSON Schemas (`schemas/ai-runtime/*.json`, `schemas/openapi/*.yaml`).
- **Python AI Sidecar**: `services/ai-runtime` (`ycw-ai-runtime`), Python `3.12`, `asyncio` + `stdin`/`stdout` NDJSON `v1.0`, `pydantic`, `langchain`, `langgraph`, `httpx`.
- **Governance & Scripts**: `pnpm validate:governance`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `py -3.12 -m pytest services/ai-runtime/tests -v`, `pnpm build`.

---

## 4. Existing Memory Implementation Audit (`cb55b81`)

### 4.1 SQLite Schema (`apps/desktop/electron/server/database.ts`)
- **Implemented Migrations**: `001_base_auth`, `002_companion_domain` (creates flat `memories` table), `003_conversation_manager`, `004_neural_memory_graph`.
- **Migration 004 Tables (`6` new tables + legacy `memories`)**:
  - `memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`.
  - Uses `PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;` (for file-backed DBs), `ON DELETE CASCADE` on `users(id)`, `ON DELETE SET NULL` on `agents(id)`.
  - `database.ts` lines 506–620 performs idempotent backfill from `memories` into `memory_neurons` via `legacy_memory_id`.
- **Gaps**: No `memory_topics`, `memory_claims`, `memory_evidence`, `working_memory_entries`, `memory_learning_jobs`, `memory_learning_events`, `user_memory_profiles`, `agent_memory_policies`, `memory_tombstones`, or `memory_claims_fts` (FTS5). No Migration `005` exists in code.

### 4.2 TypeScript Memory Engine (`apps/desktop/electron/server/memory/`)
| Module | Observed Role (`cb55b81`) | Cohesion & Architectural Findings |
|---|---|---|
| `domain.ts` (325 lines) | Categories, epistemic/lifecycle/privacy sets, `normalizeMemoryContent`, SHA-256 hash, `resolveSubjectSlot` regexes, `sanitizeForMemoryCapsule`. | Clean pure helpers, but `resolveSubjectSlot` relies on rigid English/Vietnamese regex patterns. |
| `repositories.ts` | `NeuronRepository`, `SynapseRepository`, `MemorySourceRepository`, `MemoryIndexRepository`, `MemoryOutboxRepository`. | Clean SQLite data-access layer; `listByUser` filters `agentId` via `(agent_id IS NULL OR agent_id = ?)` unless `strictAgentOnly`. |
| `indexers.ts` | `LexicalIndexer`, `SemanticIndexer` (128-d hashed BoW cosine), `GraphIndexer` (tag-overlap auto-edges + cycle-safe 2-hop BFS `expandNeighborhood`). | Embeddings are deterministic hashed BoW (`DEFAULT_EMBEDDING_MODEL`), not semantic dense embeddings; FTS5 is absent (full scan in JS over up to `1500` active neurons per query). |
| `services.ts` (**1,342 lines**) | Contains `MemoryValidationService`, `MemoryDeduplicationService`, `MemoryConsistencyService`, `SynapseService`, `NeuronService`, `MemoryLifecycleService`, and `NeuralMemoryFoundation`. | **Overloaded God Module**: too many domain services in one file; `NeuronService` directly mutates legacy `memories` (`syncLegacyTable = true`) and invokes `consistency.processOutboxEntry` synchronously after commit. |
| `ingestion.service.ts` | `MemoryIngestionService` + `extractMemoryCandidatesLocal` (11 regex rules). | Calls `runtimeGateway.extractMemories` (which in Python is ALSO regex-based!) and falls back to identical TS regexes; auto-links co-mentioned neurons via `associated_with`. |
| `retrieval.service.ts` | `HybridMemoryRetrievalService`: loads up to `1500` active neurons, computes lexical + 128-d cosine + 2-hop BFS, updates `access_count`/`last_accessed_at`, builds `MemoryCapsule`. | Effective for small graphs, but loads rows into JS memory; no Working Memory inclusion; ignores 5-setting matrix (uses only legacy `memoryRetention`). |
| `context-compiler.service.ts` | Formats `<memory_capsule trust="untrusted_data" provider_independent="true">`, strips breakout tags, adds `contradicts` warnings, enforces `maxChars`. | Solid security foundation to **KEEP** and extend for Claims + Working Memory. |

### 4.3 Chat Runtime, ToolExecutor & Gateways (`cb55b81`)
Forensic inspection revealed **four critical runtime defects** in `cb55b81`:
1. **Synchronous Chat Blocking (`chat.routes.ts:326-346`)**: `await deps.memoryIngestion.ingest(userId, { text: rawText, ... })` executes **before** `res.writeHead(200, "text/event-stream")` and before `executeChatTurn`. Memory extraction blocks Time-To-First-Token (TTFT), ignores the assistant's reply, and cannot process user corrections that span user+assistant context.
2. **Split Retrieval Funnel (`tool-executor.ts:183-204`)**: `memory_recall` calls `ctx.companionRepo.listMemories(ctx.userId, { query, limit })` (legacy `memories` SQL `LIKE` query), completely bypassing `HybridMemoryRetrievalService`, `restricted` privacy filtering, `valid_until` expiration checks, and `<memory_capsule>` prompt-injection sanitization.
3. **Redundant Candidate Ranking (`context-composer.service.ts:130-165` & `agent_runner.py:165-173`)**: `ContextComposerService` runs `hybridRetrieval.retrieve(...)` and embeds `<memory_capsule>` into `systemPrompt`, yet ALSO queries up to 50 flat `memories` into `candidateMemories`. Python `AgentRunner._node_prepare_context` then runs `MemoryRetriever.rank_and_compress` over `candidateMemories`, only for `compose_system_prompt` (`context.py:21-24`) to return `req.systemPrompt` immediately when `<memory_capsule` is present—wasting CPU on discarded work.
4. **Legacy Dual-Write Coupling (`companion-repository.ts`)**: Legacy `/api/v1/memories` CRUD routes and `CompanionRepository` dual-write to `memories` and `memory_neurons`, while `memory-graph.routes.ts` exposes unrestricted user CRUD (`POST/PATCH/DELETE /neurons`, `POST/DELETE /synapses`, `POST /import`, `POST /reconcile`).

### 4.4 Python AI Sidecar (`services/ai-runtime/src/ycw_runtime/`)
- `memory/extractor.py`: Stateless `MemoryExtractor` using `EXTRACTION_RULES` (11 regexes duplicating TS `ingestion.service.ts`). Zero LLM reasoning, zero small-talk/working-memory routing, zero novelty/contradiction proposal.
- `memory/retriever.py` & `embeddings.py`: `HashedBoWEmbeddingProvider` (128-d blake2b unigram + char-3gram). Useful as an offline/zero-dep fallback, insufficient for true semantic synonymy.
- `protocol/models.py` & `runtime/manager.py`: Supports NDJSON `v1.0` frames (`memory_rank_request`, `memory_extract_request`). Does **not** implement `memory_route_request` / `memory_route_result` from `schemas/ai-runtime/autonomous-memory.schema.json`.

### 4.5 Frontend (`apps/desktop/src/`)
- `MemoryView.vue` (1,601 lines) and `store.ts` implement full manual CRUD (`showAddModal`, `editingNeuronId`, `showLinkSynapseForm`, `confirmGraphNeuron`, `createGraphSynapse`, `deleteGraphSynapse`).
- `NeuralGraphCanvas.vue` (439 lines) renders concentric ring SVG layout for up to 60 nodes and color-codes categories/edges. Reusable as a read-only visualization foundation for Observatory Area 5.
- `DiagnosticsView.vue` displays `memoryRuntimeMetrics` (`/api/v1/memory-graph/metrics`). Reusable with updated metrics endpoints.

---

## 5. Phase Status Reconciliation (Stream A vs Stream B)

The repository contains two distinct P00–P05 streams that must NEVER be conflated:

| Stream | Artifact / Phase | Classification | Evidence & Notes |
|---|---|---|---|
| **Baseline** | `main` (`3d27e70`) | **Implemented & Verified** (v0.4.0) | Local checkout; flat `memories` table only (`001–003`). |
| **Stream A (v0.5.0)** | `P00`–`P05` Completion Reports (`docs/planning/P00..P05-COMPLETION-REPORT.md`), Migration `004`, `memory/*.ts`, `MemoryView.vue`, `benchmark-neural-memory.mjs` | **Implemented (on `cb55b81`), Unverified in this session** | Code & tests exist on `origin/feat/autonomous-memory-redesign` (`8865a76`/`cb55b81`). Not merged to `main`; not re-executed locally because checkout remained on `main`. |
| **Stream B (Redesign)** | `P00` Audit (`docs/memory-engine/p00-audit/*`) | **Designed Only (Needs Scope & Fact Sync)** | Good write-surface & legacy audit, but assumes `better-sqlite3` (in P03) and Cloud target. |
| **Stream B (Redesign)** | `P01` Requirements (`docs/memory-engine/p01-requirements/*`) | **Designed Only (Needs Cloud Scope Trim)** | Strong SRS, 5-setting matrix, tri-axis rules; includes Cloud sync/tombstone criteria (`AC-MEM-11/14/20` partial cloud refs). |
| **Stream B (Redesign)** | `P02` Architecture (`docs/memory-engine/p02-architecture/*`, `ADR-0007..0015`) | **Designed Only (Needs Conflict & Cloud Reconciliation)** | `ADR-0010` (Cloud-first) & parts of `ADR-0014` (Cloud sync tombstones) are **Deferred**; `ADR-0007..0009`, `0011..0013`, `0015` remain valid core architecture. |
| **Stream B (Redesign)** | `P03` Contracts (`docs/memory-engine/p03-contracts/*`, `autonomous-memory.schema.json`, `memory-observatory-api.yaml`) | **Designed Only (Contains Contradictions)** | Zero runtime implementation; Migration `005` does not exist in `database.ts`. Has 12 verified contradictions listed in Section 5.1. |
| **Stream B (Redesign)** | `P04`–`P12` (`AUTONOMOUS-MEMORY-WORK-ITEMS.md`) | **Not Started (Superseded by `AMEM-01..11`)** | Old P04–P12 backlog had dependency inversions and Cloud sync workstreams; replaced by `AMEM-01..11`. |
| **Deferred** | Cloud Database, Cloud Sync Gateway, Multi-Device Sync, Standalone Security Audit / Cloud KMS | **Deferred** | Excluded from current local-first implementation per scope decision. |

### 5.1 Mandatory Reconciliation of `P00–P03` Contradictions & Code/Diagram Drift

Every contradiction below **MUST** be resolved in `AMEM-02` before writing Migration `005` SQL or runtime code:

| # | Conflict Area | P00–P03 / Diagram Claim | Actual Code / Target Decision | Resolution in This Plan |
|---|---|---|---|---|
| **C-01** | **SQLite Driver** | `DATABASE-DESIGN.md` specifies `better-sqlite3` pragmas. | `database.ts` uses Node built-in `node:sqlite` (`DatabaseSync`). | Standardize all docs & pragmas on `node:sqlite` (`DatabaseSync`) with `WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`. |
| **C-02** | **16-Table Cloud Coupling** | `DATABASE-DESIGN.md` / `MEMORY-ERD.md` mandate 16 physical tables including `memory_sync_state`, `memory_sync_outbox`, `sync_version` everywhere. | Cloud DB & Sync are **DEFERRED**. | Remove `memory_sync_state`, `memory_sync_outbox`, and `sync_version` columns from Migration `005`. Reduce to **13 physical tables + 1 FTS5 virtual table** (Section 9). |
| **C-03** | **HMAC Tombstones & KMS** | `ADR-0014` & `AUTHORIZATION-MATRIX.md` mandate OS Keychain HMAC keys & Cloud sync tombstones. | Standalone Security/KMS Enhancement is **DEFERRED**. | Retain local `memory_tombstones` storing `(user_id, claim_id, content_sha256, reason_kind, hard_deleted_at)` without new Cloud KMS/HMAC signing redesign, purely to block stale local JSON restore resurrection. |
| **C-04** | **Mechanical Topic Grouping** | `MIGRATION-PLAN.md` groups Topics via `COALESCE(subject_key, category)`. | Collapses unrelated unkeyed facts into one giant `"fact"` Topic. | Use deterministic slot-to-topic normalization when `subject_key` exists; for null `subject_key`, derive slug from `topic_tags` or isolated `legacy.topic.<hash>` flagged `needs_consolidation = 1`. Never lump unrelated facts into `"fact"`. |
| **C-05** | **1:1 Neuron->Claim vs Multi-Claim** | `MIGRATION-PLAN.md` enforces strict 1:1 count equality (`memory_neurons == memory_claims`). | Compound legacy neurons may hold multiple facts; LLM splitting inside SQL migration TX is unsafe. | Execute deterministic **1:1 lossless migration** in Migration `005` TX (`legacy_neuron_id` preserved). Run optional post-migration async consolidation job outside migration TX to split compound claims with full provenance/version links. |
| **C-06** | **Synapse Endpoints & Legacy Remap** | `MIGRATION-PLAN.md` ambiguously coerces `derived_from/part_of/related_to -> refines \| co_occurs` and drops `depends_on`. | `memory_synapses` connects `Claim <-> Claim` (Topics group Claims via `topic_id`). | Standardize `memory_synapses` on `Claim <-> Claim`; map legacy edges deterministically: `supersedes -> temporal_next`, `contradicts -> contradicts`, `supports -> supports`, `derived_from/part_of -> refines`, `related_to/associated_with/depends_on -> co_occurs` (or preserve `depends_on`). |
| **C-07** | **Axis State Overlap (`soft_forgotten`)** | `DATA-DICTIONARY.md` puts `soft_forgotten` in BOTH `trust_state` and `lifecycle_state`. | Violates orthogonal Tri-Axis separation (`ADR-0011`). | Keep `trust_state` purely epistemic (`unverified | corroborated | contested | retracted`) and `lifecycle_state` purely operational (`active | superseded | archived | soft_forgotten | purged`). |
| **C-08** | **`privacy_classification` Drift** | `004` & `neural-memory.ts` use `'standard'`; P03 `DATA-DICTIONARY.md` uses `'personal'`; `memory-observatory-api.yaml` omits it on `ClaimSummary`. | Causes runtime CHECK & schema validation errors. | Standardize on `'public_profile' | 'standard' | 'sensitive' | 'restricted'` (matching existing `004` code) across SQLite, TS, Python, and OpenAPI `ClaimSummary`. |
| **C-09** | **Provenance vs Evidence** | `004` has `memory_provenance`; P03 replaces it with `memory_evidence`, moving `idempotency_key` only to `learning_jobs`. | Direct/restore paths also need idempotency & actor lineage. | Consolidate `memory_provenance` into `memory_evidence` (adding `actor`, `source_kind`, `idempotency_key` nullable unique per user) so no separate `memory_provenance` table is needed. |
| **C-10** | **FTS5 Physical vs Virtual** | `DATABASE-DESIGN.md` says "16 Physical Tables + FTS5" without defining trigger/outbox sync contract. | FTS5 is a virtual table backed by `node:sqlite` internal shadow tables. | Explicitly define `memory_claims_fts` as a **derived FTS5 virtual table** synchronized via `MemoryIndexOutbox` (and repairable via `reconcile`). |
| **C-11** | **NDJSON `v1.0` vs `v1.1` & Field Drift** | `NDJSON-CONTRACTS.md` lists `topicProposals[]`, `claimOperations[]`, `sensitivityHint`; `autonomous-memory.schema.json` uses `claimOps`, `synapseOps`; `protocol-envelope.schema.json` has `const: "1.0"` without `memory_route_*`. | Envelope + schema mismatch blocks runtime validation. | Unify on `autonomous-memory.schema.json` (`claimOps`, `synapseOps`), add `memory_route_request` / `memory_route_result` to `protocol-envelope.schema.json` (additive `1.0` or negotiated `1.1` capability), and update `NDJSON-CONTRACTS.md`. |
| **C-12** | **Diagram vs Code Drift (`D-DATA-002`)** | `D-DATA-002-memory-data-flow.md` still depicts v0.4.0 flat `memories` -> `MemoryRetriever` flow. | `cb55b81` already uses `HybridMemoryRetrievalService` + `MemoryContextCompiler`. | Update `D-DATA-002`, `D-DATA-001`, `D-MEM-001..004`, and `diagrams/catalog.yaml` as part of `AMEM-02` & `AMEM-11`. |

---

## 6. Current vs Target Architecture

### 6.1 Current Memory Architecture (`cb55b81` As-Built)
```mermaid
flowchart LR
    User["User Chat Turn"] --> ChatR["chat.routes.ts"]
    ChatR -->|"1. Sync Pre-Stream Blocking Ingest"| Ingest["MemoryIngestionService (Regex)"]
    Ingest -->|"Dual-Write"| DB[("SQLite vrm.db: memories + memory_neurons")]
    ChatR -->|"2. Context Assembly"| CC["ContextComposerService"]
    CC -->|"Hybrid Recall"| Ret["HybridMemoryRetrievalService"]
    CC -->|"Legacy 50 Rows"| DB
    ChatR -->|"3. NDJSON v1.0"| Py["Python Sidecar (AgentRunner + Regex Extractor)"]
    Tool["ToolExecutor.memory_recall"] -->|"BYPASS: Direct SQL LIKE on memories"| DB
    UI["MemoryView.vue"] -->|"Direct Neuron/Synapse CRUD"| DB
```

### 6.2 Target Local-First Memory Architecture
```mermaid
flowchart TB
    subgraph Electron ["Electron Main & Renderers (Zero Direct SQLite/Node Access)"]
        ChatUI["Workspace Chat UI"]
        ObsUI["Memory Observatory UI (Read-Only + Policy/Forget Controls)"]
        Stage["Avatar Stage Window (Independent Lifecycle)"]
    end

    subgraph TS ["TypeScript Control Plane (Sole SQLite Owner)"]
        ChatR["chat.routes.ts (Non-Blocking)"]
        ObsR["memory-observatory.routes.ts + Legacy 410 Stubs"]
        CC["ContextComposerService"]
        Tool["ToolExecutor (memory_recall)"]
        UnifiedRet["HybridRetrievalService + MemoryContextCompiler"]
        WM["WorkingMemoryService (TTL)"]
        Sched["LearningJobScheduler (SQLite Queue)"]
        Val["ChangeSetValidator (Sole Durable Gate)"]
        Gov["MemoryGovernanceService (Hide / Soft / Hard Forget)"]
    end

    SQLite[("Local SQLite WAL vrm.db (12 Tables + FTS5)")]
    Py["Python AI Sidecar (Stateless NDJSON)\nMemoryAttentionRouter + LLM Structured Extractor"]

    ChatUI --> ChatR
    ObsUI --> ObsR
    ChatR -->|"Pre-Turn: Fast Read <=50ms"| CC
    CC --> UnifiedRet
    Tool --> UnifiedRet
    UnifiedRet --> SQLite
    UnifiedRet --> WM --> SQLite
    ChatR -->|"Post-Turn: Enqueue Async Job (0ms Hot-Path)"| Sched
    Sched <-->|"NDJSON memory_route_request / result"| Py
    Sched --> Val --> SQLite
    ObsR --> Gov --> SQLite
```

---

## 7. Product Requirements

### 7.1 Functional Requirements Summary (Local-First Scope)
- **5-Setting Learning & Usage Matrix (`ADR-0013`)**:
  - User Global (`user_memory_profiles`): `globalLearningEnabled` (bool), `globalMemoryUsageEnabled` (bool), `sensitiveMemoryPolicy` (`block | redact | allow_with_consent`), `softForgetRetentionDays` (int, default `30`).
  - Agent Policy (`agent_memory_policies`): `memoryContextEnabled` (bool), `memoryLearningEnabled` (bool), `defaultVisibilityScope` (`user_global | agent_scoped`).
  - Effective Recall = `globalMemoryUsageEnabled && agent.memoryContextEnabled && !turn.incognito`.
  - Effective Learning = `globalLearningEnabled && agent.memoryLearningEnabled && !turn.incognito`.
- **Autonomous Learning & Attention Routing**: Distinguish `SMALL_TALK`/`NOISE` (discard), `EPHEMERAL_WORKING` (TTL Working Memory), `DURABLE_KNOWLEDGE` / `CORRECTION` / `CONFLICT` (`MemoryChangeSet`), and `FORGET_REQUEST` (`user_direct` guarded).
- **Knowledge Operations**: Create Topic, Create Claim, Expand Knowledge, Reinforce Knowledge, Merge Duplicate, Detect Contradiction, Supersede Outdated Info, Retract Incorrect Claim, Attach Evidence, Preserve Version, Consolidate Related Knowledge, Forget Knowledge (`Hide`, `Soft Forget` 30d, `Hard Forget`).
- **Unified Retrieval & `memory_recall`**: Both prompt assembly and `memory_recall` use `HybridRetrievalService`, enforcing the 5-setting matrix, visibility/lifecycle filters, TTL expiry, and `<memory_capsule trust="untrusted_data">`.
- **Read-Only Observatory**: 6 areas (Overview & Policy Matrix, Topics & Claims Explorer, Evidence & Version Inspector, Learning Activity & Working Memory, Read-Only Neural Graph, Trash & Verified Export/Restore). No manual node/claim/synapse CRUD.

### 7.2 Non-Functional Requirements & Benchmark Baseline
- **Existing Hardware Baseline (`cb55b81`, `AI-RUNTIME-TEST-AND-BENCHMARK-PLAN.md`)**: On i5-12400F / Node v24.18.0 (`node:sqlite` WAL) with 659 neurons and 2,366 synapses, hybrid retrieval averaged `15.696 ms` (`p95 = 17.487 ms`), neuron write `23.446 ms` avg. (Note: not re-run locally on `main` during this plan-only audit).
- **Target Local-First NFRs**:
  - Hot-path pre-stream memory extraction overhead: **`0 ms`** (moved to post-turn async queue).
  - Pre-turn retrieval + capsule compilation latency: validate against a reproducible benchmark on local hardware targeting **`p95 <= 50 ms`** at 2,000–5,000 claims (exact baseline re-measured in `AMEM-11`).
  - Crash & restart recovery: zero lost `pending`/`processing` learning jobs; idempotent retry produces zero duplicate claims.
  - Chat resilience: Sidecar crash or LLM extraction failure must **never** fail or stall chat streaming.

---

## 8. Target Domain Model

### 8.1 Core Domain Entities & Orthogonality
1. **Topic (`memory_topics`)**: Normalized subject/concept container (`id`, `user_id`, `canonical_key` e.g. `tech.python`, `identity.location`, `label`, `domain_kind`).
2. **Claim (`memory_claims`)**: Atomic proposition about a Topic (`statement`, `normalized_hash`, `subject_slot`, `confidence`, `importance`, `salience_score`, `learned_by_agent_id` nullable attribution, `visibility_scope`, `privacy_classification`, `valid_from`, `valid_until`, `purge_after_at`).
3. **Tri-Axis Epistemic & Lifecycle State (Reconciled)**:
   - **Axis 1 — `provenance_source`** (Immutable origin): `user_direct | tool_or_document | model_generated | inferred_unverified`.
   - **Axis 2 — `trust_state`** (Epistemic credibility): `unverified | corroborated | contested | retracted`.
   - **Axis 3 — `lifecycle_state`** (Operational residency): `active | superseded | archived | soft_forgotten | purged`.
4. **Evidence (`memory_evidence`)**: Immutable supporting/contradicting receipt (`claim_id`, `provenance_source`, `actor`, `conversation_id`, `message_id`, `idempotency_key`, `excerpt`, `stance: supports | contradicts`, `trust_delta`). Replaces `memory_provenance`.
5. **Claim Version (`memory_claim_versions`)**: Append-only revision snapshot (`version_number`, `statement_snapshot`, `trust_state_snapshot`, `lifecycle_state_snapshot`, `change_reason`, `learning_event_id`).
6. **Synapse (`memory_synapses`)**: Typed semantic/logical/temporal edge connecting **Claim <-> Claim** (`supports | contradicts | refines | temporal_next | co_occurs | depends_on`), with `weight`, `evidence_count`, `auto_generated`.
7. **Working Memory (`working_memory_entries`)**: Ephemeral session or 24h task context (`scope_kind: session | task_24h`, `ttl_expires_at`, `salience_score`), isolated from `memory_claims`.
8. **Learning Job & Event (`memory_learning_jobs`, `memory_learning_events`)**: Durable job queue state and observable audit log.

### 8.3 Knowledge Lifecycle (Tri-Axis Epistemic & Operational States)
```mermaid
stateDiagram-v2
    [*] --> active_unverified: "AI/Tool/Inferred Claim Committed"
    [*] --> active_corroborated: "User-Direct Claim Committed"

    active_unverified --> active_corroborated: "User corroborates or repeats directly"
    active_unverified --> active_contested: "Conflicting evidence detected"
    active_corroborated --> active_contested: "Ambiguous conflict arrives"
    active_corroborated --> superseded: "Replaced by newer user_direct slot claim"
    active_contested --> active_corroborated: "User resolves conflict in favor"
    active_contested --> retracted: "User rejects/corrects claim"

    active_unverified --> archived: "Consolidation demotes stale low-salience"
    active_corroborated --> archived: "Consolidation / temporal expiry"
    archived --> active_corroborated: "New evidence reinforces"

    active_unverified --> soft_forgotten: "User Soft Forget (30d grace)"
    active_corroborated --> soft_forgotten: "User Soft Forget / Conversational Forget"
    active_contested --> soft_forgotten: "User Soft Forget"
    soft_forgotten --> active_corroborated: "Restore within 30d grace"
    soft_forgotten --> purged: "30d expiry GC or Hard Forget"
    superseded --> purged: "Hard Forget"
    retracted --> purged: "Hard Forget"
    purged --> [*]: "Zero plaintext; local hash tombstone recorded"
```

### 8.4 Target Memory Data Model (Local-First SQLite ERD)
```mermaid
erDiagram
    users ||--|| user_memory_profiles : owns
    users ||--o{ agent_memory_policies : configures
    agents ||--o{ agent_memory_policies : scoped_policy
    users ||--o{ memory_topics : owns
    memory_topics ||--o{ memory_claims : groups
    agents o|--o{ memory_claims : "learned_by_agent_id (SET NULL)"
    memory_claims ||--o{ memory_evidence : backed_by
    memory_claims ||--o{ memory_claim_versions : snapshots
    memory_claims ||--o{ memory_synapses : "source_claim_id / target_claim_id"
    memory_claims ||--o| memory_embeddings : embeds
    memory_claims ||--o{ memory_index_outbox : indexes
    users ||--o{ working_memory_entries : holds_ttl
    users ||--o{ memory_learning_jobs : queues
    users ||--o{ memory_learning_events : audits
    users ||--o{ memory_tombstones : blocks_resurrection
```

---

## 9. SQLite Architecture (Local-First Only — 13 Physical Tables + 1 FTS5 Virtual Table)

### 9.1 Connection & Runtime Invariants
- Engine: **`node:sqlite` (`DatabaseSync`)** inside `apps/desktop/electron/server/database.ts`.
- Mandatory pragmas on every connection:
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA journal_mode = WAL;` (file-backed DBs)
  - `PRAGMA synchronous = NORMAL;`
  - `PRAGMA busy_timeout = 5000;`
- Exclusive Ownership: Python Sidecar never imports `sqlite3` or opens `vrm.db`.

### 9.2 Reconciled Table Inventory (Cloud Tables Pruned)

| Classification | Table | Justification & Ownership |
|---|---|---|
| **Core Required (8)** | `user_memory_profiles` | Global learning/usage toggles, `sensitive_memory_policy`, `soft_forget_retention_days`. |
| **Core Required** | `agent_memory_policies` | Per-agent `memory_context_enabled`, `memory_learning_enabled`, `default_visibility_scope`. |
| **Core Required** | `memory_topics` | Normalized knowledge subjects (`UNIQUE(user_id, canonical_key)`). |
| **Core Required** | `memory_claims` | Atomic propositions with Tri-Axis state, `visibility_scope`, `privacy_classification`, `subject_slot`, `legacy_neuron_id`. |
| **Core Required** | `memory_evidence` | Immutable evidence & provenance receipts (`conversation_id`, `message_id`, `idempotency_key`, `excerpt`, `stance`). Supersedes `memory_provenance`. |
| **Core Required** | `memory_claim_versions` | Historical snapshots across corrections, expansions, and retractions. |
| **Core Required** | `memory_claim_synapses` | Claim-to-Claim typed graph edges (`CHECK(source_claim_id <> target_claim_id)`). |
| **Core Required** | `working_memory_entries` | Ephemeral session/task memory with mandatory `ttl_expires_at`. |
| **Supporting / Operational (3)** | `memory_learning_jobs` | SQLite-backed async queue (`pending`, `processing`, `completed`, `failed_retry`, `dead_letter`, `cancelled`) with `idempotency_key` & lease `locked_until`. |
| **Supporting / Operational** | `memory_learning_events` | Observable learning & governance audit trail (Powers Observatory Area 4). |
| **Supporting / Operational** | `memory_claim_index_outbox` | Local transactional outbox driving FTS5 & embedding index updates + crash recovery. |
| **Rebuildable Derived (1 + 1 Virtual)** | `memory_claim_embeddings` | Cached vector JSON keyed by `(claim_id, model_id, content_hash)`; fully rebuildable via `reconcile`. |
| **Rebuildable Derived** | `memory_claims_fts` *(FTS5 Virtual)* | `CREATE VIRTUAL TABLE memory_claims_fts USING fts5(...)` indexing active, non-soft-forgotten claims (`topic_label`, `statement`, `subject_slot`). |
| **Optional Local Anti-Resurrection (1)** | `memory_tombstones` *(Hash-only)* | Stores `(id, user_id, claim_id, content_sha256, reason_kind, hard_deleted_at)` with zero plaintext so local JSON backup restores cannot resurrect Hard-Forgotten claims. Uses existing SHA-256 hashing; **no Cloud KMS/HMAC sync infrastructure**. |
| **Deferred / Dropped from 005** | `memory_sync_state`, `memory_sync_outbox`, `memory_restore_receipts` | Sync tables deferred to Future Roadmap. Restore audits record directly into existing `audit_logs` + `memory_learning_events`. |

**Total**: **13 physical tables + 1 derived FTS5 virtual table** (vs 16 Cloud-coupled tables in legacy P03).

### 9.3 Answering P03 Open Questions (Section 6.3 of Master Prompt)
1. **`node:sqlite` vs `better-sqlite3`**: Code uses `node:sqlite` (`DatabaseSync`). P03 docs must be corrected.
2. **Topics storage**: `memory_topics` is a first-class normalized table, not stuffed inside `memory_neurons`.
3. **Synapse endpoints**: `memory_synapses` connects **Claim <-> Claim** (`source_claim_id`, `target_claim_id`). Topics group Claims via `memory_claims.topic_id`.
4. **Provenance vs Evidence**: Merged into `memory_evidence` (storing `provenance_source`, `actor`, `conversation_id`, `message_id`, `idempotency_key`, `excerpt`, `stance`) rather than maintaining two overlapping tables.
5. **1 Legacy Neuron -> Multiple Claims**: Allowed ONLY as a **post-migration optional async consolidation step**, never inside the Migration `005` DDL/backfill transaction. Migration `005` itself executes a deterministic, lossless 1:1 migration.
6. **Legacy Synapse Remapping if Split**: Because Migration `005` is 1:1 (`legacy_neuron_id -> claim_id`), legacy synapses remap cleanly 1:1 without ambiguity. If post-migration consolidation later splits Claim `C0` into `C1, C2`, `C0` becomes `superseded` with `refines` edges to `C1, C2`, preserving original synapse links on `C0` or cloning explicit `co_occurs` edges deterministically.
7. **Legacy Versions**: Remap 1:1 via `legacy_neuron_id -> claim_id` into `memory_claim_versions`.
8. **Legacy Embeddings**: Rekey `neuron_id -> claim_id` when `model_id` and `content_hash` match; enqueue mismatch/missing rows into `memory_index_outbox` for clean local rebuild.
9. **FTS5**: Virtual table (`USING fts5`), not a physical user table; synchronized from `memory_index_outbox` and rebuildable from `memory_claims` + `memory_topics`.
10. **Local Outbox**: `memory_index_outbox` is the sole local indexing outbox; `memory_sync_outbox` is deferred.
11. **Soft vs Hard Forget (Local-Only)**: `Soft Forget` sets `lifecycle_state = 'soft_forgotten'`, `purge_after_at = now + 30d`, purges FTS5/vector rows immediately, and allows Trash restore. `Hard Forget` runs an atomic SQLite transaction wiping `memory_claims`, `memory_claim_versions`, `memory_evidence`, `memory_synapses`, orphan `memory_topics`, `memory_claims_fts`, `memory_embeddings`, matching `working_memory_entries`, redacts `memory_learning_events` summaries, purges pending `memory_learning_jobs` & `memory_index_outbox`, records hash-only `memory_tombstones`, and runs `PRAGMA wal_checkpoint(TRUNCATE)`.

---

## 10. Migration 005 (`004 -> 005` & Fresh Install)

### 10.1 Two Supported Installation Paths
- **Fresh Installation Path** (No existing `vrm.db`, as on this local environment): `initSchema(db)` runs `001 -> 002 -> 003 -> 004 -> 005` sequentially in `database.ts` (or initializes `005` cleanly with zero legacy rows to migrate).
- **Existing Database Upgrade Path** (User provides pre-existing `vrm.db` at version `4` or `< 4`): Because no production `vrm.db` exists in this repo (`row counts = UNKNOWN`), pre-flight audit diagnostics (`AMEM-03`) must inspect counts of `memories`, `memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, and `memory_index_outbox` before executing Migration `005`.

### 10.2 Deterministic `004 -> 005` Protocol
1. **Pre-Migration Quiesce & Online Backup**:
   - Pause background writers; execute `PRAGMA wal_checkpoint(TRUNCATE);`.
   - Create crash-safe snapshot using SQLite `VACUUM INTO '<dir>/vrm.db.pre-005.bak'` (never raw file copy while WAL is open), verify `PRAGMA integrity_check` on the backup.
2. **Atomic Schema Creation & Deterministic Mapping (`BEGIN IMMEDIATE`)**:
   - Create the 12 physical tables + `memory_claims_fts` virtual table.
   - **Policies**: Seed `user_memory_profiles` for all `users`; migrate `agents.behavior_preferences.memoryRetention === false` into `agent_memory_policies (memory_context_enabled=0, memory_learning_enabled=0)`.
   - **Topics**: Derive `canonical_key` deterministically:
     - If `memory_neurons.subject_key` is non-null -> normalize to `domain.slot` (e.g., `identity:location` -> `identity.location`).
     - If `subject_key` is null -> derive slug from top `topic_tags_json` (`topic.<category>.<tag1>_<tag2>`) or `legacy.<category>.<hash8>` flagged `needs_consolidation = 1`. **Never** group all null-key `fact` rows into one `"fact"` topic!
   - **Claims (`memory_neurons` non-deleted -> `memory_claims` 1:1)**:
     - `learned_by_agent_id = agent_id` (`ON DELETE SET NULL`).
     - `visibility_scope = agent_id ? 'agent_scoped' : 'user_global'`.
     - Map `epistemic_status`: `confirmed | user_stated` -> `(provenance_source='user_direct', trust_state='corroborated')`; `candidate | inferred` -> `(provenance_source='inferred_unverified', trust_state='unverified')`.
     - Map `lifecycle_status`: `active -> active`, `superseded -> superseded`, `archived -> archived`, `expired -> archived`.
     - Map unlinked `memories` rows (where `NOT EXISTS` in `memory_neurons.legacy_memory_id`), deduplicated by `(user_id, normalized_hash)`.
   - **Evidence, Versions, Synapses, Embeddings**:
     - `memory_provenance -> memory_evidence` (preserving `idempotency_key`, `conversation_id`, `message_id`, `excerpt`).
     - `memory_neuron_versions -> memory_claim_versions` (preserving version sequence).
     - `memory_synapses -> memory_synapses` (1:1 remap `source_neuron_id -> source_claim_id`, `target_neuron_id -> target_claim_id`; deterministic rel mapping).
     - `memory_embeddings` -> rekey `neuron_id -> claim_id`; enqueue active claims into `memory_index_outbox` for FTS5 population.
   - **Legacy Compatibility Read-Only Freeze**: Keep `memories` and `004` tables intact (read-only/frozen) during the transition phase until `AMEM-11` verifies zero regressions; record version `5` (`005_autonomous_memory_engine`) in `schema_migrations`.
3. **Post-Migration Validation (Inside TX before `COMMIT`)**:
   - `PRAGMA integrity_check;` === `"ok"`.
   - `PRAGMA foreign_key_check;` returns `0` rows.
   - Reconcile row counts: non-deleted `memory_neurons` + unlinked `memories` == migrated `memory_claims` (minus exact hash duplicates).
4. **Idempotency & Rollback**:
   - Any step uses deterministic ID mapping (`legacy_neuron_id` unique index) so re-running is safe; on exception, `ROLLBACK` + restore `vrm.db.pre-005.bak`.
   - **No LLM inside SQLite Migration**: AI-assisted splitting of compound legacy records is strictly a post-migration background proposal, never part of DDL/data migration.

---

## 11. Agent Memory Learning Pipeline

### 11.1 End-to-End Post-Turn Pipeline
```mermaid
flowchart TD
    Turn["Completed Chat Turn\n(userMsg + assistantMsg + provenance + agentId)"] --> Gate{"Effective Learning?\n(global && agent && !incognito)"}
    Gate -->|"No"| Skip["No Job Enqueued"]
    Gate -->|"Yes"| Enq["Enqueue memory_learning_jobs\n(idempotency_key = turn:msgId)"]
    Enq --> Worker["LearningJobScheduler Worker"]
    Worker -->|"NDJSON memory_route_request"| Router["Python MemoryAttentionRouter"]
    Router -->|"SMALL_TALK / NOISE"| Discard["Action: discard\n(Log counter event only)"]
    Router -->|"EPHEMERAL_WORKING"| WM["Action: working_memory\n(Upsert TTL <= 24h)"]
    Router -->|"FORGET_REQUEST"| FGuard{"provenance === user_direct?"}
    FGuard -->|"No"| FBlock["Block & Log Security Event"]
    FGuard -->|"Yes"| FPlan["Execute Governed Soft Forget"]
    Router -->|"DURABLE_KNOWLEDGE / CORRECTION / CONFLICT"| Ext["Structured Knowledge Extraction\n(Topics, Claims, Evidence, Synapses)"]
    Ext --> Nov["Novelty & Conflict Analysis"]
    Nov --> CS["MemoryChangeSet Proposal"]
    CS --> Val["TS ChangeSetValidator\n(Schema, Policy, Tombstone, Injection)"]
    Val --> TX["SQLite BEGIN IMMEDIATE TX\n(Topics, Claims, Evidence, Versions, Synapses, Outbox)"]
    TX --> Idx["Local Index Outbox\n(FTS5 + Embeddings)"]
```

### 11.2 Memory Write Sequence & ChangeSet Validation Flow
```mermaid
sequenceDiagram
    autonumber
    participant Chat as chat.routes.ts
    participant Sched as LearningJobScheduler
    participant Py as Python Sidecar (AttentionRouter)
    participant Val as TS ChangeSetValidator
    participant DB as SQLite WAL (vrm.db)
    participant Idx as LocalIndexWorker

    Chat->>Sched: Enqueue job post-stream (idempotency_key)
    Sched->>Py: NDJSON memory_route_request (provenanceSource, activeTopics)
    Py-->>Sched: memory_route_result (MemoryChangeSet proposal)
    Sched->>Val: validateAndCommit(userId, changeSet)
    Val->>Val: Check schema, user_id, sensitivePolicy, injection, Tombstones
    Val->>DB: BEGIN IMMEDIATE TX
    Val->>DB: Upsert memory_topics, memory_claims, memory_evidence, versions, synapses
    Val->>DB: Insert memory_learning_events + memory_index_outbox
    Val->>DB: COMMIT
    Sched->>Idx: Drain memory_index_outbox -> update FTS5 & embeddings
```

```mermaid
flowchart TD
    InCS["MemoryChangeSet Proposal"] --> V1{"Schema Valid &\nuserId == Job Owner?"}
    V1 -->|"No"| Rej["Reject & Log Validation Failure"]
    V1 -->|"Yes"| V2{"Evidence Excerpt Grounded\n& No Injection Escapes?"}
    V2 -->|"No"| Rej
    V2 -->|"Yes"| V3{"sensitiveMemoryPolicy\nAllows Storage?"}
    V3 -->|"block"| Rej
    V3 -->|"redact"| Scrub["Redact Sensitive Tokens"] --> V4
    V3 -->|"allow"| V4{"Matches memory_tombstones\n(content_sha256)?"}
    V4 -->|"Yes"| TombSkip["Suppress Resurrection (No-Op)"]
    V4 -->|"No"| V5{"Cap Trust by Provenance\n(tool/model != corroborated)"}
    V5 --> Commit["Atomic SQLite TX + Outbox"]
```

### 11.3 Concrete Learning Scenarios (Required Examples)
Tracing the 3-turn Python progression:
1. **Turn 1**: *"Tôi đang học Python."*
   - **Attention Router**: `DURABLE_KNOWLEDGE` (ephemeral check: ongoing skill acquisition, durable).
   - **Extraction**: Topic `skill.python` (`domain_kind: skill_context`), Claim `C1`: *"User is currently learning Python"* (`subject_slot: skill:python:proficiency`, `provenance_source: user_direct`, `trust_state: corroborated`).
   - **Action**: `CREATE` Topic + Claim `C1` + Evidence `E1` + Version `v1`.
2. **Turn 2**: *"Tôi đã sử dụng Python trong dự án MarketStreaming."*
   - **Attention Router**: `DURABLE_KNOWLEDGE` (adds concrete project experience, NOT identical to learning Python).
   - **Novelty Detection**: Lexical/semantic overlap on `Python` (~0.55 similarity), different `subject_slot` (`project:marketstreaming:stack`), zero contradiction with `C1`.
   - **Action**: `EXPAND` — Create Claim `C2`: *"User has used Python in the MarketStreaming project"* under Topic `skill.python` (or `project.marketstreaming`), link `C2 --[refines/supports]--> C1` via `memory_synapses`, attach `E2`. Both `C1` and `C2` remain `active`.
3. **Turn 3**: *"Tôi đã chuyển sang dùng Python chủ yếu cho Data Engineering."*
   - **Attention Router**: `CORRECTION` / state transition ("chuyển sang" = switched focus).
   - **Novelty Detection**: Matches Topic `skill.python`, conflicts/updates focus slot `skill:python:primary_use`.
   - **Action**: `SUPERSEDE` / `RETRACT` or `EXPAND` depending on whether `C1` ("learning") is still true vs an old focus ("web dev") — here, `C3`: *"User now uses Python primarily for Data Engineering"* creates `C3` (`corroborated`), links `C3 --[temporal_next]--> C1` (preserving `C1` or transitioning an earlier `primary_use` claim to `superseded`/`retracted`), appends `memory_claim_versions`, and avoids creating 3 duplicate "User likes Python" blobs or destructively overwriting `MarketStreaming`.

### 11.4 All 12 Learning Capabilities Defined
1. **Create Topic**: Deterministic `canonical_key` lookup/insert (`ON CONFLICT DO UPDATE` label).
2. **Create Claim**: New atomic claim + initial `v1` version + evidence + FTS/embedding outbox.
3. **Expand Knowledge**: Add complementary claim under existing Topic linked via `refines` / `supports` synapse.
4. **Reinforce Knowledge**: Re-encountering same fact appends new `memory_evidence`, bumps `confidence` / `access_count` / `updated_at` without duplicating the Claim row.
5. **Merge Duplicate Knowledge**: Exact hash or near-duplicate (`>= 0.92` similarity with same `subject_slot` polarity/value) merges evidence into canonical Claim.
6. **Detect Contradiction**: Opposite polarity or conflicting slot value (`inferred`/`ambiguous`) creates `contradicts` synapse and marks older/both `contested` for user clarity.
7. **Supersede Outdated Information**: Authoritative `user_direct` replacement ("moved to Da Nang", "switched to...") creates new Claim, links `temporal_next`, transitions old Claim to `lifecycle_state = 'superseded'`, preserves version history.
8. **Retract Incorrect Claim**: Explicit user correction ("No, I don't work at X anymore") transitions Claim `trust_state = 'retracted'`, removes from active recall, preserves version audit.
9. **Attach Evidence**: Every create/reinforce/contest/retract records immutable `memory_evidence` (`conversation_id`, `message_id`, `excerpt`, `stance`).
10. **Preserve Version**: Append-only `memory_claim_versions` snapshot on every statement/trust/lifecycle change.
11. **Consolidate Related Knowledge**: Background maintenance pass merges redundant `unverified` fragments, promotes repeated working-memory patterns if durable, and organizes `needs_consolidation` legacy topics.
12. **Forget Knowledge**: `Hide` (`user_private`), `Soft Forget` (`soft_forgotten`, 30d), `Hard Forget` (atomic wipe + `memory_tombstones` hash).

---

## 12. Working Memory

```mermaid
stateDiagram-v2
    [*] --> ActiveWM: "Attention Router proposes working_memory (TTL <= 24h)"
    ActiveWM --> ActiveWM: "Same session/task hash reinforced (sliding TTL refresh)"
    ActiveWM --> Consolidated: "Multi-turn durability threshold met -> ChangeSet proposal"
    ActiveWM --> Expired: "now >= ttl_expires_at"
    ActiveWM --> Purged: "Hard Forget / Conversation Clear"
    Expired --> Purged: "Periodic TTL Sweeper deletes row"
    Consolidated --> [*]: "Promoted via ChangeSetValidator"
    Purged --> [*]
```

- **Purpose**: Hold short-lived session/task state (`working_memory_entries`) so the companion remembers active task constraints ("we are debugging the SSE timeout right now", "respond in bullet points for this session") without polluting long-term Durable Memory.
- **Scopes & TTL**:
  - `session`: tied to `conversation_id`, expires on `session_end` or max `4h` sliding TTL (`ttl_expires_at`).
  - `task_24h`: active task goal/constraint, max `24h` (`86400s`) TTL.
- **Update Policy**: Updated asynchronously post-turn (or on explicit session preference), deduplicated by `(user_id, conversation_id, normalized_hash)`, capped per conversation (e.g., max 15 active entries, oldest/lowest-salience evicted).
- **Expiration & Sweeper**: Retrieval strictly filters `ttl_expires_at > datetime('now')`. Periodic sweeper (startup + every 15 min) deletes expired rows.
- **Selective Consolidation**: Only if a `working_memory_entries` pattern recurs across multiple turns/sessions AND passes the Attention Router durability threshold can a job propose promoting it into `memory_claims`. Raw chat logs are **never** dumped into Working Memory by default.

---

## 13. Knowledge Extraction

### 13.1 Limitations of Current Regex Extractor (`cb55b81`)
- `extractor.py` and `ingestion.service.ts` rely on 11 hardcoded regexes (`"my name is"`, `"i prefer"`). They miss paraphrased facts, multi-clause context across user + assistant turns, implicit corrections, and cannot distinguish sarcasm/hypotheticals/questions from durable commitments.

### 13.2 Target Structured Extraction in Python Sidecar

```mermaid
flowchart LR
    Turn["Turn Payload\n(userUtterance, assistantReply, provenanceSource, activeTopics)"] --> Mode{"LLM Provider\nAvailable?"}
    Mode -->|"Yes"| LLM["ProviderRouter Structured JSON Call\n(Reuse activeTopics, Grounded Excerpts)"]
    Mode -->|"No / Timeout"| Fallback["Deterministic Python Fallback Rules\n(Capped at inferred_unverified)"]
    LLM --> Parse["Pydantic Validation\n(MemoryRouteResult)"]
    Fallback --> Parse
    Parse --> Out["Emit NDJSON memory_route_result\n(Zero Direct DB Writes)"]
```

- **Provider-Agnostic Structured Output**: `MemoryAttentionRouter` invokes the user's currently configured LLM provider (Gemini / OpenAI / Anthropic via `ProviderRouter`) with a strict JSON-Schema prompt producing `MemoryRouteResult` (`schemas/ai-runtime/autonomous-memory.schema.json`), passing `activeTopicsSummary` (lightweight existing Topic keys) so the LLM reuses existing Topics.
- **Offline / No-Key / Timeout Fallback**: Retain a lightweight deterministic fallback rule engine in Python (removing duplicate copy in TS) that ONLY extracts high-precision `user_direct` cues as `inferred_unverified` (`trust_state = 'unverified'`) when the LLM provider is unavailable, never elevating trust automatically.
- **Extraction Guardrails**:
  - Input includes `provenanceSource` pre-tagged by TS (`user_direct` for user chat bubble; `tool_or_document` for URLs/attachments).
  - Never invent facts not grounded in an `evidenceExcerpt` present in the turn.
  - Never set `trust_state = 'corroborated'` from `tool_or_document` or `model_generated` outputs (`ChangeSetValidator` rejects/downgrades).
  - Support extracting multiple atomic Claims + intra-turn `SynapseProposal`s from one rich message.

---

## 14. Novelty & Knowledge Integration

```mermaid
flowchart TD
    Cand["Extracted Claim Proposal\n(topicKey, statement, slot, provenance)"] --> Hash["Compute normalized_hash\n& Lookup Tombstones"]
    Hash -->|"Tombstone Hit"| Block["Suppress Resurrection"]
    Hash -->|"Exact Hash Match"| Reinforce["REINFORCE\n(Append Evidence, Bump Confidence)"]
    Hash -->|"No Exact Match"| Near["Check Same-Topic / Same-Slot Candidates\n(FTS5 + Embedding Cosine)"]
    Near -->|"Cosine >= 0.92 & Same Polarity/Slot"| Merge["MERGE DUPLICATE\n(Append Evidence, Keep Canonical Claim)"]
    Near -->|"Same Subject Slot, Different Value"| SlotEval{"Provenance & Intent?"}
    SlotEval -->|"user_direct + Clear Update"| Supersede["SUPERSEDE / RETRACT\n(New Claim + temporal_next + Old superseded)"]
    SlotEval -->|"Ambiguous / Lower Trust"| Contradict["CONTEST\n(New Claim + contradicts Synapse + Mark contested)"]
    Near -->|"Related Topic, Complementary Fact"| Expand["CREATE + EXPAND\n(New Claim + refines/supports Synapse)"]
    Near -->|"Novel Topic & Fact"| Create["CREATE TOPIC + CLAIM"]
```

- **Similarity vs True Duplicate**: Near-duplicate threshold (`>= 0.92`) MUST check `subject_slot` value & polarity first (preserving the good guard already in `MemoryDeduplicationService` `services.ts:242-254`, upgraded to Claim/Topic level) so *"I love Python"* vs *"I hate Python"* or *"I live in Hanoi"* vs *"I live in Da Nang"* are NEVER merged as duplicates!

---

## 15. Asynchronous Processing (`LearningJobScheduler`)

```mermaid
stateDiagram-v2
    [*] --> pending: "Post-turn enqueue (unique idempotency_key)"
    pending --> processing: "Worker acquires lease (locked_until = now + 60s)"
    pending --> cancelled: "User Hard-Forget / Vault Reset"
    processing --> completed: "Discard | WorkingMem | ChangeSetValidator Commit"
    processing --> pending: "Transient error / timeout (attempts < max_attempts, exp backoff)"
    processing --> dead_letter: "attempts >= max_attempts OR fatal validation error"
    dead_letter --> pending: "Manual/Admin retry"
    dead_letter --> cancelled: "Hard-Forget purge"
```

- **Non-Blocking Guarantee**: `chat.routes.ts` enqueues into `memory_learning_jobs` (`status = 'pending'`, `idempotency_key = "turn:" + userMessageId`) **after** SSE streaming completes (or via `setImmediate`/post-response hook) and triggers the background scheduler asynchronously.
- **Crash & Restart Recovery**: On app startup, `LearningJobScheduler` resets stale leases (`status = 'processing' AND locked_until < now`) back to `pending` (incrementing `attempts` or moving to `dead_letter` if exceeded) and resumes draining.
- **Idempotency**: Both `memory_learning_jobs.idempotency_key` (`UNIQUE`) and `memory_evidence.idempotency_key` (`UNIQUE` per user when non-null) ensure retries never create duplicate Claims or Evidence.
- **Graceful Shutdown & Cancellation**: Explicit app Quit signals `LearningJobScheduler.drain(timeoutMs = 3000)` cleanly; Workspace window close does **not** stop the scheduler (`AGENTS.md` invariant).

---

## 16. Hybrid Retrieval & Context Compilation

```mermaid
sequenceDiagram
    participant Caller as ContextComposer OR ToolExecutor(memory_recall)
    participant Gate as Policy Gate (5-Setting Matrix)
    participant WM as WorkingMemoryService
    participant Ret as HybridRetrievalService
    participant DB as SQLite (FTS5 + Embeddings + Synapses)
    participant Comp as MemoryContextCompiler

    Caller->>Gate: Check globalUsage && agent.memoryContext && !incognito
    alt Disabled
        Gate-->>Caller: Empty Capsule (policyDisabled=true)
    else Enabled
        Gate->>WM: Fetch active session/task_24h entries (ttl_expires_at > now)
        Gate->>Ret: retrieve(userId, query, agentId, sensitivePolicy, topK, maxChars)
        Ret->>DB: FTS5 BM25 candidates + active vector cosine + 1-2 hop Synapses
        Note over Ret: Filter visibility != user_private, lifecycle = active, valid_until > now
        Ret->>Comp: Compile ranked Claims + Working Memory + Conflict Notices
        Comp-->>Caller: Sanitized <memory_capsule trust="untrusted_data">
    end
```

- **Unified Single Funnel**: Both `ContextComposerService.prepareContext` and `ToolExecutor` (`memory_recall`) call the exact same `HybridRetrievalService.retrieve(...)` method. Legacy `companionRepo.listMemories` direct SQL `LIKE` queries are removed from `ToolExecutor` and `ContextComposerService`.
- **Ranking Signals**:
  - Lexical: SQLite `memory_claims_fts` BM25 (normalized) — avoids loading all claims into JS RAM.
  - Semantic: Cosine similarity from `memory_embeddings` (with graceful lexical fallback if embeddings missing/stale).
  - Graph: Cycle-safe 1–2 hop `memory_synapses` expansion (`supports`, `refines`, `co_occurs`; exclude `superseded`/`retracted` targets, surface `contradicts` warnings).
  - Trust & Policy Weighting: `corroborated` (`1.00`) > `unverified` (`0.60`) > `contested` (`0.45`, flagged with conflict notice); apply `sensitiveMemoryPolicy` (`block | redact | allow_with_consent`).
  - Importance, Recency & Context Budget: Enforce strict `maxChars` / token budget (`default <= 1600 chars` for prompt capsule) so prompts never overflow.

---

## 17. Agent Chatbot Integration

Answering all 7 integration questions (Section 8 of Master Prompt):

```mermaid
flowchart TD
    In["User Input"] --> Runtime["Conversation Runtime (chat.routes.ts)"]
    Runtime -->|"Check user_direct Forget Intent?"| ConvForget{"Direct Forget?"}
    ConvForget -->|"Yes"| GovSoft["Governed Soft Forget Before Recall"]
    ConvForget -->|"No"| Assembly
    GovSoft --> Assembly["ContextComposerService.prepareContext()"]
    Assembly --> P1["Agent System Instructions"]
    Assembly --> P2["Active Skills"]
    Assembly --> P3["Operational Rules"]
    Assembly --> P4["Enabled Tools"]
    Assembly --> P5["Long-Term Memory Capsule (<=1600 chars)"]
    Assembly --> P6["Session Working Memory Slice (<=600 chars)"]
    P1 & P2 & P3 & P4 & P5 & P6 --> Adapter["Provider Adapter (Gemini / OpenAI / Anthropic / Local)"]
    Adapter --> Stream["LLM Response / Tool Call Stream (SSE)"]
    Stream -->|"If tool_call_request"| TE["ToolExecutor (memory_recall uses same HybridRetrieval)"]
    TE --> Adapter
    Stream -->|"After Final Response Persisted"| AsyncQ["Enqueue memory_learning_jobs (Non-Blocking)"]
    AsyncQ --> Router["Python Sidecar Attention Router"]
    Router --> Val["TS ChangeSetValidator -> SQLite TX"]
```

1. **When is memory retrieved?** Before calling the LLM (`ContextComposerService.prepareContext`), and optionally mid-turn if the LLM calls `memory_recall`. Never runs extraction before streaming.
2. **Which memories does each Agent receive?** Claims owned by `user_id` where `lifecycle_state = 'active'`, `visibility_scope IN ('user_global', 'agent_scoped')` (excluding `user_private` and `restricted`), `sensitiveMemoryPolicy` applied, plus active `working_memory_entries` for the current `conversation_id` / `user_id`, gated by `globalMemoryUsageEnabled && agent.memoryContextEnabled`.
3. **Does switching LLM Provider preserve memory?** **Yes.** Memory lives in `vrm.db` and is compiled into provider-independent `<memory_capsule>` text inside `systemPrompt` by TS Control Plane. Removing the redundant `candidateMemories` re-ranking in `agent_runner.py` guarantees identical memory context across Gemini, OpenAI, Anthropic, and `LocalTSRuntimeGateway`.
4. **Does the Agent reuse session Working Memory?** **Yes.** `WorkingMemoryService` injects active non-expired `session` and `task_24h` entries for `conversationId` into a bounded `<working_memory>` section alongside `<memory_capsule>`.
5. **How is prompt overflow prevented?** Strict character/token budgets (`maxCapsuleChars = 1600`, `maxWorkingMemoryChars = 600`, `topK = 6` claims, `maxEntries = 8` working memory) with greedy truncation by final rank score.
6. **Does `memory_recall` use the same retrieval engine?** **Yes** (once `AMEM-08` rewires `tool-executor.ts` from `listMemories` to `HybridRetrievalService`).
7. **What happens if the Python Sidecar fails?** Chat streaming falls back via existing `AIRuntimeGateway` resilience; post-turn learning jobs remain durable in `memory_learning_jobs`, retry with exponential backoff (`attempts < max_attempts`), and never corrupt chat history or SQLite.

---

## 18. Memory Observatory UI (`MemoryView.vue` & Pinia `store.ts`)

Deferred until Backend Domain, Migration `005`, and Observatory OpenAPI endpoints (`AMEM-02..09`) are stable. Reuses `NeuralGraphCanvas.vue` (read-only SVG pan/zoom/inspect) and removes all manual CRUD modals/forms (`showAddModal`, `editingNeuronId`, `showLinkSynapseForm`, `confirmGraphNeuron`, `createGraphSynapse`, `deleteGraphSynapse`).

| Observatory Area | Backend Source (`memory-observatory-api.yaml`) | Allowed User Actions (Zero Raw Graph CRUD) |
|---|---|---|
| **1. Memory Overview & Policies** | `GET /api/v1/memory/overview`, `PATCH /policies/global`, `PATCH /policies/agents/{agentId}` | Inspect Topic/Claim/WorkingMemory counts; toggle the 5-setting learning & usage matrix + `sensitiveMemoryPolicy`. |
| **2. Topics & Claims Explorer** | `GET /api/v1/memory/topics` | Filter by Topic, `trust_state`, `visibility_scope`, query; trigger `Corroborate / Contest`, `Hide / Unhide`, `Soft Forget`, `Hard Forget`. |
| **3. Evidence & Provenance Inspector** | `GET /api/v1/memory/claims/{claimId}` | Read-only drawer displaying `provenance_source`, evidence excerpts, source conversation link, and `memory_claim_versions` diffs. |
| **4. Neural Graph Explorer** | `GET /api/v1/memory/graph` | Read-only interactive `NeuralGraphCanvas.vue` showing Topics, Claims, Synapses, and `contradicts` highlights; click node opens Inspector. |
| **5. Learning Activity & Working Memory** | `GET /api/v1/memory/learning-log` | View recent `memory_learning_events` (learned, expanded, superseded, skipped noise), pending/failed jobs, and active TTL Working Memory items. |
| **6. Memory Preferences & Forget / Trash Controls** | `GET /api/v1/memory/trash`, `POST /claims/{id}/restore`, `POST /claims/{id}/forget`, `GET /export`, `POST /restore` | Restore Soft-Forgotten claims within 30d grace, confirm irreversible Hard Forget, download/restore verified JSON snapshots (filtered against `memory_tombstones`). |

---

## 19. Test & Benchmark Strategy

### 19.1 Existing Suites & Current Status
- On `cb55b81`, `P05-COMPLETION-REPORT.md` reported 36 Vitest files (`companion-memory.spec.ts`, `neural-memory-foundation.spec.ts`, `neural-memory-e2e.spec.ts`, `neural-memory-recovery-security.spec.ts`, `memory-graph-ui.spec.ts`, etc.), 18 pytest tests (`test_neural_memory_runtime.py`), and `benchmark-neural-memory.mjs`.
- **Current Environment Reality**: Not executed on `cb55b81` during this plan-only audit because checkout is `main` (`3d27e70`). All suites must be re-executed and updated per phase.

### 19.2 Required Verification Commands (Every Phase Gate)
```powershell
pnpm validate:governance
pnpm lint
pnpm typecheck
pnpm test
py -3.12 -m pytest services/ai-runtime/tests -v
pnpm build
```

### 19.3 Target Test Matrix (`AMEM-03` .. `AMEM-11`)
| Test Category | Specific Scenarios Required |
|---|---|
| **Fresh Install Migration** | Empty `:memory:` and file-backed SQLite runs `001 -> 005`, passes `PRAGMA integrity_check` and `foreign_key_check`. |
| **004 -> 005 Upgrade & Data Audit** | Synthetic v0.5.0 DB with legacy `memories` + `memory_neurons` + `memory_synapses` + deleted `agent_id` + unkeyed `fact` neurons upgrades cleanly; zero `"fact"` mega-topic lumping. |
| **Failure Injection & Rollback** | Crash mid-Migration `005` rolls back atomically leaving `004` intact; backup `.pre-005.bak` integrity verified. |
| **Referential Integrity & Cascade** | User deletion cascades all 12 tables; Agent deletion sets `learned_by_agent_id = NULL` while preserving Claims. |
| **Attention Router & Extraction** | Greetings/noise -> `discard`; session instructions -> `working_memory`; 3-turn Python example -> `create`, `expand`, `supersede` without duplicates. |
| **Working Memory Expiration** | Expired `session` / `task_24h` entries excluded on read and swept; active entries injected properly. |
| **Learning Idempotency & Sidecar Crash** | Duplicate `idempotency_key` creates zero extra Claims/Evidence; Sidecar termination mid-job recovers from `processing` lease on restart. |
| **Hybrid Retrieval & `memory_recall`** | FTS5 + vector + 2-hop graph parity between `ContextComposer` and `ToolExecutor.memory_recall`; `user_private` and `soft_forgotten` excluded; `<memory_capsule>` strips breakout tags; cross-provider (`Gemini` <-> `OpenAI` <-> `Anthropic`) parity verified. |
| **Forget & Anti-Resurrection** | 12-target Hard Forget leaves zero plaintext across tables/FTS5/WAL; `tool_or_document` conversational forget is blocked; backup restore skips `memory_tombstones` hashes. |
| **Performance Benchmark** | Extend `benchmark-neural-memory.mjs` to 5,000 claims / 10,000 synapses; measure real `p50/p95/p99` FTS5 + embedding + graph retrieval and verify `0 ms` pre-stream extraction overhead. |

---

## 20. Implementation Roadmap (`AMEM-01` .. `AMEM-11`)

Re-sequenced to fix the dependency inversions of the old `P04–P12` catalog:
- **Contracts & P03 conflict resolution precede Migration `005`**.
- **Async Learning Pipeline & `ChangeSetValidator` are built BEFORE freezing/removing legacy write endpoints** (preventing a dead-app state mid-migration).
- **Cloud Sync is removed from all active work items**.

### `AMEM-01` — Repository & Existing Memory Reconciliation
- **Objective**: Align Git working branch with `origin/feat/autonomous-memory-redesign` (`cb55b81`), run baseline CI checks, and inventory any real local `vrm.db` if provided.
- **Scope**: Branch synchronization (by user/maintainer), executing full baseline test/lint/build/benchmark suite on `cb55b81`, auditing real `vrm.db` row stats if available.
- **Out of Scope**: Schema edits, refactoring code, Cloud setup.
- **Dependencies**: None (Entry work item).
- **Owner**: Project Manager / DevOps SRE / Data Engineer.
- **Input**: `main` (`3d27e70`), `origin/feat/autonomous-memory-redesign` (`cb55b81`), optional user `vrm.db`.
- **Deliverables**: Verified baseline execution report; real `vrm.db` data profile (or confirmed fresh-install-only status).
- **Acceptance Criteria**: All baseline checks (`validate:governance`, `lint`, `typecheck`, `test`, `pytest`, `build`) pass on `cb55b81` before edits begin.
- **Tests**: Full existing Vitest (36 files) + Pytest (18 tests) + `benchmark-neural-memory.mjs` baseline capture.
- **Failure Cases**: Unmerged `main` conflicts, broken native `node:sqlite` or Python env on host.
- **Rollback**: Read-only step; `git checkout` / branch reset if needed before `AMEM-02`.
- **DoR**: Maintainer confirms target working branch.
- **DoD**: Green baseline test log recorded with real hardware benchmark baseline.

### `AMEM-02` — Domain Model & P03 Contract Reconciliation
- **Objective**: Resolve all 12 contradictions in `docs/memory-engine/` (`C-01..C-12`), prune Cloud Sync from active specs, and synchronize `schemas/` + `@vrm/platform-contracts`.
- **Scope**: Update `DATABASE-DESIGN.md`, `DATA-DICTIONARY.md`, `MEMORY-ERD.md`, `MIGRATION-PLAN.md`, `NDJSON-CONTRACTS.md`, `OPENAPI.md`, `ADR-0010`/`ADR-0014` status notes (marking Cloud deferred), `schemas/ai-runtime/protocol-envelope.schema.json`, `autonomous-memory.schema.json`, `memory-observatory-api.yaml`, and `packages/platform-contracts`.
- **Out of Scope**: SQLite Migration `005` runtime code, Vue UI changes.
- **Dependencies**: `AMEM-01`.
- **Owner**: Principal System Architect / Data Architect.
- **Input**: Section 5.1 Reconciliation Table (`C-01..C-12`), `docs/memory-engine/p03-contracts/*`.
- **Deliverables**: Reconciled 12-table + FTS5 local-first contract suite, aligned TypeScript DTOs in `@vrm/platform-contracts`, updated JSON Schemas & OpenAPI 3.1 spec.
- **Acceptance Criteria**: Zero enum mismatches (`privacy_classification`, `trust_state`, `lifecycle_state`, `synapse.rel_type`) across SQLite spec, TS contracts, JSON Schemas, and OpenAPI; zero Cloud tables in Migration `005` spec.
- **Tests**: `pnpm validate:governance`, `pnpm typecheck`, `apps/desktop/tests/ai-runtime-contracts.spec.ts`, schema validation tests.
- **Failure Cases**: Breaking existing `v1.0` NDJSON envelopes (`protocol-envelope.schema.json` `const: "1.0"`).
- **Rollback**: Revert contract/doc commit cleanly.
- **DoR**: `AMEM-01` baseline green.
- **DoD**: All contracts compile (`pnpm typecheck`) and `validate:governance` passes.

### `AMEM-03` — Local SQLite Migration 005 & Core Repositories
- **Objective**: Implement Migration `005` (`005_autonomous_memory_engine`) in `database.ts` for both fresh install and `004 -> 005` upgrade, plus typed repositories for all 12 tables + FTS5.
- **Scope**: `VACUUM INTO` pre-migration backup, `005` DDL (12 tables + `memory_claims_fts`), deterministic `004 -> 005` backfill, new repository modules under `apps/desktop/electron/server/memory/repos/`.
- **Out of Scope**: Removing legacy `memories` / `memory_neurons` read compatibility (kept temporarily until `AMEM-09` cutover); Cloud sync tables.
- **Dependencies**: `AMEM-02`.
- **Owner**: Data Engineer.
- **Input**: Reconciled `DATABASE-DESIGN.md` & `MIGRATION-PLAN.md`.
- **Deliverables**: `database.ts` Migration `005`, `PolicyRepository`, `TopicClaimRepository`, `EvidenceVersionRepository`, `SynapseRepository`, `WorkingMemoryRepository`, `LearningJobRepository`, `TombstoneRepository`.
- **Acceptance Criteria**: Fresh install and `004 -> 005` upgrade pass `PRAGMA integrity_check` and `foreign_key_check`; zero unkeyed `"fact"` mega-topic grouping; lossless 1:1 legacy mapping; idempotent execution.
- **Tests**: Migration `005` unit + failure-injection suite (mid-TX abort, backup restore, duplicate legacy rows, deleted `agent_id`).
- **Failure Cases**: Locked `vrm.db`, mid-migration crash, legacy malformed JSON in `topic_tags_json`.
- **Rollback**: TX `ROLLBACK` + automatic restore from `vrm.db.pre-005.bak`.
- **DoR**: Reconciled 12-table DDL & deterministic mapping approved in `AMEM-02`.
- **DoD**: Migration tests + failure injection pass; existing storage tests green.

### `AMEM-04` — Modular Refactor, `ChangeSetValidator` & Knowledge Governance
- **Objective**: Split monolithic `memory/services.ts` (1,342 lines) into cohesive domain services, implement `ChangeSetValidator` (sole durable writer), 5-setting `MemoryPolicyService`, and `MemoryGovernanceService` (Hide, 30d Soft Forget, 12-target Hard Forget, Verified Export/Restore).
- **Scope**: `ChangeSetValidator`, `MemoryPolicyService`, `MemoryGovernanceService`, `ConversationalForgetGuard` (`provenance === user_direct` only), `memory_tombstones` anti-resurrection filter.
- **Out of Scope**: Python Attention Router, Vue Observatory UI.
- **Dependencies**: `AMEM-03`.
- **Owner**: Application Developer.
- **Input**: `AMEM-03` repositories, `SRS.md`, `MEMORY-BUSINESS-RULES.md`.
- **Deliverables**: Modular TS services replacing `services.ts` monolith; unit-tested `ChangeSetValidator` & Forget/Restore pipeline.
- **Acceptance Criteria**: Python/untrusted inputs cannot set `trust_state = 'corroborated'`; `tool_or_document` conversational forget is rejected; Hard Forget leaves 0 plaintext across all local targets; `global false` overrides `agent true`.
- **Tests**: Unit & integration specs for ChangeSet validation, 5-setting precedence, Hide/Soft/Hard Forget, and Verified Export/Restore with Tombstone filtering.
- **Failure Cases**: Partial Hard Forget on error, tampered restore JSON, delimiter injection inside proposed claims.
- **Rollback**: Feature modules isolated behind `AMEM-03` schema; revert service module commit.
- **DoR**: `AMEM-03` repositories passing.
- **DoD**: All governance & validation tests green; `pnpm typecheck` & `pnpm lint` clean.

### `AMEM-05` — Python Attention Router & Structured Knowledge Extraction
- **Objective**: Build `MemoryAttentionRouter` and LLM-backed structured `KnowledgeExtractor` in Python Sidecar (`services/ai-runtime/`) with NDJSON `memory_route_request` / `memory_route_result`.
- **Scope**: `protocol/models.py`, `runtime/manager.py`, `memory/attention_router.py`, `memory/extractor.py` (structured LLM prompt + deterministic fallback), `PythonSidecarGateway` & `LocalTSRuntimeGateway` `routeMemoryTurn`.
- **Out of Scope**: Direct SQLite writes from Python; async SQLite job queue (`AMEM-06`).
- **Dependencies**: `AMEM-02`, `AMEM-04`.
- **Owner**: AI Engineer.
- **Input**: Reconciled `autonomous-memory.schema.json`, `activeTopicsSummary`, turn messages, `provenanceSource`.
- **Deliverables**: Stateless Python `MemoryAttentionRouter` classifying `discard | working_memory | changeset | conversational_forget`, multi-claim extraction, provider-agnostic adapter usage.
- **Acceptance Criteria**: Greetings/small talk classify as `discard`; temporary constraints classify as `working_memory` with TTL; 3-turn Python scenario emits structured `claimOps` + `synapseOps` with grounded `evidenceExcerpt`; fallback works offline.
- **Tests**: `pytest` suite (`test_autonomous_memory_router.py`) with mocked LLM responses & malformed-JSON recovery + TS gateway contract tests.
- **Failure Cases**: LLM returns invalid JSON or hallucinated `trust_state`, provider timeout, sidecar OOM/crash.
- **Rollback**: Fallback to deterministic offline `routeMemoryTurn` without altering `chat_request` path.
- **DoR**: `AMEM-02` NDJSON schema finalized.
- **DoD**: `pytest` & TS protocol tests pass with zero `stdout` non-JSON noise.

### `AMEM-06` — Working Memory & Async `LearningJobScheduler`
- **Objective**: Implement `WorkingMemoryService` (session / 24h TTL + sweeper) and SQLite-backed `LearningJobScheduler` (`pending -> processing -> completed / dead_letter`) with startup crash recovery.
- **Scope**: `WorkingMemoryService`, `LearningJobScheduler`, Electron `before-quit` graceful drain, lease recovery, exponential backoff, idempotency verification.
- **Out of Scope**: Full Chat route cutover (`AMEM-09` performs the atomic cutover once `AMEM-07` & `AMEM-08` are ready, or `AMEM-06` wires behind feature flag).
- **Dependencies**: `AMEM-04`, `AMEM-05`.
- **Owner**: Application Developer / Electron Runtime Engineer.
- **Input**: `memory_learning_jobs`, `working_memory_entries`, `routeMemoryTurn` gateway.
- **Deliverables**: Crash-safe background scheduler, TTL sweeper, job diagnostics metrics.
- **Acceptance Criteria**: Enqueue is non-blocking; duplicate `idempotency_key` is no-op; killed `processing` job recovers on restart; expired Working Memory rows never leak into recall.
- **Tests**: Restart recovery tests, sidecar crash mid-batch tests, TTL expiration tests, concurrency/backoff tests.
- **Failure Cases**: Infinite retry loop on permanent schema error, Electron quit hanging on stalled job.
- **Rollback**: Pause scheduler via config flag; queue remains safely persisted in SQLite.
- **DoR**: `AMEM-04` validator and `AMEM-05` router verified.
- **DoD**: Recovery and TTL tests pass without leaks or hanging Electron exit.

### `AMEM-07` — Knowledge Integration, Novelty, Consolidation & Index Outbox
- **Objective**: Complete novelty detection (create, expand, reinforce, merge, supersede, contradict, retract), background consolidation (including optional post-migration compound-claim splitting), and local FTS5 + embedding outbox indexing.
- **Scope**: `MemoryIntegrationService` (novelty/conflict resolver), `MemoryConsolidationWorker`, `LocalIndexWorker` (`memory_index_outbox` -> `memory_claims_fts` + `memory_embeddings`), `AdminReconcileService` (`/api/v1/admin/memory/reconcile`).
- **Out of Scope**: Cloud sync outbox.
- **Dependencies**: `AMEM-04`, `AMEM-06`.
- **Owner**: AI Engineer / Data Engineer.
- **Input**: `MemoryChangeSet` proposals, `memory_claims`, `memory_synapses`, `memory_index_outbox`.
- **Deliverables**: Full 12-operation learning integration + FTS5/vector index maintenance + admin reconcile service.
- **Acceptance Criteria**: Exact/near duplicates reinforce or merge without creating duplicate Claims; opposite polarity/slot updates create `contradicts` or `temporal_next` + `superseded`/`retracted`; FTS5 stays in sync with `active` non-forgotten claims.
- **Tests**: Integration suite covering all 12 operations, 3-turn Python scenario, FTS5 outbox failure & `reconcile()` rebuild.
- **Failure Cases**: False merge of opposite sentiment, FTS5 desync after crash.
- **Rollback**: Trigger `reconcile()` to rebuild FTS5/embeddings deterministically from `memory_claims`.
- **DoR**: `AMEM-06` scheduler operational.
- **DoD**: All 12 learning operation tests and `reconcile()` recovery tests pass.

### `AMEM-08` — Unified Hybrid Retrieval & Context Compilation
- **Objective**: Upgrade `HybridRetrievalService` and `MemoryContextCompiler` to query `memory_claims` + `memory_claims_fts` + `memory_embeddings` + `memory_synapses` + `working_memory_entries`, enforcing the 5-setting matrix and unifying `ContextComposerService` and `ToolExecutor.memory_recall`.
- **Scope**: `HybridRetrievalService`, `MemoryContextCompiler`, `ToolExecutor.memory_recall` rewiring, `ContextComposerService` cleanup (removing legacy `candidateMemories` read and redundant Python `rank_and_compress`).
- **Out of Scope**: UI changes.
- **Dependencies**: `AMEM-03`, `AMEM-04`, `AMEM-07`.
- **Owner**: AI Engineer / Application Developer.
- **Input**: Active Claims, FTS5 index, Embeddings, Synapses, Working Memory, 5-setting policy.
- **Deliverables**: Single unified retrieval & `<memory_capsule>` pipeline used identically by pre-turn prompt assembly and `memory_recall`.
- **Acceptance Criteria**: `user_private`, `soft_forgotten`, `retracted`, `restricted`, and expired items never leak; `corroborated` outranks `unverified` (`tool_or_document`); `contradicts` warnings surface cleanly; `memory_recall` returns sanitized `<memory_capsule>` data.
- **Tests**: Retrieval accuracy & policy tests, prompt-injection tests (`20+` vectors), `tool-executor.spec.ts` memory recall tests.
- **Failure Cases**: Context budget overflow, `memory_embeddings` corruption (must degrade gracefully to FTS5 + graph).
- **Rollback**: Toggle retrieval adapter back to legacy fallback during pre-cutover testing.
- **DoR**: `AMEM-07` FTS5 & index outbox complete.
- **DoD**: Retrieval, `memory_recall`, and injection defense tests green.

### `AMEM-09` — Agent Chatbot Cutover, Observatory API & Legacy Freeze
- **Objective**: Wire non-blocking post-turn learning into `chat.routes.ts` (removing sync pre-stream ingestion), implement `memory-observatory.routes.ts` + `/api/v1/admin/memory/reconcile`, and freeze legacy CRUD routes (`/api/v1/memories*`, `/api/v1/memory-graph/*` mutations) to `410 Gone`.
- **Scope**: `chat.routes.ts`, `agent_runner.py` (drop redundant `candidateMemories` re-rank), `memory-observatory.routes.ts`, `admin-memory.routes.ts`, `companion.routes.ts` & `memory-graph.routes.ts` `410 Gone` stubs, `server.ts` wiring.
- **Out of Scope**: Frontend Vue rewrite (`AMEM-10`), Cloud sync endpoints.
- **Dependencies**: `AMEM-06`, `AMEM-08`.
- **Owner**: Application Developer / Fullstack Engineer.
- **Input**: `OPENAPI.md`, `AUTHORIZATION-MATRIX.md`, `AMEM-06..08` services.
- **Deliverables**: Non-blocking chat SSE hot-path (`0 ms` pre-stream extraction), complete Observatory & Governance REST endpoints, `410 Gone` legacy CRUD freeze.
- **Acceptance Criteria**: Chat TTFT has zero extraction block; user-direct conversational forget works safely; external URL forget command blocked; all Observatory endpoints enforce auth + CSRF + ownership; cross-provider chat keeps identical memory context.
- **Tests**: `neural-memory-e2e.spec.ts` updated, `chat-streaming-tools.spec.ts`, `provider-chat-runtime.spec.ts`, HTTP `410`/`403`/`401` boundary tests.
- **Failure Cases**: Regression in existing chat streaming, SSE cancellation, or tool confirmation loops.
- **Rollback**: Restore prior route registration commit; non-destructive because Migration `005` preserved data.
- **DoR**: `AMEM-08` unified retrieval verified.
- **DoD**: Full backend chat + observatory + security integration tests green.

### `AMEM-10` — Read-Only Memory Observatory UI
- **Objective**: Refactor Pinia `store.ts` and `MemoryView.vue` (reusing `NeuralGraphCanvas.vue` read-only) into the 6-Area Read-Only Memory Observatory + Governance Console, and update `DiagnosticsView.vue` metrics.
- **Scope**: `apps/desktop/src/stores/store.ts`, `MemoryView.vue`, `NeuralGraphCanvas.vue`, `DiagnosticsView.vue`, Electron preload IPC bindings if needed.
- **Out of Scope**: Manual Claim/Topic/Synapse creation/editing forms; Cloud sync status badges.
- **Dependencies**: `AMEM-09`.
- **Owner**: Vue UI Engineer / Fullstack Engineer.
- **Input**: Reconciled `memory-observatory-api.yaml`, `AMEM-09` live routes.
- **Deliverables**: 6-Area Observatory (`Overview & 5-Setting Matrix`, `Topics & Claims Explorer`, `Evidence & Version Inspector`, `Learning Activity & Working Memory`, `Read-Only Interactive Graph`, `Trash & Verified Backup/Restore`).
- **Acceptance Criteria**: Zero raw CRUD modals in UI; all 6 areas load, filter, and handle empty/loading/error states cleanly; Hide/Soft Forget/Restore/Hard Forget (with confirmation) work end-to-end; Workspace & Stage independence preserved.
- **Tests**: `memory-graph-ui.spec.ts` (rewritten for Observatory), `companion-ui.spec.ts`, `store-rollback.spec.ts`, `vue-tsc` typecheck.
- **Failure Cases**: Optimistic store state desync on API error, broken graph rendering on 0 claims or large graphs.
- **Rollback**: Revert UI commit; backend APIs unaffected.
- **DoR**: `AMEM-09` Observatory HTTP endpoints verified.
- **DoD**: Component tests, `pnpm typecheck`, `pnpm lint`, and `pnpm build` pass.

### `AMEM-11` — Regression, Recovery, Evaluation, Benchmarks & Docs Sync
- **Objective**: Execute full end-to-end verification, AI memory quality evaluation, 5,000-claim hardware benchmarks, diagram/doc synchronization, and release readiness review.
- **Scope**: Adversarial prompt-injection suite, 12-target SQLite plaintext audit, Sidecar restart recovery test, cross-provider (`Gemini`/`OpenAI`/`Anthropic`) recall parity test, `benchmark-neural-memory.mjs` update (measuring real local baseline), update `D-DATA-001..003`, `D-MEM-001..004`, `diagrams/catalog.yaml`, `docs/TRACEABILITY-INDEX.md`, `docs/features/F07-memory/SPEC.md`.
- **Out of Scope**: Cloud Sync verification, signed public installer distribution.
- **Dependencies**: `AMEM-10`.
- **Owner**: Test Engineer / QA Engineer / Performance Engineer / Technical Writer.
- **Input**: Completed `AMEM-01..10` codebase.
- **Deliverables**: Passing CI gates, measured benchmark report, updated Mermaid `.md` diagrams & traceability docs, manual Electron Stage/Workspace verification checklist.
- **Acceptance Criteria**: All automated suites green, zero plaintext leakage after Hard Forget, measured benchmark meets latency targets, `validate:governance` passes cleanly.
- **Tests**: Full `pnpm validate:governance && pnpm lint && pnpm typecheck && pnpm test && py -3.12 -m pytest services/ai-runtime/tests -v && pnpm build` + benchmark script.
- **Failure Cases**: Retrieval latency > 50 ms at 5,000 claims, broken diagram catalog links, stale traceability refs.
- **Rollback**: Fix-forward defects in targeted patch commits before release sign-off.
- **DoR**: `AMEM-10` complete.
- **DoD**: Phase Gate 4 sign-off + honest manual verification checklist for interactive Electron behaviors.

---

## 21. Work Item Dependencies

```mermaid
flowchart LR
    A1["AMEM-01\nReconcile Branch & Baseline"] --> A2["AMEM-02\nP03 Contracts & 12-Table Spec"]
    A2 --> A3["AMEM-03\nSQLite Migration 005 & Repos"]
    A3 --> A4["AMEM-04\nChangeSetValidator & Governance"]
    A2 --> A5["AMEM-05\nPython Attention Router & Extractor"]
    A4 --> A5
    A4 --> A6["AMEM-06\nWorking Memory & Async Scheduler"]
    A5 --> A6
    A4 --> A7["AMEM-07\nNovelty, Consolidation & FTS5 Outbox"]
    A6 --> A7
    A3 --> A8["AMEM-08\nUnified Retrieval & Context Compiler"]
    A4 --> A8
    A7 --> A8
    A6 --> A9["AMEM-09\nChat Cutover, Observatory API & 410 Freeze"]
    A8 --> A9
    A9 --> A10["AMEM-10\nRead-Only Observatory UI"]
    A10 --> A11["AMEM-11\nRegression, Benchmarks & Docs Sync"]
```

---

## 22. Risk Register

| Risk ID | Risk | Likelihood | Impact | Mitigation & Contingency |
|---|---|---|---|---|
| **R-01** | **Legacy Data Loss** during `004 -> 005` upgrade | Low | Critical | `VACUUM INTO` pre-migration snapshot + `PRAGMA integrity_check` + atomic TX + 1:1 lossless `legacy_neuron_id` mapping. |
| **R-02** | **Duplicate Memories** from retries or paraphrases | Medium | Medium | Unique `idempotency_key` on jobs & evidence + SHA-256 hash + slot-aware semantic similarity (`>= 0.92`) check. |
| **R-03** | **Wrong Topic Grouping** (`COALESCE(subject_key, category)`) | High (if P03 kept) | High | Abolish `COALESCE` fallback; derive topic slugs from `subject_key` / `topic_tags` or isolated `legacy.*` topic with `needs_consolidation`. |
| **R-04** | **Claim Split Ambiguity** on compound legacy neurons | Medium | Medium | Perform 1:1 migration inside `005` TX; defer splitting to optional async consolidation job outside TX with full `derived_from` lineage. |
| **R-05** | **Provenance / Evidence Loss** | Low | High | Lossless `memory_provenance -> memory_evidence` backfill; immutable `evidence` rows never overwritten on reinforce. |
| **R-06** | **Synapse Orphan / Dangling Refs** | Low | High | `PRAGMA foreign_key_check` gate before commit + `ON DELETE CASCADE` on `memory_synapses` + deterministic 1:1 remap. |
| **R-07** | **Embedding Staleness** | Medium | Medium | Key `memory_embeddings` by `(claim_id, model_id, content_hash)`; outbox + `reconcile()` rebuilds mismatched/missing vectors. |
| **R-08** | **Version History Loss** | Low | Medium | Preserve all `memory_neuron_versions` rows into `memory_claim_versions`; append-only snapshots on all updates. |
| **R-09** | **SQLite Migration Failure** on user machine | Medium | Critical | Quiesce writers, verify disk space, single TX rollback + auto-restore `vrm.db.pre-005.bak` + diagnostic event. |
| **R-10** | **WAL Backup Inconsistency** | Medium | High | Never copy `.db` file blindly; run `PRAGMA wal_checkpoint(TRUNCATE)` and use SQLite `VACUUM INTO`. |
| **R-11** | **Rollback Data Loss** | Low | High | Keep frozen `memories` & `004` tables until `AMEM-11` sign-off; backup snapshot preserved pre-005. |
| **R-12** | **Learning Job Duplicate Execution** | Medium | Medium | Lease locking (`locked_until`) + unique `idempotency_key` on `memory_learning_jobs` and `memory_evidence`. |
| **R-13** | **Python Sidecar Failure / Crash** | Medium | Medium | Chat streaming unaffected; jobs stay `pending`, retry with backoff, recover lease on restart, or use offline fallback extractor. |
| **R-14** | **Extraction Hallucination** | Medium | High | Require verbatim `evidenceExcerpt` check in `ChangeSetValidator`; cap AI-extracted trust at `unverified` unless `user_direct` corroborated. |
| **R-15** | **Chat Latency Regression** | Low | High | Remove sync pre-stream `memoryIngestion.ingest` (`chat.routes.ts:329`); pre-turn read capped at `<= 50 ms`; drop redundant Python `rank_and_compress`. |
| **R-16** | **Context Overflow** | Low | Medium | Enforce hard character/token caps (`1600` chars long-term capsule + `600` chars working memory) in `MemoryContextCompiler`. |
| **R-17** | **Cross-Agent Memory Misuse** | Medium | High | Enforce `visibility_scope` (`user_private` excluded from recall) + `agent_memory_policies` (`memoryContextEnabled`) + `sensitiveMemoryPolicy`. |
| **R-18** | **Legacy API Compatibility Breakage** | Medium | Medium | Sequence cutover in `AMEM-09` after async learning & Observatory endpoints exist; return explicit `410 Gone` error envelopes on retired CRUD routes. |
| **R-19** | **Test Regression** across Auth/Stage/Tools | Medium | High | Run full 36+ Vitest & Pytest suites at every Phase Gate; preserve Auth, `safeStorage`, `ToolExecutor`, and dual-window lifecycle invariants. |

---

## 23. Rollback & Recovery

- **Migration `005` Rollback**: If `initSchema(db)` fails during `005`, SQLite `ROLLBACK` preserves `004` schema intact; if file corruption or partial state occurs, restore `vrm.db.pre-005.bak` before booting server.
- **Secondary Index Recovery**: `memory_claims_fts` and `memory_embeddings` are disposable caches; `POST /api/v1/admin/memory/reconcile` deterministically rebuilds both from `memory_claims` + `memory_topics`.
- **Worker Crash Recovery**: On startup, `LearningJobScheduler` reclaims expired `processing` leases (`locked_until < now`) and resumes pending jobs without duplicating committed claims (enforced by `idempotency_key`).
- **Pre-Cutover Reversibility**: Because `AMEM-03`–`AMEM-08` keep `004` tables intact until `AMEM-09` cutover, any pre-cutover failure can revert without user data loss.

---

## 24. Deferred Scope (Cloud & Security)

Explicitly **DEFERRED** from this implementation cycle (Future Roadmap only — zero dependency in `AMEM-01..11`):
1. **Cloud Database & Sync (`ADR-0010` Phase B)**: Cloud Memory Service, Cloud Sync Gateway, Device Registration, Cloud Auth, Cloud Storage Adapter, Remote Sync API, `memory_sync_state`, `memory_sync_outbox`, `sync_version` columns, and multi-device CRDT/LWW conflict resolution.
2. **Standalone Security Architecture Enhancement**: Cloud Encryption Architecture, Cloud Key Management, Cloud HMAC Signed Sync Tombstones, new Threat Model redesign, and compliance architecture.
3. **Preserved Security Baseline**: Local-first SQLite ownership (TS-only), stateless Python Sidecar over NDJSON, existing Auth & `safeStorage`, `ToolExecutor` confirmation gates, zero secret logging, `<memory_capsule trust="untrusted_data">` sanitization, and `user_direct` Conversational Forget guard remain mandatory.

---

## 25. Open Questions

1. **Real `vrm.db` Fixture Availability**: Does the maintainer have an existing production/staging `vrm.db` file from `feat/MEM-001` (`004`) to validate real-world topic/claim distribution during `AMEM-01`/`AMEM-03`, or should Migration `005` tests rely strictly on synthetic `004` fixtures + fresh install?
2. **Semantic Embedding Model Choice**: Should local-first `AMEM-07` retain `128-d` `HashedBoW` embeddings (zero external model download, fast offline) paired with FTS5 BM25, or optionally support a local lightweight ONNX/provider embedding adapter behind `SemanticIndexer`?
3. **Admin Reconcile Authorization on Single-User Desktop**: In a single-user local desktop app, how should `/api/v1/admin/memory/reconcile` distinguish user-triggered Diagnostics repair (e.g., Electron IPC / local maintenance button with confirmation) from arbitrary HTTP calls?
4. **Legacy `memories` Retention Window**: Should frozen legacy `memories` and `memory_neurons` tables be retained indefinitely as read-only archive tables in `005` or dropped in a future `006` migration after user opt-in confirmation?

---

## 26. Phase Gates (Strict Progression Controls)

No agent may advance phases merely by writing files; every gate requires observed passing command evidence:

| Gate | Covers | Mandatory Exit Evidence |
|---|---|---|
| **Gate 1 — Reconciliation & Schema** | `AMEM-01` .. `AMEM-03` | Branch reconciled; P03 contradictions closed; Migration `005` fresh + `004->005` + failure-injection tests passing; `PRAGMA integrity_check` & `foreign_key_check` = 0 errors. |
| **Gate 2 — Learning Engine & Governance** | `AMEM-04` .. `AMEM-07` | `ChangeSetValidator`, Python `MemoryAttentionRouter`, TTL `WorkingMemoryService`, async `LearningJobScheduler`, and 12 learning operations passing unit/integration + crash-recovery tests. |
| **Gate 3 — Unified Retrieval & Chat Integration** | `AMEM-08` .. `AMEM-09` | Zero sync pre-stream extraction; `memory_recall` & `ContextComposer` unified; `410 Gone` CRUD freeze active; cross-provider & prompt-injection (`20+` vectors) tests passing. |
| **Gate 4 — Observatory UI & Release Readiness** | `AMEM-10` .. `AMEM-11` | 6-Area Observatory UI verified; `pnpm validate:governance`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pytest`, `pnpm build` all green; measured benchmarks & updated diagrams/traceability complete. |

---

## 27. Final Acceptance Criteria

- [ ] **Local-First Single Source of Truth**: `vrm.db` (`node:sqlite` WAL) in TypeScript Control Plane is the sole persistent store; zero Cloud DB dependencies and zero Python SQLite connections.
- [ ] **One User = One Graph**: Claims belong to `user_id` with `learned_by_agent_id` (`ON DELETE SET NULL`) and `visibility_scope` controls.
- [ ] **Non-Blocking Autonomous Learning**: Chat streaming starts with `0 ms` memory extraction delay; post-turn jobs classify small talk vs TTL Working Memory vs durable `MemoryChangeSet` asynchronously and recover cleanly on restart.
- [ ] **Tri-Axis Epistemic & Lifecycle Integrity**: `provenance_source`, `trust_state`, and `lifecycle_state` remain orthogonal; AI/tool proposals never auto-promote to `corroborated`.
- [ ] **Unified Hardened Recall**: Pre-turn prompt context and `ToolExecutor.memory_recall` share `HybridRetrievalService` + `<memory_capsule trust="untrusted_data">`, enforcing the 5-setting matrix and excluding `user_private`, `soft_forgotten`, `retracted`, and `restricted` items.
- [ ] **Read-Only Observatory & Safe Forgetting**: `MemoryView.vue` provides all 6 read-only/governance areas with zero manual graph CRUD; `Hide`, `30d Soft Forget`, `12-target Hard Forget` (with zero plaintext + local anti-resurrection tombstone), and `user_direct`-only Conversational Forget are verified.
- [ ] **All Quality Gates Green**: `pnpm validate:governance`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `py -3.12 -m pytest services/ai-runtime/tests -v`, and `pnpm build` observed passing after final implementation edits.
