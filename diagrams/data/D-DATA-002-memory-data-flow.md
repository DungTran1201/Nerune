---
id: D-DATA-002
title: "Autonomous Memory Retrieval & Context Composition Data Flow"
domain: data
owner: ai-engineer
status: verified
last_updated: 2026-12-02
---

# Autonomous Memory Retrieval & Context Composition Data Flow

> Shows how chat turns retrieve Working Memory + Durable Claims across the 5-Setting Policy Matrix into an untrusted `<memory_capsule>` block delivered identically to `openai`, `anthropic`, and `gemini`.

```mermaid
flowchart LR
    U["User Turn + Conversation + Agent"] --> CTX["ContextComposerService"]
    CTXTGL["Policy Matrix Check"] -->|"globalUsage AND agentContext AND memoryRetention"| WGATE{"Policy Allows Usage?"}
    CTXTGL -.-> CTX
    WGATE -->|"false / incognito"| EMPTY["Skip Durable & Working Injection"]
    WGATE -->|"true"| RET["AutonomousRetrievalService"]

    subgraph SQLiteRead["Local SQLite vrm.db (Read Path)"]
        WM["working_memory_entries (non-expired TTL)"]
        FTS["memory_claims_fts MATCH"]
        VEC["memory_claim_embeddings (128-d Cosine)"]
        SYN["memory_claim_synapses (2-Hop BFS)"]
        CLAIMS["memory_claims (Visibility & Trust Filter)"]
    end

    RET --> WM
    RET --> FTS
    RET --> VEC
    RET --> SYN
    RET --> CLAIMS

    FTS -.->|"If FTS fault"| FALLBACK["Lexical Token Fallback (Degraded Mode)"]
    CLAIMS --> SCORE["5-Factor Ranker: Lexical + Vector + Graph + Recency + Trust/Confidence"]
    FALLBACK --> SCORE
    WM --> CAPSULE["Untrusted MemoryCapsule Compiler (XML Escape + Token Budget)"]
    SCORE --> CAPSULE

    CAPSULE --> PROMPT["Assembled System Prompt (Untrusted Memory Fence)"]
    EMPTY --> PROMPT
    PROMPT --> ROUTER["Python Sidecar Gateway / ModelProviderRouter"]
    ROUTER --> PROVIDERS["OpenAI / Anthropic / Gemini (Identical Capsule Recall Parity)"]
```
