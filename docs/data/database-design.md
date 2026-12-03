---
id: DATA-DESIGN
title: SQLite Relational Schema Design
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# SQLite Schema (`database.ts`)

All companion and Neural Memory Graph tables reference `users(id)` with `ON DELETE CASCADE` so account deletion purges every dependent credential, agent, skill, rule, tool, legacy memory, neuron, synapse, provenance record, version history, embedding, outbox entry, conversation, and chat message atomically.

## Core & Neural Memory Graph Diagrams
- Companion & Identity ERD: [`D-DATA-001`](../../diagrams/data/D-DATA-001-companion-erd.md)
- Neural Memory Graph ERD (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`): [`D-MEM-004`](../../diagrams/data/D-MEM-004-neuron-synapse-graph-model.md)
- Detailed column & index specification: [`ARCH-NEURAL-MEMORY`](../architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md)
