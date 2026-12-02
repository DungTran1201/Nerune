---
id: D-MEM-001
title: "Autonomous Memory Learning Pipeline, ChangeSet Validation & Index Outbox Sequence"
domain: memory
owner: ai-engineer
status: verified
last_updated: 2026-12-02
---

# Autonomous Memory Learning Pipeline, ChangeSet Validation & Index Outbox Sequence

> End-to-end non-blocking post-turn learning path (`AMEM-04`..`AMEM-07`, `AMEM-11`): Chat returns immediately while `LearningJobScheduler` delegates utterance classification to Python `MemoryAttentionRouter` over NDJSON and commits validated ChangeSets exclusively in TypeScript.

```mermaid
sequenceDiagram
    participant U as User / ChatView
    participant CP as TS Control Plane (ChatService)
    participant S as LearningJobScheduler
    participant PY as Python Sidecar (AttentionRouter)
    participant VAL as ChangeSetValidator
    participant INT as MemoryIntegrationService
    participant DB as SQLite vrm.db
    participant IDX as LocalIndexWorker

    U->>CP: POST /api/v1/chat/completions
    CP->>U: Stream SSE Assistant Reply (<5ms Enqueue Overhead)
    CP->>S: enqueueTurn(userUtterance, assistantReply, provenance)
    S->>DB: Insert memory_learning_jobs (status='pending', idempotent)

    Note over S,PY: Async Background Loop (Crash-Recoverable Leases)
    S->>PY: NDJSON memory_route_request (activeTopicsSummary)
    alt Sidecar Process Died (SIGKILL / Crash)
        S->>PY: Auto-respawn Python Sidecar or Fallback LocalAttentionRouter
    end
    PY-->>S: NDJSON memory_route_result (discard / working_memory / changeSet / forgetHint)

    alt Decision == working_memory
        S->>DB: WorkingMemoryService.upsertProposals (TTL capped)
    else Decision == changeSet
        S->>VAL: validate(userId, changeSet)
        Note over VAL: Check secrets, prompt injection, tombstones, PII policy, provenance trust cap
        VAL-->>S: ValidatedPlan (acceptedOps + rejectedReasons)
        S->>INT: integrateChangeSet(plan)
        INT->>DB: TX BEGIN -> Upsert Topic -> Dedup/Reinforce/Supersede/Contest Claim -> Evidence + Version -> Outbox
    else Decision == conversational_forget
        S->>DB: Enforce user_direct provenance -> Soft/Hard Forget
    end

    IDX->>DB: Claim memory_claim_index_outbox -> Rebuild FTS5 + 128-d Vector
```
