---
id: FEAT-007
title: "F07 — Memory and Privacy"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F07 — Memory and Privacy

## 1. Functional Scope & Purpose
F07 provides private, long-term memory retention for user preferences, facts, habits, and interactions. Memories are stored strictly locally in the user's SQLite database and are never sent to unconfigured cloud services.

## 2. Current Implementation
- **Data Categories:** `preference`, `fact`, `habit`, `interaction`.
- **Semantic Search:** In `companion-repository.ts:searchRelevantMemories()`, SQL keyword tokenization scores matching memories and returns the top 4 relevant items.
- **Privacy Gate:** If `agent.behaviorPreferences.memoryRetention` is set to `false`, memory search and context inclusion are completely bypassed.
- **User Control:** Users can view all memories in the Memory tab, add custom memories, delete specific items, or clear the entire memory vault.

## 3. Requirements & Acceptance Criteria
- AC-01: Memories must be stored locally in SQLite with category, confidence, and timestamp.
- AC-02: Memory inclusion in prompt context must be gated by the active agent's `memoryRetention` preference.
- AC-03: Deletion of memories must be instantaneous and irrevocable.
- AC-04: Failed memory operations must roll back local reactive state cleanly.

## Traceability & Cross-References

- **Feature ID**: `F-007` — **Memory Vault & Hybrid Retrieval**

### Related Diagrams
- **`D-DATA-001`** (SQLite Companion & Identity Entity-Relationship Diagram) — [`diagrams/data/D-DATA-001-companion-erd.md`](../../../diagrams/data/D-DATA-001-companion-erd.md)
- **`D-DATA-002`** (Memory Retrieval & Compression Data Flow) — [`diagrams/data/D-DATA-002-memory-data-flow.md`](../../../diagrams/data/D-DATA-002-memory-data-flow.md)

### Related Documents
- **`MEM-ENGINE-INDEX`** (Autonomous Companion Memory Engine Hub — **P00–P03 F07 Redesign**) — [`docs/memory-engine/README.md`](../../memory-engine/README.md)
- **`MEM-P01-SRS`** (P01 Autonomous Memory SRS & 5-Setting Matrix) — [`docs/memory-engine/p01-requirements/SRS.md`](../../memory-engine/p01-requirements/SRS.md)
- **`MEM-P02-SYS-ARCH`** (P02 System Architecture & Dual-Phase Cloud-First Sync) — [`docs/memory-engine/p02-architecture/SYSTEM-ARCHITECTURE.md`](../../memory-engine/p02-architecture/SYSTEM-ARCHITECTURE.md)
- **`MEM-P03-DB-DESIGN`** (P03 16-Table 3-Tier Database & Migration `005` Spec) — [`docs/memory-engine/p03-contracts/DATABASE-DESIGN.md`](../../memory-engine/p03-contracts/DATABASE-DESIGN.md)
- **`FEAT-007-NEURAL-REQ`** (Legacy Migration `004` Requirements — `F-MEM-01..F-MEM-06`) — [`docs/features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md`](NEURAL-MEMORY-REQUIREMENTS.md)
- **`AI-MEMORY`** (Hybrid Memory Retrieval & Context Compression) — [`docs/ai/memory/hybrid-retrieval.md`](../../ai/memory/hybrid-retrieval.md)
- **`DATA-ARCH`** (Local Data Architecture) — [`docs/data/data-architecture.md`](../../data/data-architecture.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/memory/retriever.py`](../../../services/ai-runtime/src/ycw_runtime/memory/retriever.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/memory/embeddings.py`](../../../services/ai-runtime/src/ycw_runtime/memory/embeddings.py)
- **Code**: [`apps/desktop/src/workspace/views/MemoryView.vue`](../../../apps/desktop/src/workspace/views/MemoryView.vue)
- **Test**: [`apps/desktop/tests/companion-memory.spec.ts`](../../../apps/desktop/tests/companion-memory.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_agent_tool_calling_and_memory.py`](../../../services/ai-runtime/tests/test_agent_tool_calling_and_memory.py)
