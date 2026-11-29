---
id: D-DATA-002
title: Memory Retrieval & Compression Data Flow
domain: data
type: dataflow
status: verified
owner: data-engineer
related_docs:
  - docs/data/data-architecture.md
  - docs/features/F07-memory/SPEC.md
related_features:
  - F07-MEMORY
  - F06-CHAT
last_verified: 2026-11-29
---

# Memory Retrieval & Compression Data Flow

## Purpose
Shows how TypeScript retains sole ownership of SQLite memory storage while Python performs stateless hybrid vector/lexical scoring and prompt compression.

## Diagram

```mermaid
flowchart LR
    SQLite[("SQLite memories table (TS Owner)")] -->|"listMemories(userId, agentId, limit=50)"| ContextSvc["ContextComposerService (TS)"]
    ContextSvc -->|"NDJSON chat_request / memory_rank_request"| PyRet["MemoryRetriever (Python)"]
    PyRet -->|"HashedBoWEmbeddings + ComputeBackend cosine"| PyRet
    PyRet -->|"Lexical + Vector + Confidence Scoring -> maxChars budget"| Prompt["System Prompt Context"]
    Note["Zero SQLite DB or disk cache inside Python"] -.-> PyRet
```

## Components
- CompanionRepository: Stores, updates, deletes, and timestamps `last_recalled_at` strictly in SQLite.
- MemoryRetriever: Ranks candidates in memory and enforces `maxChars` token/character bounds.

## Traceability & Cross-References

### Related Features
- **`F-007`** (Memory Vault & Hybrid Retrieval) — [`FEAT-007` | `docs/features/F07-memory/SPEC.md`](../../docs/features/F07-memory/SPEC.md)

### Related Documents
- **`AI-MEMORY`** (Hybrid Memory Retrieval & Context Compression) — [`docs/ai/memory/hybrid-retrieval.md`](../../docs/ai/memory/hybrid-retrieval.md)
- **`FEAT-007`** (F07 — Memory and Privacy) — [`docs/features/F07-memory/SPEC.md`](../../docs/features/F07-memory/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/memory/retriever.py`](../../services/ai-runtime/src/ycw_runtime/memory/retriever.py)
- **Test**: [`apps/desktop/tests/companion-memory.spec.ts`](../../apps/desktop/tests/companion-memory.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_agent_tool_calling_and_memory.py`](../../services/ai-runtime/tests/test_agent_tool_calling_and_memory.py)
