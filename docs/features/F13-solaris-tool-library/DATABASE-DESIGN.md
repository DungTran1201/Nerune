---
id: FEAT-013-DB
title: "F13 Solaris — Database Design (Migration 013)"
domain: features
owner: data-engineer
status: approved
last_updated: 2026-12-10
---

# Solaris — Database Design (`Migration 013`)

## 1. Additive Migration Strategy

Migration `013_solaris_tool_library` is strictly additive in `apps/desktop/electron/server/database.ts`. Legacy tables `tools` and `agent_tools` are **untouched**.

## 2. Tables

### `solaris_tool_configs`
Stores user-specific parameter ceilings/settings per system-managed tool.
- `user_id TEXT NOT NULL` (FK `users(id) ON DELETE CASCADE`)
- `tool_id TEXT NOT NULL`
- `config_json TEXT NOT NULL DEFAULT '{}'`
- `schema_version INTEGER NOT NULL DEFAULT 1`
- `updated_at TEXT NOT NULL`
- `PRIMARY KEY (user_id, tool_id)`

### `solaris_tool_test_runs`
Stores bounded, sanitized recent execution records for Test Playground history (pruned to latest 25 per `(user_id, tool_id)`).
- `id TEXT PRIMARY KEY`
- `user_id TEXT NOT NULL` (FK `users(id) ON DELETE CASCADE`)
- `tool_id TEXT NOT NULL`
- `status TEXT NOT NULL` (`'success' | 'error'`)
- `duration_ms INTEGER NOT NULL DEFAULT 0`
- `input_summary_json TEXT NOT NULL DEFAULT '{}'`
- `result_summary_json TEXT NOT NULL DEFAULT '{}'`
- `error_code TEXT`
- `error_message TEXT`
- `executed_at TEXT NOT NULL`
- Index: `idx_solaris_test_runs_user_tool_time ON solaris_tool_test_runs(user_id, tool_id, executed_at DESC)`
