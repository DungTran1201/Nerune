---
id: MEM-P00-REPO-AUDIT
title: "P00 Repository Audit — Current Memory & Control Plane Architecture"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# P00 Repository Audit — As-Built State at Baseline `8865a76`

## 1. Executive Summary

At baseline commit `8865a7607201cc13e536d652b8b5bd5ff982149f`, `YourCustomWaifu` implements a desktop-only Electron + Vue 3 + TypeScript Fastify Control Plane + Python AI Sidecar (`NDJSON v1.0`) stack backed by a single local SQLite database (`better-sqlite3`). Existing feature **F07 (Memory)** mixes two generations side by side:

1. **Legacy Flat Memories (`Migration 003`)**: Table `memories`, CRUD routes `/api/v1/memories/*`, direct `companionRepo` queries, and synchronous pre-turn injection/recall.
2. **Neural Memory Graph (`Migration 004`)**: Tables `memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, and `memory_index_outbox` introduced via [ADR-0005](../../architecture/decisions/ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md).

While Migration `004` established valuable foundations (provenance table, version snapshots, transactional index outbox, and `<memory_capsule trust="untrusted_data">` sanitization), our source audit proves **seven structural defects** against the Autonomous Companion Memory Engine vision.

---

## 2. Verified Subsystem Map

| Layer | File / Module | Observed Role at Baseline `8865a76` |
|---|---|---|
| **Database & Migrations** | `apps/desktop/electron/server/database.ts` | Defines SQLite connection + WAL setup, Migration `003` (`memories`), Migration `004` (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`), and backfills `memories -> memory_neurons` (`lines 350-620`). |
| **Auth & Tenancy** | `apps/desktop/electron/server/auth-service.ts` | Creates local UUID `users` + `sessions` (`device_name`, `client_type`, `ip_subnet`). **Zero Cloud Auth, zero multi-device Cloud sync backend, zero device identity registry for sync exists yet.** |
| **Repositories** | `apps/desktop/electron/server/companion-repository.ts` | Manages `memories` CRUD (`lines 761-950+`), dual-writes to `NeuralMemoryFoundation`, partitions queries by `WHERE user_id = ?` and optional `AND (agent_id IS NULL OR agent_id = ?)`. |
| **Neural Memory Core** | `apps/desktop/electron/server/memory/` (`domain.ts`, `repositories.ts`, `services.ts`, `ingestion.service.ts`, `retrieval.service.ts`, `context-compiler.service.ts`, `indexers.ts`) | Implements `neuronRepo.listByUser` (`repositories.ts:165-217`), synchronous regex extraction (`ingestion.service.ts:21-100`), hybrid retrieval (`retrieval.service.ts:50-100+`), and capsule compiler (`context-compiler.service.ts:22-100+`). |
| **Context Composer** | `apps/desktop/electron/server/services/context-composer.service.ts` | Calls `hybridRetrieval.retrieve` (`lines 125-131`), falls back to `searchRelevantMemories` (`lines 144-149`), and queries `companionRepo.listMemories(..., limit: 50)` for Python `candidateMemories` (`lines 152-157`). |
| **Chat Pipeline** | `apps/desktop/electron/server/routes/chat.routes.ts` | Checks single boolean `agent.behaviorPreferences?.memoryRetention !== false` and executes **synchronous** `deps.memoryIngestion.ingest(...)` inside the chat request **before** streaming LLM output (`lines 326-345`). |
| **Memory & Graph APIs** | `apps/desktop/electron/server/routes/companion.routes.ts`, `memory-graph.routes.ts` | Exposes full user CRUD on `/api/v1/memories/*` (`companion.routes.ts:135-181`) and direct CRUD on `/api/v1/memory-graph/neurons*`, `/synapses*`, `/import`, `/reconcile` (`memory-graph.routes.ts:1-236`). |
| **AI Tool Executor** | `apps/desktop/electron/server/tool-executor.ts` | Exposes `memory_recall` (`lines 183-207`) calling `ctx.companionRepo.listMemories(ctx.userId, { query, limit })` directly. **Bypasses retention preferences, privacy classification (`restricted`), `valid_until`, and capsule sanitization.** |
| **Python AI Sidecar** | `services/ai-runtime/src/ycw_runtime/memory/` (`extractor.py`, `retriever.py`, `embeddings.py`) | Implements static bilingual `EXTRACTION_RULES` regexes (`extractor.py:11-100+`); zero LLM Attention Router, zero structured `MemoryChangeSet`, zero Working Memory state. |
| **Frontend Workspace UI** | `apps/desktop/src/stores/store.ts`, `apps/desktop/src/workspace/views/MemoryView.vue` | Exposes manual Create, Edit, Confirm, Delete Neuron, Create/Delete Synapse, Import, Export, Clear All, and Reconcile directly in `MemoryView.vue:147-235` and `store.ts:2280-2479`. |

---

## 3. Core Architectural Gaps vs Target Redesign

| # | Target Invariant | As-Built Reality | Severity |
|---|---|---|---|
| **GAP-01** | **ONE USER = ONE MEMORY GRAPH** (cross-agent continuity; `agent_id` is attribution only) | `listMemories` and `neuronRepo.listByUser` filter `(agent_id IS NULL OR agent_id = ?)` (`repositories.ts:178-186`), causing memories created while chatting with Agent A to be invisible to Agent B. `clearAllMemories(userId, agentId)` deletes per agent. | **Critical** |
| **GAP-02** | **NO USER GRAPH CRUD** (autonomous learning + read-only Observatory + Forget/Hide controls) | `MemoryView.vue` and `/api/v1/memory-graph/*` + `/api/v1/memories/*` allow direct creation, arbitrary editing, manual neuron confirmation, and direct synapse wiring/deletion. | **Critical** |
| **GAP-03** | **Topic vs Claim Separation + Evidence Chain** | `memory_neurons` collapses topic, normalized proposition, subjective confidence, and lifecycle into one row; there is no normalized `memory_topics`, `memory_claims`, `memory_evidence`, or `memory_claim_versions`. | **High** |
| **GAP-04** | **5-Setting Learning vs Usage Decoupling** | Controlled by a single flag `agent.behaviorPreferences.memoryRetention` (`chat.routes.ts:326`, `context-composer.service.ts:122-123`). Users cannot disable learning globally while keeping recall enabled, nor enforce a `sensitiveMemoryPolicy`. | **High** |
| **GAP-05** | **Bypassed Security & Policy Boundary (`memory_recall`)** | `tool-executor.ts:183-207` lets LLM tool calls query flat `memories` without checking retention settings, `restricted` privacy classification, or `<memory_capsule trust="untrusted_data">` sanitization. | **Critical** |
| **GAP-06** | **Synchronous Hot-Path Extraction & Static Regexes** | Extraction blocks pre-stream chat latency (`chat.routes.ts:326-345`) using naive regexes (`ingestion.service.ts:33-100`, `extractor.py:11-100`), lacks Working Memory TTL, and writes straight to SQLite instead of emitting validated `MemoryChangeSet` proposals asynchronously. | **High** |
| **GAP-07** | **Cloud-First Sync, Signed Tombstones & Hard Forget** | SQLite is purely local (`auth-service.ts` confirms zero cloud backend). Hard deletes delete rows in place with no `memory_tombstones` or sync outbox, leaving backups/offline devices able to resurrect hard-forgotten facts. | **High** |
| **GAP-08** | **Endpoint Privilege Separation** | `POST /api/v1/memory-graph/reconcile` (`memory-graph.routes.ts`) sits alongside user routes and can be triggered directly from standard UI actions without admin/maintenance isolation or audit events. | **Medium** |
