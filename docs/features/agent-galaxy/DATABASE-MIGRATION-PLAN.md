---
id: FEAT-AGX-DB-MIGRATION
title: "SOLARIS Agent Galaxy — Database Schema & Migration Plan"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Database Schema & Migration `014_agent_galaxy_production`

Implemented additively in `apps/desktop/electron/server/database.ts` (`runMigration014`). No existing tables are dropped and existing user rows are preserved and backfilled idempotently.

## Schema Changes

1. **`agents`**
   - Added `role TEXT NOT NULL DEFAULT 'Personal Companion'`
   - Added `status TEXT NOT NULL DEFAULT 'active'`
   - Added `archived_at TEXT`
   - Added `galaxy_layout_json TEXT`

2. **`skills`**
   - Added `source TEXT NOT NULL DEFAULT 'user'`
   - Added `version TEXT NOT NULL DEFAULT '1.0.0'`
   - Added `global_status TEXT NOT NULL DEFAULT 'active'`

3. **`tools`**
   - Added `execution_source TEXT NOT NULL DEFAULT 'f08-companion'`
   - Added `source_type TEXT NOT NULL DEFAULT 'user-custom'`

4. **`agent_skills` Binding Upgrades**
   - Added `id TEXT`, `enabled INTEGER NOT NULL DEFAULT 1`, `priority INTEGER NOT NULL DEFAULT 1`, `position INTEGER NOT NULL DEFAULT 0`, `instruction_override TEXT`, `updated_at TEXT`
   - Backfilled deterministic IDs (`asb_<hash>`) and initial positions for pre-existing bindings.

5. **`agent_tools` Binding Upgrades**
   - Added `id TEXT`, `enabled INTEGER NOT NULL DEFAULT 1`, `priority INTEGER NOT NULL DEFAULT 1`, `confirmation_policy TEXT NOT NULL DEFAULT 'inherit'`, `updated_at TEXT`
   - Backfilled deterministic IDs (`atb_<hash>`) for pre-existing bindings.

6. **New Tables**
   - `agent_config_versions (id, agent_id, user_id, version_number, label, snapshot_json, created_by, created_at)`
   - `agent_templates (id, user_id, name, role, description, personality, conversational_style, system_instructions, preferred_provider, preferred_model, behavior_preferences_json, skill_ids_json, tool_ids_json, rule_ids_json, created_at, updated_at)`
   - Migration `015_skill_plugin_provenance`: adds `plugin_id`, `plugin_name`, `source_path` to `skills`.
   - Migration `016_agent_solaris_tool_bindings`: adds `agent_solaris_tool_bindings (id, user_id, agent_id, tool_id, enabled, priority, confirmation_policy, created_at, updated_at)` with `UNIQUE(user_id, agent_id, tool_id)` keeping F13 Solaris tool bindings isolated from F08 `agent_tools` (`ADR-0021`).
