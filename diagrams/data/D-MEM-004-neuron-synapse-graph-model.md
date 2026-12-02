---
id: D-MEM-004
title: "Migration 005 3-Tier Memory Schema, Observatory Projection & Recovery Model"
domain: memory
owner: data-architect
status: verified
last_updated: 2026-12-02
---

# Migration 005 3-Tier Memory Schema, Observatory Projection & Recovery Model

> Maps the 13 physical tables + FTS5 virtual table into Tier A (authoritative knowledge & policies), Tier B (learning queue, audit & tombstones), and Tier C (disposable/rebuildable derived indexes via `/api/v1/admin/memory/reconcile`).

```mermaid
flowchart TB
    subgraph TierA["Tier A: Core Knowledge & Policies (8 Physical Tables)"]
        PROF["user_memory_profiles"]
        AGPOL["agent_memory_policies"]
        TOP["memory_topics"]
        CLM["memory_claims"]
        EVD["memory_evidence"]
        VER["memory_claim_versions"]
        SYN["memory_claim_synapses"]
        WM["working_memory_entries (Bounded TTL)"]
    end

    subgraph TierB["Tier B: Learning Queue, Audit & Tombstones (4 Physical Tables)"]
        JOBS["memory_learning_jobs (Lease & Dead-Letter)"]
        EVTS["memory_learning_events (Observatory Feed)"]
        OUTBOX["memory_claim_index_outbox (FTS + Vector Queue)"]
        TOMB["memory_tombstones (Zero-Plaintext SHA-256)"]
    end

    subgraph TierC["Tier C: Disposable Derived Indexes (1 Physical + 1 Virtual)"]
        EMB["memory_claim_embeddings (128-d Vector)"]
        FTS["memory_claims_fts (FTS5 Virtual Table)"]
    end

    subgraph Recovery["Recovery & Governance Flows"]
        SCHED["LearningJobScheduler"] -->|"Lease recovery on startup"| JOBS
        WORK["LocalIndexWorker"] -->|"Drain outbox"| OUTBOX
        WORK -->|"Incremental sync"| EMB
        WORK -->|"Incremental sync"| FTS
        ADMIN["POST /api/v1/admin/memory/reconcile"] -->|"Full rebuild"| TierC
        UI["MemoryView.vue (3D Observatory + Right Liquid Glass + Left Flyouts)"] -->|"Read-only projection + partitionBy + Governance"| TierA
        UI -->|"Inspect Learning Log"| EVTS
        EXPORT["Verified SHA-256 Export / Restore"] <-->|"Blocked by SHA-256 hash match"| TOMB
    end
```
