---
id: DIAG-DATA-INDEX
title: Data Architecture & Persistence Diagrams
domain: data
status: approved
owner: system-architect
last_verified: 2026-11-29
---

# Data Architecture & Persistence Diagrams

## Purpose
SQLite relational schema, Neural Memory Graph write/read/lifecycle/ERD models, memory retrieval/compression flow, and local persistence boundaries.

## Diagrams in Directory
- [`D-DATA-001`](D-DATA-001-companion-erd.md) — SQLite Companion & Identity Entity-Relationship Diagram
- [`D-DATA-002`](D-DATA-002-memory-data-flow.md) — Memory Retrieval & Compression Data Flow
- [`D-DATA-003`](D-DATA-003-persistence-flow.md) — Local Persistence Ownership & Config Flow
- [`D-MEM-001`](D-MEM-001-memory-write-sequence.md) — Neural Memory Write Path, Deduplication, Conflict Resolution & Outbox Sequence
- [`D-MEM-002`](D-MEM-002-memory-read-hybrid-retrieval.md) — Hybrid Memory Read Path, Degraded Fallback & MemoryCapsule Compilation
- [`D-MEM-003`](D-MEM-003-neuron-lifecycle-state.md) — Neuron Epistemic & Lifecycle State Machine
- [`D-MEM-004`](D-MEM-004-neuron-synapse-graph-model.md) — Neural Memory Graph ERD & Outbox Recovery Model

## Viewing Instructions
All diagrams in this directory are authored as Markdown files containing fenced `mermaid` code blocks for direct preview in VS Code, JetBrains IDEs, and GitHub. See [Diagrams Root README](../README.md) for preview extension setup.
