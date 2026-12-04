---
id: MEM-P00-WRITE-SURFACE
title: "P00 Write-Surface Inventory & Freeze Blueprint"
domain: architecture
owner: backend-engineer
status: draft
last_updated: 2026-12-01
---

# P00 Write-Surface Inventory & Freeze Blueprint

Every mechanism in baseline `8865a76` capable of creating, modifying, confirming, linking, importing, clearing, or deleting persistent memory state is inventoried below. **Rule**: In the target redesign (implemented starting P04), *no* user REST endpoint, frontend view, tool call, or Python response may bypass `ChangeSetValidator` to mutate Memory Graph entities directly.

---

## 1. Visual Write-Surface Freeze Contrast

```mermaid
flowchart LR
    subgraph Legacy ["Baseline 8865a76: 12 Unconstrained Direct-Write Surfaces"]
        UI["MemoryView.vue<br/>Create / Edit / Delete / Synapse / Import / Clear"]
        REST1["/api/v1/memories/*<br/>GET/POST/PATCH/DELETE/clear"]
        REST2["/api/v1/memory-graph/*<br/>POST/PATCH/DELETE neurons & synapses + import"]
        CHAT_SYNC["chat.routes.ts:326<br/>Sync pre-stream ingest"]
        TOOL["tool-executor.ts:183<br/>memory_recall raw read"]
        REPO["companion-repository.ts<br/>Dual-write SQL"]
        UI --> REST1 & REST2
        REST1 --> REPO
        REST2 --> DB_OLD[("SQLite<br/>memories + memory_neurons")]
        CHAT_SYNC --> DB_OLD
        REPO --> DB_OLD
        TOOL -. "Bypasses privacy/policy" .-> DB_OLD
    end

    subgraph Target ["Target Redesign: 1 Authoritative Write Funnel + Explicit Governance"]
        OBS["Memory Observatory UI<br/>Read-only Browse + Explainability"]
        GOV["Governance Actions<br/>Hide | Soft Forget | Hard Forget | Verified Restore"]
        CONV["Chat Turn / Conv. Forget<br/>(user_direct only)"]
        PY["Python Sidecar<br/>MemoryAttentionRouter<br/>(Proposal Only)"]
        JOB["Async Learning Queue<br/>memory_learning_jobs"]
        VAL["TS ChangeSetValidator<br/>+ Policy/Sanitizer Gate"]
        OUT["Commit Engine +<br/>Tombstone & Sync Outbox"]

        CONV --> JOB --> PY --> VAL --> OUT
        GOV --> VAL
        OBS -. "Read-Only" .-> DB_NEW[("SQLite Cache +<br/>Cloud Authoritative Store")]
        OUT --> DB_NEW
    end
```

---

## 2. Complete Write-Surface Catalog

