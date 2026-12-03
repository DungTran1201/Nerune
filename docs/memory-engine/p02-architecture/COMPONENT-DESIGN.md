---
id: MEM-P02-COMPONENT-DESIGN
title: "P02 Component Design — Services, Hardened Tool Boundary & 6-Area Observatory"
domain: architecture
owner: fullstack-engineer
status: draft
last_updated: 2026-12-01
---

# P02 Component Design

## 1. Diagram 7 — TypeScript Control Plane Component Wiring

```mermaid
flowchart TB
    subgraph HTTP ["Fastify v1 HTTP Surface"]
        ChatR["chat.routes.ts<br/>(No Sync Extraction)"]
        ObsR["memory-observatory.routes.ts<br/>(Read-Only + Governance Only)"]
        AdminR["admin-memory.routes.ts<br/>(/api/v1/admin/memory/reconcile)"]
        LegacyR["companion.routes.ts / memory-graph.routes.ts<br/>(410 GONE Tombstone Stubs)"]
    end

    subgraph Services ["Memory Domain Services (TS)"]
        PolicySvc["MemoryPolicyService<br/>(5-Setting Matrix)"]
        Composer["ContextComposerService<br/>(Graph + WorkingMem + Capsule)"]
        ToolExec["ToolExecutor<br/>(Hardened memory_recall)"]
        Scheduler["LearningJobScheduler<br/>(Async Enqueue)"]
        Validator["ChangeSetValidator<br/>(Sole SQLite Mutator)"]
        GovSvc["MemoryGovernanceService<br/>(Hide | Soft | Hard | Restore)"]
    end

    ChatR --> Composer & Scheduler
    ObsR --> PolicySvc & GovSvc
    AdminR --> Reconciler["IndexReconcileWorker"]
    ToolExec --> Composer
    Scheduler --> |"NDJSON v1.1"| Sidecar["Python MemoryAttentionRouter"]
    Sidecar --> |"MemoryChangeSet"| Validator
```

---

## 2. Diagram 8 — Hardened Retrieval & `memory_recall` Unified Pipeline

Both pre-turn system prompt assembly and mid-turn `memory_recall` tool calls flow through one unified policy + sanitization funnel (`BR-MEM-05`, `BR-MEM-06`, `BR-MEM-09`):

```mermaid
flowchart LR
    Call1["ContextComposer<br/>(Pre-Turn Prompt)"] --> Gate{"Effective Usage Enabled?<br/>(globalUsage && agent.memoryContext && !incognito)"}
    Call2["ToolExecutor.memory_recall<br/>(Rewired from legacy listMemories)"] --> Gate

    Gate -->|"false"| Empty["Return Empty Policy Notice"]
    Gate -->|"true"| Fetch["Fetch Active Claims<br/>visibility != user_private<br/>trust != soft_forgotten, retracted<br/>Check sensitiveMemoryPolicy<br/>Check ttl_expires_at"]
    Fetch --> Score["Hybrid Ranker<br/>Lexical FTS5 + Vector Cosine<br/>+ Trust Multiplier + 1-Hop Synapses"]
    Score --> Scrub["Sanitize Control Delimiters<br/>+ Inject Conflict Notices"]
    Scrub --> Wrap["Wrap in &lt;memory_capsule trust='untrusted_data'&gt;"]
```

---

## 3. Diagram 9 — 6-Area Read-Only Memory Observatory UI Architecture (`MemoryView.vue`)

Legacy CRUD modals (`Add Memory`, `Edit Neuron Text`, `Confirm Node`, `Add/Delete Synapse`) are removed completely. `MemoryView.vue` becomes an inspection and nurturing governance console split into **6 explicit areas**:

| Area | Component Responsibility | Allowed Actions |
|---|---|---|
| **1. Overview & Policy Matrix** | Displays graph health metrics (`topics`, `corroborated`, `unverified`, `contested`, `working_memory`, sync status) + the 5 toggles (`globalLearningEnabled`, `globalMemoryUsageEnabled`, `sensitiveMemoryPolicy`, per-agent `memoryContextEnabled` / `memoryLearningEnabled`). | Toggle privacy/learning switches cleanly. |
| **2. Topics & Claims Explorer** | Searchable, filterable accordion/cards grouped by Topic (`provenance_source`, `trust_state`, `visibility_scope`, `learned_by_agent_id`). | `Corroborate / Contest` feedback, `Hide / Unhide`, `Soft Forget`, `Hard Forget`. **Zero inline text edit.** |
| **3. Evidence & Version Inspector** | Drawer showing immutable turn excerpts, timestamps, `provenance_source`, and chronological `memory_claim_versions` diffs. | Read-only audit + jump to source conversation. |
| **4. Learning Activity & Conflicts Log** | Live stream of `memory_learning_events`, skipped filler counts, active Working Memory TTL countdowns, and `contested` conflicts. | Resolve conflict (`prefer A`, `prefer B`, or mark resolved), inspect job status. |
| **5. Read-Only Interactive Neural Graph** | Canvas/force-layout inspection of Topic & Claim nodes and typed Synapses, highlighting cross-agent vs `user_private` visibility. | Pan, zoom, filter by Topic/Trust, inspect node -> triggers Governance drawer. **Zero node/edge creation.** |
| **6. Trash & Verified Restore Center** | Lists `soft_forgotten` claims with `days_remaining` countdown (default 30d) + Verified Export & Verified Restore dropzone. | `Restore from Trash`, `Purge Now (Hard Forget)`, `Download Verified Export`, `Upload Verified Backup`. |

```mermaid
flowchart TB
    Store["Pinia Observatory Store<br/>(store.ts refactored)"]
    Area1["Area 1: Overview &<br/>5-Setting Matrix"]
    Area2["Area 2: Topics & Claims<br/>Read-Only Explorer"]
    Area3["Area 3: Evidence &<br/>Version History Drawer"]
    Area4["Area 4: Learning Log,<br/>Conflicts & Working Mem"]
    Area5["Area 5: Interactive<br/>Read-Only Graph Canvas"]
    Area6["Area 6: Soft-Forget Trash<br/>& Verified Restore"]

    Store --> Area1 & Area2 & Area3 & Area4 & Area5 & Area6
    Area2 & Area5 --> |"Select Claim"| Area3
    Area2 --> |"Hide / Soft Forget / Hard Forget"| API["/api/v1/memory/*<br/>Governance Endpoints"]
    Area6 --> |"Restore / Export / Import"| API
```
