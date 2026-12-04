---
id: MEM-P01-VISION
title: "P01 Product Vision — Autonomous Companion Memory Engine"
domain: requirements
owner: product-owner
status: draft
last_updated: 2026-12-01
---

# P01 Product Vision — Autonomous Companion Memory Engine

## 1. The Core Metaphor: Raising a 5-Year-Old Companion

Traditional AI memory systems treat memory like a database form where users type records into rows and manually wire edges. That model breaks immersion and turns a companion into a clumsy note-taking app.

In **YourCustomWaifu**, the Large Language Model arrives with broad world knowledge—like a bright 5-year-old child—but **zero personal memory of you**. As you converse, teach, correct mistakes, share preferences, and collaborate across tasks and devices, the Companion autonomously forms its own structured long-term memory graph:

- You do **not** open a spreadsheet to insert a Neuron or draw a Synapse.
- You **talk to, nurture, correct, and set boundaries with** your companion.
- You open the **Memory Observatory** to inspect *what* the companion believes, *why* it believes it (provenance & evidence), *which agent/tool* taught it, *how* concepts connect, and—when needed—command it to **hide** or **forget** something permanently.

---

## 2. Eight Immutable Product Principles

| # | Principle | Operational Meaning |
|---|---|---|
| **P1** | **ONE USER = ONE MEMORY GRAPH** | A user's identity owns a single logical Memory Graph regardless of how many Agents, Personas, Skills, Tools, or Devices they use. |
| **P2** | **Model & Provider Portability** | Switching from Gemini to OpenAI, Anthropic, or a local model preserves 100% of long-term knowledge via provider-independent Topic/Claim/Synapse representations and compiled `<memory_capsule>` blocks. |
| **P3** | **Autonomous Curation Over User CRUD** | Agents proactively decide what is durable knowledge vs small talk via `MemoryAttentionRouter`. Users never create, edit, confirm, or wire Graph Nodes/Edges directly. |
| **P4** | **Signal Over Noise (Anti-Bloat)** | Short-lived task instructions go to TTL-bounded **Working Memory** (`working_memory_entries`); filler greetings and transient chatter are dropped cleanly. Quality beats node count. |
| **P5** | **Nurturing Through Feedback & Governance** | Users shape memory through natural conversation, `corroborate / contest` feedback, `Hide/Exclude`, `Soft Forget` (recoverable grace period), `Hard Forget` (irreversible purge + Tombstone), and `Conversational Forget`. |
| **P6** | **Full Epistemic Traceability** | Every persistent Claim carries `provenance_source`, `trust_state`, `lifecycle_state`, immutable Evidence excerpts, and Version History. |
| **P7** | **AI Proposes — Control Plane Governs** | Python AI Sidecar outputs strictly non-authoritative `MemoryChangeSet` proposals; only the TypeScript Control Plane validates policy, sanitizes untrusted text, signs tombstones, and commits to storage. |
| **P8** | **Zero Privilege Escalation from Memory** | Memory is strictly `<memory_capsule trust="untrusted_data">`. No recalled claim or external document may execute a tool, bypass Rules/Security policies, or override system instructions. |

---

## 3. Multi-Device Cloud-First Horizon

Desktop users frequently switch machines or re-install clients, and future companion surfaces (desktop Workspace, independent Stage, and Cloud Sync nodes) share one user account. Therefore, **User Memory Identity is designed Cloud-first Authoritative** with local SQLite acting as a fast WAL offline-capable cache, FTS5/vector accelerator, and durable Outbox queue (`ADR-0010`), transitioning cleanly from Phase A (Local Authoritative Bridge) to Phase B (Cloud Authoritative Sync) without schema breakage.

---

## 4. Product Scope Boundaries (Aligned with `AGENTS.md`)

- **In Scope**: Autonomous conversational learning, Working Memory TTL, cross-agent/provider memory continuity, 5-setting learning & usage privacy matrix, Read-Only Memory Observatory (6 UI areas), Hide/Soft/Hard/Conversational Forget, Signed Tombstones, Verified Backup/Restore, Async Learning Queue, and Cloud-first Sync Contracts.
- **Out of Scope**: Project management / Git UI inside memory, code-editor indexing pipelines, anime artwork stored in memory chatspace, arbitrary LLM self-executing tool triggers stored as memories, or user-authored raw SQL/Cypher/Node-Editor Graph CRUD.