| ID | Entry Point / Symbol | File & Line Evidence | Current Behavior | Freeze Decision (P04+) | Replacement Mechanism |
|---|---|---|---|---|---|
| **WS-01** | `POST /api/v1/memories` | `companion.routes.ts:135-181`, `companion-repository.ts:824-866` | User submits flat text; inserts `memories` and dual-writes `memory_neurons` (`confirmed`). | **DEPRECATE -> REMOVE** | Companion learns autonomously from chat; no manual memory creation form. |
| **WS-02** | `PATCH /api/v1/memories/:id` | `companion.routes.ts:135-181`, `companion-repository.ts:868-913` | User edits `content`, `category`, `confidence` directly. | **DEPRECATE -> REMOVE** | User corrects via conversation (produces new `MemoryChangeSet` + `retracted` / `contested` revision). |
| **WS-03** | `DELETE /api/v1/memories/:id` | `companion.routes.ts:135-181`, `companion-repository.ts:915-933` | Hard-deletes single row from `memories` and `memory_neurons`. | **DEPRECATE -> REPLACE** | Unified Governance Forget (`POST /api/v1/memory/claims/:id/forget` with `mode: soft \| hard`). |
| **WS-04** | `POST /api/v1/memories/clear` | `companion.routes.ts:135-181`, `companion-repository.ts:935-945+` | Clears entire vault or per-agent slice immediately without tombstones. | **DEPRECATE -> REPLACE** | User-wide Governance Reset (`POST /api/v1/memory/forget-all` with explicit re-auth/confirmation + Tombstone blast). |
| **WS-05** | `POST /api/v1/memory-graph/neurons` | `memory-graph.routes.ts:1-236` | Creates raw `Neuron` from REST JSON payload (`user_direct` bypass). | **FREEZE -> 410 GONE** | Autonomous Pipeline `ChangeSetValidator` only (internal TS service, non-HTTP). |
| **WS-06** | `PATCH /api/v1/memory-graph/neurons/:id` | `memory-graph.routes.ts:1-236` | Directly edits `content`, `category`, `privacyClassification`, `importance`. | **FREEZE -> RESTRICT** | Disallow content/category/importance edits; replace visibility & lifecycle with dedicated Governance endpoints (`visibility`, `hide`, `forget`). |
| **WS-07** | `POST /api/v1/memory-graph/neurons/:id/confirm` | `memory-graph.routes.ts:1-236`, `store.ts:2421-2434` | Manually promotes `candidate`/`inferred` -> `confirmed` via button click. | **FREEZE -> REPLACE** | Conversational reinforcement or explicit Observatory Feedback (`corroborate \| contest`) creating a `MemoryLearningEvent` instead of raw mutation. |
| **WS-08** | `DELETE /api/v1/memory-graph/neurons/:id` | `memory-graph.routes.ts:1-236` | Deletes neuron directly without signed tombstones or multi-target purge. | **REPLACE** | Unified `Soft Forget` (30d grace) or `Hard Forget` (12-target purge + Signed Tombstones). |
| **WS-09** | `POST & DELETE /api/v1/memory-graph/synapses*` | `memory-graph.routes.ts:1-236`, `store.ts:2451-2474` | Users can manually wire or sever edges in graph UI. | **FREEZE -> 410 GONE** | Semantic/logical/temporal synapses maintained exclusively by Learning Engine & Graph Consolidation Worker. |
| **WS-10** | `POST /api/v1/memory-graph/import` | `memory-graph.routes.ts:1-236` | Imports unvalidated JSON bundle directly into graph tables. | **REPLACE** | `POST /api/v1/memory/restore` (**Verified Restore**: schema + HMAC/checksum + Tombstone filter preventing resurrection of hard-forgotten IDs). |
| **WS-11** | `POST /api/v1/memory-graph/reconcile` | `memory-graph.routes.ts:1-236`, `store.ts:2476+` | Admin/index-rebuild operation exposed directly on user-facing endpoint without role separation. | **MOVE -> ADMIN/SYSTEM** | `POST /api/v1/admin/memory/reconcile` behind local-admin / maintenance privilege gate + audit log. |
| **WS-12** | Sync Chat Pre-Stream Ingestion | `chat.routes.ts:326-345`, `ingestion.service.ts:21-100+` | Blocks chat response to run regex extraction and write neurons synchronously. | **REPLACE -> ASYNC QUEUE** | Post-turn non-blocking enqueue into `memory_learning_jobs`; only short-TTL `working_memory_entries` updated synchronously/per-session. |

---

## 3. Hidden Read/Policy Bypass Paths Requiring Co-Freeze

| ID | Path | File & Line Evidence | Issue | Required Remediation |
|---|---|---|---|---|
| **RS-01** | `memory_recall` Tool | `tool-executor.ts:183-207` | Queries `companionRepo.listMemories` directly; skips retention/usage flags, `restricted` guard, `valid_until`, and `<memory_capsule>` sanitization. | Rewire `memory_recall` through `HybridRetrievalService` enforcing the 5-setting matrix, `sensitiveMemoryPolicy`, and capsule sanitization. |
| **RS-02** | `candidateMemories` Fallback | `context-composer.service.ts:152-157` | Pulls up to 50 flat `memories` rows directly into `ChatRequestPayload`. | Eliminate flat `memories` read; pass compiled `MemoryCapsule` + active `WorkingMemory` slice only. |
| **RS-03** | Frontend Store Actions | `store.ts:2280-2479`, `MemoryView.vue:147-235` | Triggers CRUD modals (`showAddModal`, `startEditingNeuron`, `confirmGraphNeuron`, manual synapse forms). | Refactor UI store and `MemoryView.vue` into the **6-Area Read-Only Observatory + Governance Controls**. |
