---
id: D-MEM-002
title: Hybrid Memory Read Path, Degraded Fallback & MemoryCapsule Compilation
domain: data
type: sequence
status: verified
owner: ai-engineer
related_docs:
  - docs/architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md
  - docs/architecture/decisions/ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md
  - docs/features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md
related_features:
  - F07-MEMORY
  - F06-CHAT
last_verified: 2026-11-29
---

# Hybrid Memory Read Path, Degraded Fallback & MemoryCapsule Compilation (`D-MEM-002`)

## Purpose
Shows how a new conversation query retrieves scoped active neurons using Lexical, Semantic Vector, and Bounded Graph (`<= 2` hops) expansion, degrades gracefully when secondary indexes or the Python Sidecar fail, and compiles a prompt-injection-safe `MemoryCapsule` for any LLM provider.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant Chat as ChatRoutes / ContextComposer (TS)
    participant Ret as HybridMemoryRetrievalService (TS)
    participant DB as SQLite WAL (vrm.db)
    participant Graph as GraphIndexer (Bounded BFS <=2 hops)
    participant Comp as MemoryContextCompiler (TS)
    participant LLM as Any LLM Provider (Gemini/OpenAI/Anthropic/Ollama)

    User->>Chat: Send prompt in conversation
    Chat->>Ret: retrieve(userId, agentId, query, topK=8, maxChars=1600)
    Ret->>DB: Fetch active neurons (user_id, agent scope, privacy != 'restricted', unexpired)
    Ret->>Ret: Compute Lexical token/phrase overlap scores
    alt Embeddings available in memory_embeddings
        Ret->>DB: Load 128-d L2 vectors for candidate set
        Ret->>Ret: Compute cosine similarity
    else Vector missing or degraded
        Note over Ret: Record degradedMode='semantic_fallback'; redistribute weight to lexical
    end
    alt Graph index healthy
        Ret->>Graph: expandNeighborhood(seedNeuronIds, maxDepth=2, maxVisited=40)
        Graph->>DB: Traverse active memory_synapses with cycle-safe visited set
        Graph-->>Ret: Connected neurons + supporting/contradicting synapses
    else Graph traversal error
        Note over Ret: Record degradedMode='graph_fallback'; continue with seed neurons
    end
    Ret->>Ret: Rank by composite score (lexical + semantic + graph + epistemic*confidence + importance + recency)
    Ret->>DB: Touch last_accessed_at & access_count on selected top-K
    Ret->>Comp: compileCapsule(rankedNeurons, synapses, maxChars=1600)
    Comp->>Comp: Strip injection delimiters + tag epistemic status + wrap <memory_capsule trust="untrusted_data">
    Comp-->>Chat: MemoryCapsule (provider-independent)
    Chat->>LLM: Execute chat turn with sandboxed MemoryCapsule
    LLM-->>User: Personalized response grounded in Neural Memory Graph
```

## Components
- **HybridMemoryRetrievalService**: Combines lexical, 128-d cosine similarity, bounded 2-hop graph expansion, epistemic confidence weighting, importance, and recency with explainable `scoreBreakdown`.
- **GraphIndexer**: Prevents runaway traversal via `maxDepth = 2`, `maxVisited = 40`, and `visited` cycle guard.
- **MemoryContextCompiler**: Enforces token/character budget, flags `contradicts` warnings, excludes `restricted` memories, and isolates recalled text inside an untrusted data boundary.
