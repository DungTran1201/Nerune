---
id: D-MEM-002
title: "Autonomous Hybrid Read Path, Policy Gate & Untrusted Capsule Compilation"
domain: memory
owner: ai-engineer
status: verified
last_updated: 2026-12-02
---

# Autonomous Hybrid Read Path, Policy Gate & Untrusted Capsule Compilation

> Read sequence for both automatic prompt composition (`ContextComposerService`) and on-demand agent recall (`ToolExecutor.memory_recall`), with identical `<memory_capsule>` assembly across providers (`AMEM-08`, `AMEM-11`).

```mermaid
sequenceDiagram
    participant C as ContextComposer / ToolExecutor
    participant P as MemoryPolicyService (5-Setting Matrix)
    participant R as AutonomousRetrievalService
    participant DB as SQLite (FTS5 + Vectors + Synapses + WM)

    C->>P: getEffectivePolicy(userId, agentId, incognito)
    alt Usage Disabled (Global=false OR Agent=false OR Retention=false OR Incognito)
        P-->>C: Empty Capsule (Usage Blocked)
    else Usage Enabled
        P-->>C: EffectivePolicy (allowUserGlobal + allowAgentScoped)
        C->>R: retrieve(userId, query, { topK, maxChars })
        R->>DB: Load active working_memory_entries (TTL > now)
        R->>DB: FTS5 MATCH candidates + Vector 128-d candidates
        alt Vector / Graph Index Missing or Fault
            R->>DB: Degraded Lexical Scan + Flag degradedModes
        else Indexes Healthy
            R->>DB: 2-Hop BFS over memory_claim_synapses
        end
        R->>R: Score & Filter Visibility/Trust -> Escape XML Injections
        R-->>C: AutonomousMemoryCapsuleDTO (<memory_capsule> XML + claimIds)
    end
```
