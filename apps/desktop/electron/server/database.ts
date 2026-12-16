import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import * as path from "node:path";
import * as fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  coerceLegacyCategory,
  computeContentHash,
  extractTopicTags,
  normalizeMemoryContent,
  resolveSubjectSlot,
  summarizeNeuronContent,
} from "./memory/domain.js";
import {
  computeDeterministicEmbedding,
  DEFAULT_EMBEDDING_MODEL,
} from "./memory/indexers.js";
import { runMigration005 } from "./memory/migration-005.js";
import { runMigration006 } from "./memory/migration-006.js";
import { runMigration007 } from "./memory/migration-007.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DatabaseContext {
  db: DatabaseSync;
  close: () => void;
}

let activeDb: DatabaseSync | null = null;

export function getDatabase(dbPath?: string): DatabaseSync {
  if (activeDb) {
    return activeDb;
  }

  const targetPath =
    dbPath ||
    process.env.DATABASE_PATH ||
    path.join(__dirname, "../data/vrm.db");

  if (targetPath !== ":memory:") {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(targetPath);

  // Enable foreign keys, busy timeout, and WAL mode for high concurrency & integrity
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  if (targetPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }

  initSchema(db, { dbPath: targetPath });
  activeDb = db;
  return db;
}

export function closeDatabase(): void {
  if (activeDb) {
    activeDb.close();
    activeDb = null;
  }
}

/**
 * Initializes and upgrades the database schema using versioned, additive migrations.
 * Guarantees preservation of existing user, profile, session, and secret data.
 */
export function initSchema(
  db: DatabaseSync,
  options?: { dbPath?: string; failureInjector?: (stage: string) => void },
): void {
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  // Create schema migrations ledger
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare("SELECT version FROM schema_migrations")
    .all() as { version: number }[];
  const appliedVersions = new Set(appliedRows.map((r) => r.version));

  // Migration 001: Base Identity, Auth, Sessions, and Secrets Vault
  if (!appliedVersions.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        lockout_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

      CREATE TABLE IF NOT EXISTS user_profiles (
        user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        avatar_url TEXT,
        locale TEXT NOT NULL DEFAULT 'en-US',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        client_type TEXT NOT NULL,
        device_name TEXT NOT NULL,
        ip_subnet TEXT NOT NULL,
        idle_expires_at TEXT NOT NULL,
        absolute_expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id, revoked_at);

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        ip_subnet TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_reset_token_hash ON password_reset_tokens(token_hash);

      CREATE TABLE IF NOT EXISTS user_secrets_vault (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        nonce TEXT NOT NULL,
        tag TEXT NOT NULL,
        key_hint TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, provider),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        ip_subnet TEXT NOT NULL,
        user_agent_summary TEXT NOT NULL,
        metadata TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_event ON audit_logs(event_type, created_at);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(1, "001_base_auth", new Date().toISOString());
  }

  // Migration 002: Companion Domain (Agents, Skills, Rules, Tools, Memory, Chat, Provider Settings)
  if (!appliedVersions.has(2)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        personality TEXT NOT NULL DEFAULT '',
        conversational_style TEXT NOT NULL DEFAULT '',
        system_instructions TEXT NOT NULL DEFAULT '',
        preferred_provider TEXT NOT NULL DEFAULT 'gemini',
        preferred_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
        behavior_preferences TEXT NOT NULL DEFAULT '{}',
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agents_user_id ON agents(user_id);
      CREATE INDEX IF NOT EXISTS idx_agents_active ON agents(user_id, is_active);

      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        content TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_skills_user_id ON skills(user_id);

      CREATE TABLE IF NOT EXISTS agent_skills (
        agent_id TEXT NOT NULL,
        skill_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (agent_id, skill_id),
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE,
        FOREIGN KEY(skill_id) REFERENCES skills(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'global',
        applicable_agent_id TEXT,
        priority INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(applicable_agent_id) REFERENCES agents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_rules_user_scope ON rules(user_id, scope, enabled);

      CREATE TABLE IF NOT EXISTS tools (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'General',
        permission_level TEXT NOT NULL DEFAULT 'read-only',
        requires_confirmation INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ready',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tools_user_id ON tools(user_id);

      CREATE TABLE IF NOT EXISTS agent_tools (
        agent_id TEXT NOT NULL,
        tool_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (agent_id, tool_id),
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE,
        FOREIGN KEY(tool_id) REFERENCES tools(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        category TEXT NOT NULL DEFAULT 'fact',
        content TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 1.0,
        last_recalled_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memories_user_id ON memories(user_id);
      CREATE INDEX IF NOT EXISTS idx_memories_user_agent ON memories(user_id, agent_id);
      CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(user_id, category);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        title TEXT NOT NULL DEFAULT 'Default Conversation',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'complete',
        token_count INTEGER,
        created_at TEXT NOT NULL,
        FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages(conversation_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_user ON chat_messages(user_id);

      CREATE TABLE IF NOT EXISTS user_provider_settings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        selected_model TEXT NOT NULL,
        available_models TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'not_configured',
        error_message TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, provider),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_user_provider_settings_user ON user_provider_settings(user_id);
    `);

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(2, "002_companion_domain", new Date().toISOString());
  }

  // Migration 003: Conversation Manager (pinning, custom titles, message attachments)
  if (!appliedVersions.has(3)) {
    const convCols = db
      .prepare("PRAGMA table_info(conversations)")
      .all() as Array<{ name: string }>;
    if (!convCols.some((c) => c.name === "is_pinned")) {
      db.exec(
        "ALTER TABLE conversations ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!convCols.some((c) => c.name === "title_customized")) {
      db.exec(
        "ALTER TABLE conversations ADD COLUMN title_customized INTEGER NOT NULL DEFAULT 0",
      );
    }
    db.exec(
      "CREATE INDEX IF NOT EXISTS idx_conversations_pinned ON conversations(user_id, is_pinned, updated_at DESC)",
    );

    const msgCols = db
      .prepare("PRAGMA table_info(chat_messages)")
      .all() as Array<{ name: string }>;
    if (!msgCols.some((c) => c.name === "attachments_json")) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN attachments_json TEXT");
    }

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(3, "003_conversation_manager", new Date().toISOString());
  }

  // Migration 004: Neural Memory Graph (neurons, synapses, provenance, versions, embeddings, outbox + legacy backfill)
  if (!appliedVersions.has(4)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memory_neurons (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        legacy_memory_id TEXT UNIQUE,
        content TEXT NOT NULL,
        normalized_content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        summary TEXT NOT NULL,
        content_type TEXT NOT NULL DEFAULT 'text',
        category TEXT NOT NULL DEFAULT 'fact',
        subject_key TEXT,
        topic_tags_json TEXT NOT NULL DEFAULT '[]',
        confidence REAL NOT NULL DEFAULT 1.0,
        importance REAL NOT NULL DEFAULT 0.65,
        epistemic_status TEXT NOT NULL DEFAULT 'confirmed',
        lifecycle_status TEXT NOT NULL DEFAULT 'active',
        privacy_classification TEXT NOT NULL DEFAULT 'standard',
        source_type TEXT NOT NULL DEFAULT 'manual_user',
        version INTEGER NOT NULL DEFAULT 1,
        access_count INTEGER NOT NULL DEFAULT 0,
        valid_from TEXT NOT NULL,
        valid_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_accessed_at TEXT,
        deleted_at TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_memory_neurons_user_lifecycle
        ON memory_neurons(user_id, lifecycle_status, agent_id);
      CREATE INDEX IF NOT EXISTS idx_memory_neurons_user_hash
        ON memory_neurons(user_id, content_hash);
      CREATE INDEX IF NOT EXISTS idx_memory_neurons_user_subject
        ON memory_neurons(user_id, category, subject_key);

      CREATE TABLE IF NOT EXISTS memory_synapses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_neuron_id TEXT NOT NULL,
        target_neuron_id TEXT NOT NULL,
        relationship_type TEXT NOT NULL,
        direction TEXT NOT NULL DEFAULT 'directed',
        weight REAL NOT NULL DEFAULT 0.75,
        confidence REAL NOT NULL DEFAULT 0.85,
        provenance_summary TEXT NOT NULL DEFAULT '',
        lifecycle_status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK(source_neuron_id <> target_neuron_id),
        UNIQUE(user_id, source_neuron_id, target_neuron_id, relationship_type),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(source_neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE,
        FOREIGN KEY(target_neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_synapses_source
        ON memory_synapses(user_id, source_neuron_id, lifecycle_status);
      CREATE INDEX IF NOT EXISTS idx_memory_synapses_target
        ON memory_synapses(user_id, target_neuron_id, lifecycle_status);

      CREATE TABLE IF NOT EXISTS memory_provenance (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        neuron_id TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        conversation_id TEXT,
        message_id TEXT,
        idempotency_key TEXT,
        actor TEXT NOT NULL DEFAULT 'user',
        excerpt TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_provenance_neuron
        ON memory_provenance(user_id, neuron_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_provenance_idem
        ON memory_provenance(user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS memory_neuron_versions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        neuron_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        content TEXT NOT NULL,
        confidence REAL NOT NULL,
        epistemic_status TEXT NOT NULL,
        lifecycle_status TEXT NOT NULL,
        change_reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_versions_neuron
        ON memory_neuron_versions(user_id, neuron_id, version DESC);

      CREATE TABLE IF NOT EXISTS memory_embeddings (
        neuron_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        model_name TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        vector_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_embeddings_user
        ON memory_embeddings(user_id);

      CREATE TABLE IF NOT EXISTS memory_index_outbox (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        neuron_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(neuron_id) REFERENCES memory_neurons(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memory_outbox_status
        ON memory_index_outbox(status, created_at ASC);
    `);

    // Idempotent non-destructive backfill of any existing legacy `memories` rows
    const legacyRows = db
      .prepare(
        `SELECT m.* FROM memories m
         WHERE NOT EXISTS (
           SELECT 1 FROM memory_neurons n WHERE n.legacy_memory_id = m.id
         )`,
      )
      .all() as Array<any>;

    if (legacyRows.length > 0) {
      const insertNeuron = db.prepare(`
        INSERT INTO memory_neurons (
          id, user_id, agent_id, legacy_memory_id, content, normalized_content,
          content_hash, summary, content_type, category, subject_key, topic_tags_json,
          confidence, importance, epistemic_status, lifecycle_status, privacy_classification,
          source_type, version, access_count, valid_from, valid_until,
          created_at, updated_at, last_accessed_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'text', ?, ?, ?, ?, 0.7, 'confirmed', 'active', 'standard', 'legacy_migration', 1, 0, ?, NULL, ?, ?, ?, NULL)
      `);
      const insertProv = db.prepare(`
        INSERT INTO memory_provenance (
          id, user_id, neuron_id, source_kind, conversation_id, message_id,
          idempotency_key, actor, excerpt, created_at
        ) VALUES (?, ?, ?, 'legacy_migration', NULL, NULL, ?, 'system', ?, ?)
      `);
      const insertVer = db.prepare(`
        INSERT INTO memory_neuron_versions (
          id, user_id, neuron_id, version, content, confidence,
          epistemic_status, lifecycle_status, change_reason, created_at
        ) VALUES (?, ?, ?, 1, ?, ?, 'confirmed', 'active', 'legacy_migration_004', ?)
      `);
      const insertEmb = db.prepare(`
        INSERT OR REPLACE INTO memory_embeddings (
          neuron_id, user_id, model_name, dimensions, vector_json, content_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      const insertOutbox = db.prepare(`
        INSERT INTO memory_index_outbox (
          id, user_id, neuron_id, operation, status, attempts, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, 'upsert_index', 'completed', 1, NULL, ?, ?)
      `);

      db.exec("BEGIN IMMEDIATE");
      try {
        for (const m of legacyRows) {
          const norm = normalizeMemoryContent(m.content || "");
          if (!norm) continue;
          const cat = coerceLegacyCategory(m.category);
          const hash = computeContentHash(norm);
          const slot = resolveSubjectSlot(norm, cat);
          const tags = extractTopicTags(norm);
          const neuronId = `nrn_${crypto.randomUUID()}`;
          const createdAt = m.created_at || new Date().toISOString();
          const updatedAt = m.updated_at || createdAt;
          const conf =
            typeof m.confidence === "number"
              ? Math.max(0, Math.min(1, m.confidence))
              : 1.0;

          insertNeuron.run(
            neuronId,
            m.user_id,
            m.agent_id ?? null,
            m.id,
            norm,
            norm,
            hash,
            summarizeNeuronContent(norm, 140),
            cat,
            slot.subjectKey,
            JSON.stringify(tags),
            conf,
            createdAt,
            createdAt,
            updatedAt,
            m.last_recalled_at ?? null,
          );
          insertProv.run(
            `prv_${crypto.randomUUID()}`,
            m.user_id,
            neuronId,
            `legacy_backfill:${m.id}`,
            norm.slice(0, 500),
            createdAt,
          );
          insertVer.run(
            `ver_${crypto.randomUUID()}`,
            m.user_id,
            neuronId,
            norm,
            conf,
            createdAt,
          );
          const vec = computeDeterministicEmbedding(
            [norm, slot.subjectKey || "", tags.join(" ")]
              .filter(Boolean)
              .join(" "),
          );
          insertEmb.run(
            neuronId,
            m.user_id,
            DEFAULT_EMBEDDING_MODEL,
            vec.length,
            JSON.stringify(vec),
            hash,
            updatedAt,
          );
          insertOutbox.run(
            `obx_${crypto.randomUUID()}`,
            m.user_id,
            neuronId,
            createdAt,
            updatedAt,
          );
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    }

    db.prepare(
      "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(4, "004_neural_memory_graph", new Date().toISOString());
  }

  // Migration 005: Autonomous Companion Memory Engine (Local-First 13 tables + FTS5)
  if (!appliedVersions.has(5)) {
    runMigration005(db, options);
  }

  // Idempotent additive column guard for Spatial 3D Observatory preferences on existing 005 DBs
  const profileCols = db
    .prepare("PRAGMA table_info(user_memory_profiles)")
    .all() as Array<{ name: string }>;
  if (!profileCols.some((c) => c.name === "graph_preferences_json")) {
    db.exec(
      "ALTER TABLE user_memory_profiles ADD COLUMN graph_preferences_json TEXT NOT NULL DEFAULT '{}';",
    );
  }

  // Migration 006: Document & Multimodal Memory Ingestion
  if (!appliedVersions.has(6)) {
    runMigration006(db, options);
  }

  // Migration 007: Ingestion Batch Pause/Resume & Quota Cooldown Support
  if (!appliedVersions.has(7)) {
    runMigration007(db);
  }

  // Migration 008: Extended Personal Profile (Role 1) & Account Credentials/Recovery Security (Role 2)
  if (!appliedVersions.has(8)) {
    runMigration008(db);
  }

  // Migration 009: Model Manager (per-model parameters, fallback preferences, local Qwen3 models)
  if (!appliedVersions.has(9)) {
    runMigration009(db);
  }

  // Migration 010: Model Usage Telemetry & Quota Limits
  if (!appliedVersions.has(10)) {
    runMigration010(db);
  }

  // Migration 011: Agent Vision (YOLO ONNX Models, Per-Model Configs & Evaluation History)
  if (!appliedVersions.has(11)) {
    runMigration011(db);
  }

  // Migration 012: Resource Saver Mode (retires user_model_quotas, adds resource_saver_json & savings telemetry)
  if (!appliedVersions.has(12)) {
    runMigration012(db);
  }

  // Migration 013: Solaris Tool Library (system-managed catalog user configs & sanitized test run history)
  if (!appliedVersions.has(13)) {
    runMigration013(db);
  }

  // Migration 014: Agent Galaxy Production (agent roles/status/layout, per-agent skill/tool bindings, versioning & templates)
  if (!appliedVersions.has(14)) {
    runMigration014(db);
  }

  // Migration 015: Skill Provenance Metadata (pluginId, pluginName, sourcePath)
  if (!appliedVersions.has(15)) {
    runMigration015(db);
  }

  // Migration 016: Per-Agent Solaris F13 Tool Bindings (keeps F13 isolated from F08 agent_tools per ADR-0020)
  if (!appliedVersions.has(16)) {
    runMigration016(db);
  }

  // Migration 017: Context Management (Model Management configs & conversation context snapshots)
  if (!appliedVersions.has(17)) {
    runMigration017(db);
  }

  // Migration 018: Operational Performance Indexes for Neural Memory & Context Management
  if (!appliedVersions.has(18)) {
    runMigration018(db);
  }
}

function runMigration018(db: DatabaseSync): void {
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

function runMigration014(db: DatabaseSync): void {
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

function runMigration015(db: DatabaseSync): void {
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

function runMigration016(db: DatabaseSync): void {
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

function runMigration017(db: DatabaseSync): void {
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

function runMigration013(db: DatabaseSync): void {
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

function runMigration012(db: DatabaseSync): void {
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

function runMigration011(db: DatabaseSync): void {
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

function runMigration010(db: DatabaseSync): void {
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

function runMigration009(db: DatabaseSync): void {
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

function runMigration008(db: DatabaseSync): void {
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
