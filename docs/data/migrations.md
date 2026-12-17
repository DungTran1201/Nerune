---
id: DATA-MIGRATIONS
title: Schema Migration Strategy
domain: data
status: verified
owner: data-engineer
last_verified: 2026-12-16
---

# Schema Migrations (`schema_migrations`)

`initSchema(db)` (`apps/desktop/electron/server/database.ts` + `migrations/migrations-008-018.ts` + `memory/migration-005..007.ts`) tracks applied versions in `schema_migrations`:

- **Version `1` (`001_base_auth`)**: Core identity (`users`, `user_profiles`), sessions, password reset tokens, encrypted secrets vault, audit logs.
- **Version `2` (`002_companion_domain`)**: Companion persona (`agents`), skills, rules, tools, legacy memories, conversations, chat messages, provider settings.
- **Version `3` (`003_conversation_manager`)**: Conversation pinning, custom title protection (`is_pinned`, `title_customized`), and multimodal `attachments_json` on `chat_messages`.
- **Version `4` (`004_neural_memory_graph`)**: Legacy Neural Memory Graph tables (`memory_neurons`, `memory_synapses`, `memory_provenance`, `memory_neuron_versions`, `memory_embeddings`, `memory_index_outbox`) + idempotent backfill from `memories` (see [`ADR-0005`](../architecture/decisions/ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md)).
- **Version `5` (`005_autonomous_memory_engine`)**: Local-First Autonomous Memory Engine (`13` physical tables + `memory_claims_fts` FTS5 virtual table) with `VACUUM INTO` backup and lossless `004 -> 005` backfill (`memory/migration-005.ts`).
- **Version `6` (`006_document_ingestion`)**: Multimodal document ingestion (`memory_ingestion_batches`, `memory_source_documents`, `memory_document_chunks`, `memory_source_tombstones`) and evidence provenance columns (`memory/migration-006.ts`).
- **Version `7` (`007_ingest_pause_and_quota_cooldown`)**: Adds `paused` status support to ingestion batches and learning jobs (`memory/migration-007.ts`).
- **Version `8` (`008_user_profile_and_account_security`)**: Extended user profile fields, recovery keys, phone verification metadata, and `challenge_method`.
- **Version `9` (`009_model_manager`)**: `user_model_configs`, `user_model_preferences`, and `local_models` registry.
- **Version `10` (`010_model_usage_and_quotas`)**: `model_usage_logs` and initial quota tracking schema.
- **Version `11` (`011_agent_vision`)**: `vision_models`, `vision_model_configs`, and `vision_eval_runs` (YOLO ONNX Studio).
- **Version `12` (`012_resource_saver_mode`)**: Adds `resource_saver_json` to `user_model_preferences` and retires `user_model_quotas` ([`ADR-0019`](../architecture/decisions/ADR-0019-model-manager-resource-saver.md)).
- **Version `13` (`013_solaris_tool_library`)**: `solaris_tool_configs` and `solaris_tool_test_runs` ([`ADR-0020`](../architecture/decisions/ADR-0020-solaris-tool-library-domain-separation.md)).
- **Version `14` (`014_agent_galaxy_production`)**: Agent roles/lifecycle/layout metadata, per-agent skill/tool binding metadata, `agent_config_versions`, and `agent_templates`.
- **Version `15` (`015_skill_plugin_provenance`)**: Skill provenance columns (`plugin_id`, `plugin_name`, `source_path`).
- **Version `16` (`016_agent_solaris_tool_bindings`)**: Per-agent F13 Solaris tool authorization table (`agent_solaris_tool_bindings`, [`ADR-0021`](../architecture/decisions/ADR-0021-agent-f13-bridge-and-memory-tools.md)).
- **Version `17` (`017_context_management`)**: `context_management_configs` and `conversation_context_snapshots`.
- **Version `18` (`018_memory_and_context_indexes`)**: Strictly additive covering indexes on `memory_claims`, `working_memory_entries`, `memory_learning_jobs`, `memory_claim_index_outbox`, `memory_claim_synapses`, and `conversation_context_snapshots` ([`ADR-0022`](../architecture/decisions/ADR-0022-operational-hardening-acce-memory-sidecar-packaging.md)).
- **Version `19` (`019_hierarchical_memory_tree`)**: Adds hierarchical tree routing columns (`parent_topic_id`, `tree_path`, `tree_depth`, `active_claim_count`, `summary_text`, `centroid_json`) to `memory_topics` with automatic backfill, tree-leaf covering index `idx_memory_claims_tree_leaf`, and `UNION`-ready directional synapse indexes ([`ADR-0023`](../architecture/decisions/ADR-0023-hierarchical-tree-and-cross-branch-synapse-memory.md)).

All future migrations must be additive and backward-compatible with existing desktop `vrm.db` files.
