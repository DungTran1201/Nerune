---
id: MEM-P02-LEARNING-PIPELINE
title: "P02 Memory Learning Pipeline — Hot-Path, Attention Router, ChangeSet & Forget"
domain: architecture
owner: ai-engineer
status: draft
last_updated: 2026-12-01
---

# P02 Memory Learning & Governance Pipelines

## 1. Diagram 10 — Hot-Path Zero-Lag Chat Execution Sequence

During live conversation streaming, synchronous memory extraction is **eliminated** (`0 ms` extraction overhead before first token):

```mermaid
sequenceDiagram
    participant U as User (UI)
    participant API as chat.routes.ts
    participant CC as ContextComposerService
    participant DB as SQLite WAL
    participant PY as Python Sidecar (LLM Stream)
    participant Q as LearningJobScheduler

    U->>API: POST /api/v1/chat/stream (message)
    API->>API: Check provenance = user_direct & !incognito
    alt User-Direct Conversational Forget Detected
        API->>DB: Run Governed Conversational Forget Plan
    end
    API->>CC: prepareContext(userId, agent, message)
    CC->>DB: Read active WorkingMemory (ttl > now) + Hybrid Claims (<=50ms)
    CC-->>API: MemoryCapsule (trust="untrusted_data")
    API->>PY: chat_request (systemPrompt + capsule + tools)
    PY-->>U: Stream tokens smoothly (SSE)
    Note over API,Q: Post-Stream Async Boundary
    API->>Q: Enqueue memory_learning_jobs (if effectiveLearning == true)
```

---

## 2. Diagram 11 — Async `MemoryAttentionRouter` Decision Pipeline

Executed asynchronously by `LearningJobScheduler` via NDJSON `v1.1` `memory_route_request`:

```mermaid
flowchart TD
    Job["Async Learning Job<br/>(user turn + assistant turn + attachments metadata)"]
    Check{"effectiveLearning &&<br/>!incognito &&<br/>!duplicateIdempotency?"}
    Drop["Skip cleanly (No DB Write)"]
    Router["Python MemoryAttentionRouter"]

    Check -->|"No"| Drop
    Check -->|"Yes"| Router
    Router --> Route{"Decision Classification"}

    Route -->|"small_talk / filler / low salience (<0.45)"| Discard["Action: discard<br/>(Record counter metric only)"]
    Route -->|"session_task / temporary format / transient debug"| WM["Action: working_memory_upsert<br/>(TTL <= 24h / session_end)"]
    Route -->|"durable preference / identity / goal / constraint / update"| CS["Action: propose_changeset<br/>(MemoryChangeSet v1.1)"]
    Route -->|"user_direct forget intent missed inline"| CF["Action: propose_forget<br/>(Requires user_direct provenance)"]
```

---

## 3. Diagram 12 — `ChangeSetValidator` Transaction & Conflict Resolution Flow

```mermaid
flowchart TD
    CS["Incoming MemoryChangeSet Proposal"]
    V1{"JSON Schema Valid &<br/>user_id Matches Job?"}
    V2{"Sensitive Policy Gate<br/>(block | redact | allow)"}
    V3{"Matches memory_tombstones<br/>(claim_id or content_hmac)?"}
    V4{"Slot / Semantic Match<br/>with Active Claim?"}

    Fail["Reject & Log Validation Error<br/>(memory_learning_events)"]
    SkipTomb["Suppress Resurrection (No-Op)<br/>(Audit: blocked_by_tombstone)"]
    Insert["Create/Promote Claim +<br/>Immutable Evidence + Topic"]
    Conflict{"Update Type?"}
    Supersede["Old Claim -> retracted +<br/>contradicts Synapse + Version"]
    Contest["Keep Both -> contested +<br/>Surface in Observatory"]
    Outbox["Atomic Write:<br/>memory_index_outbox +<br/>memory_sync_outbox"]

    CS --> V1
    V1 -->|"No"| Fail
    V1 -->|"Yes"| V2
    V2 -->|"Blocked"| Fail
    V2 -->|"Pass"| V3
    V3 -->|"Yes"| SkipTomb
    V3 -->|"No"| V4
    V4 -->|"No conflict"| Insert --> Outbox
    V4 -->|"Conflict"| Conflict
    Conflict -->|"Clear replacement"| Supersede --> Outbox
    Conflict -->|"Ambiguous"| Contest --> Outbox
```

---

## 4. Diagram 13 — Conversational Forget Guard & 12-Target Hard Forget Purge Sequence

```mermaid
sequenceDiagram
    participant Src as Input Source
    participant Guard as ConversationalForgetGuard
    participant Gov as HardForgetPurgeCoordinator
    participant DB as SQLite 12 Targets
    participant Tomb as memory_tombstones

    Src->>Guard: Forget command phrase detected
    alt provenance_source != "user_direct" (URL / File / Tool / Model)
        Guard-->>Src: BLOCKED (security telemetry event logged; zero mutation)
    else provenance_source == "user_direct"
        Guard->>Gov: Execute Soft Forget (default) OR Confirmed Hard Forget
        Gov->>DB: BEGIN IMMEDIATE TX
        Gov->>DB: Purge (1) claims, (2) versions, (3) evidence, (4) synapses, (5) orphan topics
        Gov->>DB: Purge (6) FTS5 index, (7) embeddings, (8) working_memory
        Gov->>DB: Redact (9) learning_events, (10) pending jobs, (11) sync_outbox, (12) index_outbox/caches
        Gov->>Tomb: Insert zero-plaintext HMAC tombstone (claim_id, hmac_digest)
        Gov->>DB: COMMIT + Trigger WAL checkpoint
    end
```
