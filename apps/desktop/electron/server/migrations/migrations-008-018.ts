import type { DatabaseSync } from "node:sqlite";
import type { TopicDomainKind } from "@vrm/platform-contracts";
import { computeDeterministicEmbedding } from "../memory/indexers.js";
import {
  buildBranchSummaryText,
  computeBatchCentroid,
  deriveTopicTreePath,
  MAX_TREE_DEPTH,
  TOPIC_SPLIT_THRESHOLD,
} from "../memory/tree-hierarchy.js";

export function runMigration019(db: DatabaseSync): void {
  const ensureColumn = (table: string, column: string, ddl: string) => {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };

  db.exec("BEGIN IMMEDIATE");
  try {
    ensureColumn("memory_topics", "parent_topic_id", "parent_topic_id TEXT");
    ensureColumn(
      "memory_topics",
      "tree_path",
      "tree_path TEXT NOT NULL DEFAULT '/'",
    );
    ensureColumn(
      "memory_topics",
      "tree_depth",
      "tree_depth INTEGER NOT NULL DEFAULT 1",
    );
    ensureColumn(
      "memory_topics",
      "active_claim_count",
      "active_claim_count INTEGER NOT NULL DEFAULT 0",
    );
    ensureColumn(
      "memory_topics",
      "summary_text",
      "summary_text TEXT NOT NULL DEFAULT ''",
    );
    ensureColumn("memory_topics", "centroid_json", "centroid_json TEXT");

    const topicsTableExists = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memory_topics'",
      )
      .get();

    if (topicsTableExists) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_memory_topics_user_tree_path
          ON memory_topics(user_id, tree_path);
        CREATE INDEX IF NOT EXISTS idx_memory_topics_user_parent
          ON memory_topics(user_id, parent_topic_id);
        CREATE INDEX IF NOT EXISTS idx_memory_topics_user_consolidate
          ON memory_topics(user_id, needs_consolidation, active_claim_count DESC);
        CREATE INDEX IF NOT EXISTS idx_memory_claims_tree_leaf
          ON memory_claims(user_id, topic_id, lifecycle_state, importance DESC, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_claim_synapses_user_src
          ON memory_claim_synapses(user_id, source_claim_id);
        CREATE INDEX IF NOT EXISTS idx_claim_synapses_user_tgt
          ON memory_claim_synapses(user_id, target_claim_id);
      `);

      const topics = db
        .prepare(
          "SELECT id, user_id, canonical_key, label, domain_kind FROM memory_topics",
        )
        .all() as Array<{
        id: string;
        user_id: string;
        canonical_key: string;
        label: string;
        domain_kind: TopicDomainKind;
      }>;

      const claimsStmt = db.prepare(
        `SELECT statement, subject_slot FROM memory_claims
         WHERE user_id = ? AND topic_id = ? AND lifecycle_state = 'active'
         ORDER BY updated_at DESC LIMIT 250`,
      );
      const countStmt = db.prepare(
        `SELECT COUNT(*) AS cnt FROM memory_claims
         WHERE user_id = ? AND topic_id = ? AND lifecycle_state = 'active'`,
      );
      const updateTopicStmt = db.prepare(
        `UPDATE memory_topics
         SET tree_path = ?,
             tree_depth = ?,
             active_claim_count = ?,
             summary_text = ?,
             centroid_json = ?,
             needs_consolidation = CASE WHEN ? > ? AND ? < ? THEN 1 ELSE needs_consolidation END
         WHERE id = ?`,
      );

      for (const t of topics) {
        const derived = deriveTopicTreePath(t.domain_kind, t.canonical_key);
        const cntRow = countStmt.get(t.user_id, t.id) as
          { cnt?: number } | undefined;
        const activeCount = Number(cntRow?.cnt || 0);
        const activeClaims =
          activeCount > 0
            ? (claimsStmt.all(t.user_id, t.id) as Array<{
                statement: string;
                subject_slot: string | null;
              }>)
            : [];
        const statements = activeClaims.map((c) => c.statement);
        const summary = buildBranchSummaryText(t.label, statements, 10);
        const centroid =
          activeClaims.length > 0
            ? computeBatchCentroid(
                activeClaims.map((c) =>
                  computeDeterministicEmbedding(
                    [t.label, c.statement, c.subject_slot || ""]
                      .filter(Boolean)
                      .join(" "),
                  ),
                ),
              )
            : null;

        updateTopicStmt.run(
          derived.treePath,
          derived.treeDepth,
          activeCount,
          summary,
          centroid ? JSON.stringify(centroid) : null,
          activeCount,
          TOPIC_SPLIT_THRESHOLD,
          derived.treeDepth,
          MAX_TREE_DEPTH,
          t.id,
        );
      }
    }

    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(19, "019_hierarchical_memory_tree", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration018(db: DatabaseSync): void {
  const tableExists = (name: string): boolean =>
    Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
    );

  db.exec("BEGIN IMMEDIATE");
  try {
    if (tableExists("memory_claims")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_memory_claims_user_state_updated
          ON memory_claims(user_id, lifecycle_state, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_memory_claims_user_state_importance
          ON memory_claims(user_id, lifecycle_state, importance DESC);
      `);
    }
    if (tableExists("working_memory_entries")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_working_memory_ttl_global
          ON working_memory_entries(ttl_expires_at);
        CREATE INDEX IF NOT EXISTS idx_working_memory_user_hash
          ON working_memory_entries(user_id, normalized_hash);
      `);
    }
    if (tableExists("memory_learning_jobs")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_learning_jobs_status_lock
          ON memory_learning_jobs(status, locked_until);
        CREATE INDEX IF NOT EXISTS idx_learning_jobs_user_doc
          ON memory_learning_jobs(user_id, document_id);
      `);
    }
    if (tableExists("memory_claim_index_outbox")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_claim_outbox_user_status
          ON memory_claim_index_outbox(user_id, status, created_at);
      `);
    }
    if (tableExists("memory_claim_synapses")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_claim_synapses_user_weight
          ON memory_claim_synapses(user_id, weight DESC);
      `);
    }
    if (tableExists("conversation_context_snapshots")) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_ctx_snapshots_user_conv_ver
          ON conversation_context_snapshots(user_id, conversation_id, version DESC);
      `);
    }

    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(18, "018_memory_and_context_indexes", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration014(db: DatabaseSync): void {
  const ensureColumn = (table: string, column: string, ddl: string) => {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };

  db.exec("BEGIN IMMEDIATE");
  try {
    // 1. Agents: role, lifecycle status, archived_at, galaxy layout metadata
    ensureColumn(
      "agents",
      "role",
      "role TEXT NOT NULL DEFAULT 'Personal Companion'",
    );
    ensureColumn("agents", "status", "status TEXT NOT NULL DEFAULT 'active'");
    ensureColumn("agents", "archived_at", "archived_at TEXT");
    ensureColumn("agents", "galaxy_layout_json", "galaxy_layout_json TEXT");

    // 2. Skills: source, version, global library status
    ensureColumn("skills", "source", "source TEXT NOT NULL DEFAULT 'user'");
    ensureColumn("skills", "version", "version TEXT NOT NULL DEFAULT '1.0.0'");
    ensureColumn(
      "skills",
      "global_status",
      "global_status TEXT NOT NULL DEFAULT 'active'",
    );

    // 3. Tools: execution_source, source_type
    ensureColumn(
      "tools",
      "execution_source",
      "execution_source TEXT NOT NULL DEFAULT 'f08-companion'",
    );
    ensureColumn(
      "tools",
      "source_type",
      "source_type TEXT NOT NULL DEFAULT 'builtin'",
    );

    // 4. agent_skills: per-agent activation, priority, position, override, binding id
    ensureColumn("agent_skills", "id", "id TEXT");
    ensureColumn(
      "agent_skills",
      "enabled",
      "enabled INTEGER NOT NULL DEFAULT 1",
    );
    ensureColumn(
      "agent_skills",
      "priority",
      "priority INTEGER NOT NULL DEFAULT 1",
    );
    ensureColumn(
      "agent_skills",
      "position",
      "position INTEGER NOT NULL DEFAULT 0",
    );
    ensureColumn(
      "agent_skills",
      "instruction_override",
      "instruction_override TEXT",
    );
    ensureColumn("agent_skills", "updated_at", "updated_at TEXT");

    // Backfill ids and updated_at on existing agent_skills rows
    const existingSkillBindings = db
      .prepare(
        "SELECT agent_id, skill_id, created_at FROM agent_skills WHERE id IS NULL OR updated_at IS NULL",
      )
      .all() as Array<{
      agent_id: string;
      skill_id: string;
      created_at: string;
    }>;
    const updateSkillBindingStmt = db.prepare(
      "UPDATE agent_skills SET id = COALESCE(id, ?), updated_at = COALESCE(updated_at, ?) WHERE agent_id = ? AND skill_id = ?",
    );
    for (let i = 0; i < existingSkillBindings.length; i++) {
      const row = existingSkillBindings[i]!;
      updateSkillBindingStmt.run(
        `asb_${crypto.randomUUID()}`,
        row.created_at || new Date().toISOString(),
        row.agent_id,
        row.skill_id,
      );
    }

    // 5. agent_tools: binding id, per-agent enabled, priority, confirmation_policy, updated_at
    ensureColumn("agent_tools", "id", "id TEXT");
    ensureColumn(
      "agent_tools",
      "enabled",
      "enabled INTEGER NOT NULL DEFAULT 1",
    );
    ensureColumn(
      "agent_tools",
      "priority",
      "priority INTEGER NOT NULL DEFAULT 1",
    );
    ensureColumn(
      "agent_tools",
      "confirmation_policy",
      "confirmation_policy TEXT NOT NULL DEFAULT 'inherit'",
    );
    ensureColumn("agent_tools", "updated_at", "updated_at TEXT");

    const existingToolBindings = db
      .prepare(
        "SELECT agent_id, tool_id, created_at FROM agent_tools WHERE id IS NULL OR updated_at IS NULL",
      )
      .all() as Array<{
      agent_id: string;
      tool_id: string;
      created_at: string;
    }>;
    const updateToolBindingStmt = db.prepare(
      "UPDATE agent_tools SET id = COALESCE(id, ?), updated_at = COALESCE(updated_at, ?) WHERE agent_id = ? AND tool_id = ?",
    );
    for (const row of existingToolBindings) {
      updateToolBindingStmt.run(
        `atb_${crypto.randomUUID()}`,
        row.created_at || new Date().toISOString(),
        row.agent_id,
        row.tool_id,
      );
    }

    // 6. Agent Configuration Versions & Templates
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_config_versions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        version_number INTEGER NOT NULL,
        label TEXT NOT NULL DEFAULT 'Snapshot',
        snapshot_json TEXT NOT NULL,
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_versions_agent
        ON agent_config_versions(user_id, agent_id, version_number DESC);

      CREATE TABLE IF NOT EXISTS agent_templates (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'Personal Companion',
        description TEXT NOT NULL DEFAULT '',
        personality TEXT NOT NULL DEFAULT '',
        conversational_style TEXT NOT NULL DEFAULT '',
        system_instructions TEXT NOT NULL DEFAULT '',
        preferred_provider TEXT NOT NULL DEFAULT 'gemini',
        preferred_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
        behavior_preferences TEXT NOT NULL DEFAULT '{}',
        skill_ids_json TEXT NOT NULL DEFAULT '[]',
        tool_ids_json TEXT NOT NULL DEFAULT '[]',
        rule_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_templates_user
        ON agent_templates(user_id, updated_at DESC);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(14, "014_agent_galaxy_production", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration015(db: DatabaseSync): void {
  const ensureColumn = (table: string, column: string, ddl: string) => {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };

  db.exec("BEGIN IMMEDIATE");
  try {
    ensureColumn("skills", "plugin_id", "plugin_id TEXT");
    ensureColumn("skills", "plugin_name", "plugin_name TEXT");
    ensureColumn("skills", "source_path", "source_path TEXT");

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_skills_plugin
        ON skills(user_id, plugin_id);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(15, "015_skill_plugin_provenance", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration016(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_solaris_tool_bindings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        tool_id TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        priority INTEGER NOT NULL DEFAULT 0,
        confirmation_policy TEXT NOT NULL DEFAULT 'inherit',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE,
        UNIQUE(user_id, agent_id, tool_id)
      );

      CREATE INDEX IF NOT EXISTS idx_agent_solaris_bindings_agent
        ON agent_solaris_tool_bindings(user_id, agent_id, priority DESC);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(16, "016_agent_solaris_tool_bindings", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration017(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS context_management_configs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('global', 'model', 'conversation')),
        target_key TEXT NOT NULL,
        enabled INTEGER,
        conversation_steps INTEGER,
        token_budget INTEGER,
        compression_strategy TEXT CHECK (compression_strategy IN ('raw', 'structured', 'adaptive')),
        incremental_compression INTEGER,
        preserve_goals INTEGER,
        preserve_decisions INTEGER,
        preserve_constraints INTEGER,
        preserve_facts INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE(user_id, scope, target_key)
      );

      CREATE INDEX IF NOT EXISTS idx_context_mgmt_configs_lookup
        ON context_management_configs(user_id, scope, target_key);

      CREATE TABLE IF NOT EXISTS conversation_context_snapshots (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        strategy TEXT NOT NULL CHECK (strategy IN ('raw', 'structured', 'adaptive')),
        config_hash TEXT NOT NULL,
        last_message_id TEXT,
        last_message_created_at TEXT,
        message_count INTEGER NOT NULL DEFAULT 0,
        source_message_ids_json TEXT NOT NULL DEFAULT '[]',
        structured_context_json TEXT NOT NULL,
        compressed_text TEXT NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0,
        is_stale INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_context_snapshots_conv_ver
        ON conversation_context_snapshots(user_id, conversation_id, version DESC);

      CREATE INDEX IF NOT EXISTS idx_context_snapshots_stale
        ON conversation_context_snapshots(conversation_id, is_stale);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(17, "017_context_management", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration013(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS solaris_tool_configs (
        user_id TEXT NOT NULL,
        tool_id TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        schema_version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, tool_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS solaris_tool_test_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        tool_id TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        input_summary_json TEXT NOT NULL DEFAULT '{}',
        result_summary_json TEXT NOT NULL DEFAULT '{}',
        error_code TEXT,
        error_message TEXT,
        executed_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_solaris_test_runs_user_tool_time
        ON solaris_tool_test_runs(user_id, tool_id, executed_at DESC);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(13, "013_solaris_tool_library", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration012(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const prefCols = db
      .prepare("PRAGMA table_info(user_model_preferences)")
      .all() as Array<{ name: string }>;
    if (!prefCols.some((c) => c.name === "resource_saver_json")) {
      db.exec(
        "ALTER TABLE user_model_preferences ADD COLUMN resource_saver_json TEXT;",
      );
    }

    const usageCols = db
      .prepare("PRAGMA table_info(model_usage_logs)")
      .all() as Array<{ name: string }>;
    if (!usageCols.some((c) => c.name === "resource_saver_mode")) {
      db.exec(
        "ALTER TABLE model_usage_logs ADD COLUMN resource_saver_mode TEXT;",
      );
    }
    if (!usageCols.some((c) => c.name === "saved_tokens_est")) {
      db.exec(
        "ALTER TABLE model_usage_logs ADD COLUMN saved_tokens_est INTEGER NOT NULL DEFAULT 0;",
      );
    }

    db.exec("DROP TABLE IF EXISTS user_model_quotas;");

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(12, "012_resource_saver_mode", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration011(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS vision_models (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        family TEXT NOT NULL,
        task TEXT NOT NULL,
        file_name TEXT NOT NULL,
        download_url TEXT,
        local_path TEXT,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        downloaded_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'not_downloaded',
        is_custom INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        installed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vision_model_configs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        is_active INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, model_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_vision_model_configs_user
        ON vision_model_configs(user_id, is_active);

      CREATE TABLE IF NOT EXISTS vision_eval_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        task TEXT NOT NULL,
        frames_processed INTEGER NOT NULL DEFAULT 0,
        dropped_frames INTEGER NOT NULL DEFAULT 0,
        avg_fps REAL NOT NULL DEFAULT 0,
        avg_latency_ms REAL NOT NULL DEFAULT 0,
        p95_latency_ms REAL NOT NULL DEFAULT 0,
        avg_confidence REAL NOT NULL DEFAULT 0,
        avg_detections REAL NOT NULL DEFAULT 0,
        peak_rss_mb REAL NOT NULL DEFAULT 0,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_vision_eval_runs_user_time
        ON vision_eval_runs(user_id, ended_at DESC);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(11, "011_agent_vision", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration010(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS model_usage_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        conversation_id TEXT,
        request_id TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'success',
        fallback_from_provider TEXT,
        fallback_from_model TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_model_usage_logs_user_time
        ON model_usage_logs(user_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_model_usage_logs_provider_model
        ON model_usage_logs(user_id, provider, model_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS user_model_quotas (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL DEFAULT '*',
        daily_token_limit INTEGER,
        monthly_token_limit INTEGER,
        daily_request_limit INTEGER,
        warning_threshold_pct INTEGER NOT NULL DEFAULT 80,
        last_rate_limited_at TEXT,
        cooldown_until TEXT,
        last_quota_error TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, provider, model_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_user_model_quotas_user
        ON user_model_quotas(user_id);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(10, "010_model_usage_and_quotas", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration009(db: DatabaseSync): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_model_configs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        display_name TEXT,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        is_default INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, provider, model_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_user_model_configs_user
        ON user_model_configs(user_id, provider);

      CREATE TABLE IF NOT EXISTS user_model_preferences (
        user_id TEXT PRIMARY KEY,
        auto_fallback_to_local INTEGER NOT NULL DEFAULT 1,
        preferred_fallback_model_id TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS local_models (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        family TEXT NOT NULL,
        parameter_size TEXT NOT NULL,
        quantization TEXT NOT NULL,
        file_name TEXT NOT NULL,
        local_path TEXT,
        size_bytes INTEGER NOT NULL,
        downloaded_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'not_downloaded',
        error_message TEXT,
        hardware_eligible INTEGER NOT NULL DEFAULT 0,
        hardware_report_json TEXT,
        installed_at TEXT,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(9, "009_model_manager", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function runMigration008(db: DatabaseSync): void {
  const ensureColumn = (table: string, column: string, ddl: string) => {
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(table);
    if (!exists) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
    }
  };

  db.exec("BEGIN IMMEDIATE");
  try {
    // Role 1: Non-sensitive Personal Profile attributes
    ensureColumn("user_profiles", "nickname", "nickname TEXT");
    ensureColumn("user_profiles", "date_of_birth", "date_of_birth TEXT");
    ensureColumn("user_profiles", "pronouns", "pronouns TEXT");
    ensureColumn("user_profiles", "bio", "bio TEXT");
    ensureColumn("user_profiles", "location", "location TEXT");
    ensureColumn("user_profiles", "website", "website TEXT");

    // Role 2: Sensitive Account Credentials, Recovery Key, and Security Timestamps
    ensureColumn("users", "phone_number", "phone_number TEXT");
    ensureColumn("users", "recovery_key_hash", "recovery_key_hash TEXT");
    ensureColumn("users", "recovery_key_hint", "recovery_key_hint TEXT");
    ensureColumn(
      "users",
      "recovery_key_updated_at",
      "recovery_key_updated_at TEXT",
    );
    ensureColumn("users", "email_updated_at", "email_updated_at TEXT");
    ensureColumn("users", "phone_updated_at", "phone_updated_at TEXT");
    ensureColumn("users", "password_changed_at", "password_changed_at TEXT");

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_number
      ON users(phone_number)
      WHERE phone_number IS NOT NULL AND phone_number != '';
    `);

    ensureColumn(
      "password_reset_tokens",
      "challenge_method",
      "challenge_method TEXT NOT NULL DEFAULT 'email'",
    );
    ensureColumn(
      "password_reset_tokens",
      "failed_attempts",
      "failed_attempts INTEGER NOT NULL DEFAULT 0",
    );

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(8, "008_user_profile_and_account_security", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
