---
id: ADR-0009
title: "ADR-0009: Removal of User Graph CRUD & Adoption of 6-Area Read-Only Observatory"
domain: architecture
owner: fullstack-engineer
status: accepted
last_updated: 2026-12-01
---

# ADR-0009: Removal of User Graph CRUD & Adoption of 6-Area Read-Only Observatory

## Status
Accepted (2026-12-01) — Supersedes manual CRUD flows in [ADR-0005](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md)

## Context
`MemoryView.vue:147-235`, `companion.routes.ts:135-181`, and `memory-graph.routes.ts` expose full direct CRUD (`POST/PATCH/DELETE` neurons, manual synapses, manual confirmation toggles). This turns a natural companion into a manual database editor and bypasses provenance & extraction pipelines.

## Problem
How should users inspect, supervise, correct, and prune companion memories if raw CRUD endpoints and modals are removed?

## Options Considered
1. **Option A — Keep Dual Manual + Autonomous CRUD**: Guarantees schema/provenance bypasses and encourages unnatural manual editing.
2. **Option B — Read-Only Observatory + Explicit Governance Actions (Selected)**: Eliminate all direct Node/Claim/Synapse creation and text editing; replace with conversational nurturing, feedback (`corroborate | contest`), visibility (`hide | unhide`), forgetting (`soft | hard`), and Verified Restore.

## Decision
1. Freeze and return `410 Gone` (`MEM_DIRECT_CRUD_DISABLED`) for `/api/v1/memories*` CRUD and raw `POST/PATCH/DELETE /api/v1/memory-graph/{neurons,synapses}*` in P04+.
2. Replace `MemoryView.vue` with the **6-Area Read-Only Observatory** (`Overview & Settings Matrix`, `Topics & Claims Explorer`, `Evidence & Version Inspector`, `Learning Log & Conflicts`, `Interactive Read-Only Graph`, `Trash & Verified Restore`).
3. Corrections occur through natural conversation or conflict resolution feedback—preserving full evidence and version history.

## Consequences
- Zero un-evidenced manual database mutations.
- Clear mental model matching the "raising a 5-year-old child" vision (`MEM-P01-VISION`).

## Compliance & Verification
- Verified by `AC-MEM-02` and `AC-MEM-13`.
