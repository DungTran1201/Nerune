---
id: DATA-MIGRATIONS
title: Schema Migration Strategy
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# Schema Migrations (`schema_migrations`)

`initSchema(db)` tracks applied versions in `schema_migrations`:
- **Version `1` (`001_base_auth`)**: Core identity, sessions, reset tokens, encrypted secrets vault, audit logs.
- **Version `2` (`002_companion_domain`)**: Companion persona, skills, rules, tools, memories, conversations, chat messages, provider settings.
- **Version `3` (`003_conversation_multimodal`)**: Conversation pinning, archive, summary, and multimodal attachment columns.
- **Version `4` (`004_neural_memory_graph`)**: Additive Neural Memory Graph tables (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`) + idempotent backfill of legacy `memories` rows via `legacy_memory_id` (see [`ADR-0005`](../architecture/decisions/ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md) and [`D-MEM-004`](../../diagrams/data/D-MEM-004-neuron-synapse-graph-model.md)).
- **Version `5` (`005_autonomous_memory_engine`)**: Local-First Autonomous Memory Engine schema (`13` physical tables + `memory_claims_fts` FTS5 virtual table) with `VACUUM INTO` pre-migration snapshot, lossless `004 -> 005` backfill, deterministic topic/synapse normalization, and preserved `004` compatibility (`apps/desktop/electron/server/memory/migration-005.ts`).

All future migrations must be additive and backward-compatible with existing desktop `vrm.db` files.
