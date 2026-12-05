---
id: DATA-DESIGN
title: SQLite Relational Schema Design
domain: data
status: verified
owner: data-engineer
last_verified: 2026-12-05
---

# SQLite Schema (`database.ts`)

All companion and Neural Memory Graph tables reference `users(id)` with `ON DELETE CASCADE` so account deletion purges every dependent credential, agent, skill, rule, tool, legacy memory, neuron, synapse, provenance record, version history, embedding, outbox entry, conversation, model parameter configuration, and chat message atomically.

## Model Manager Tables (Migration 009)
- `user_model_configs`: Per-user, per-`(provider, model_id)` inference parameters (`parameters_json`), display label, and default flag (`ON DELETE CASCADE` to `users(id)`).
- `user_model_preferences`: Per-user fallback policy (`auto_fallback_to_local`, `preferred_fallback_model_id`).
- `local_models`: Machine-local open-weight catalog & installation state (`qwen3-0.6b`, `qwen3-1.7b`), disk path, download byte progress, SHA-256 metadata, and latest hardware eligibility snapshot.

## Core & Neural Memory Graph Diagrams
- Companion & Identity ERD: [`D-DATA-001`](../../diagrams/data/D-DATA-001-companion-erd.md)
- Neural Memory Graph ERD (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`): [`D-MEM-004`](../../diagrams/data/D-MEM-004-neuron-synapse-graph-model.md)
- Detailed column & index specification: [`ARCH-NEURAL-MEMORY`](../architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md)
