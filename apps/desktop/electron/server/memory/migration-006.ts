import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Migration006Options {
  dbPath?: string;
  failureInjector?: (stage: string) => void;
}

export interface Migration006Result {
  applied: boolean;
  backupPath: string | null;
  preservedLearningJobs: number;
}

function createPre006Backup(
  db: DatabaseSync,
  dbPath: string,
): { backupPath: string } {
  const resolved = path.resolve(dbPath);
  const candidate = `${resolved}.pre-006.bak`;
  const backupPath = fs.existsSync(candidate)
    ? `${resolved}.pre-006.${Date.now()}.bak`
    : candidate;

  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  const sqlLiteral = backupPath.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${sqlLiteral}';`);

  const verifyDb = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const row = verifyDb.prepare("PRAGMA integrity_check;").get() as
      { integrity_check?: string } | undefined;
    if (row?.integrity_check !== "ok") {
      throw new Error(
        `Pre-006 backup integrity check failed: ${JSON.stringify(row)}`,
      );
    }
    return { backupPath };
  } finally {
    verifyDb.close();
  }
}

export function runMigration006(
  db: DatabaseSync,
  options: Migration006Options = {},
): Migration006Result {
  let backupPath: string | null = null;
  if (
    options.dbPath &&
    options.dbPath !== ":memory:" &&
    fs.existsSync(options.dbPath)
  ) {
    const existingMigrations = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version < 6",
      )
      .get() as { cnt: number };
    if (Number(existingMigrations?.cnt || 0) > 0) {
      backupPath = createPre006Backup(db, options.dbPath).backupPath;
    }
  }

  let preservedLearningJobs = 0;

  // Disable FK checks during table rebuild of memory_learning_jobs, then verify PRAGMA foreign_key_check before COMMIT
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memory_ingestion_batches (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        source_mode TEXT NOT NULL CHECK (source_mode IN ('single_file', 'directory', 'chat_attachment')),
        root_label TEXT NOT NULL,
        default_visibility_scope TEXT NOT NULL DEFAULT 'user_global' CHECK (default_visibility_scope IN ('user_global', 'agent_scoped')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'completed_with_errors', 'cancelled')),
        total_files INTEGER NOT NULL DEFAULT 0,
        processed_files INTEGER NOT NULL DEFAULT 0,
        skipped_files INTEGER NOT NULL DEFAULT 0,
        failed_files INTEGER NOT NULL DEFAULT 0,
        claims_created INTEGER NOT NULL DEFAULT 0,
        claims_reinforced INTEGER NOT NULL DEFAULT 0,
        error_summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ingest_batches_user_status
        ON memory_ingestion_batches(user_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS memory_source_documents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        supersedes_document_id TEXT,
        relative_path TEXT NOT NULL,
        display_name TEXT NOT NULL,
        media_kind TEXT NOT NULL CHECK (media_kind IN ('text', 'markdown', 'code', 'image', 'audio')),
        mime_type TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        content_sha256 TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'indexed', 'skipped_duplicate', 'skipped_secret', 'skipped_unsupported', 'skipped_tombstoned', 'failed', 'soft_forgotten', 'purged')),
        extracted_summary TEXT,
        error_message TEXT,
        purge_after_at TEXT,
        last_ingested_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(batch_id) REFERENCES memory_ingestion_batches(id) ON DELETE CASCADE,
        FOREIGN KEY(supersedes_document_id) REFERENCES memory_source_documents(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_source_docs_user_hash
        ON memory_source_documents(user_id, content_sha256);
      CREATE INDEX IF NOT EXISTS idx_source_docs_user_path
        ON memory_source_documents(user_id, relative_path);
      CREATE INDEX IF NOT EXISTS idx_source_docs_batch
        ON memory_source_documents(batch_id, status);
      CREATE INDEX IF NOT EXISTS idx_source_docs_purge_after
        ON memory_source_documents(status, purge_after_at)
        WHERE purge_after_at IS NOT NULL;

      CREATE TABLE IF NOT EXISTS memory_document_chunks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        chunk_sha256 TEXT NOT NULL,
        source_locator TEXT NOT NULL,
        excerpt_preview TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(document_id, chunk_index),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY(document_id) REFERENCES memory_source_documents(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_doc_chunks_user_doc
        ON memory_document_chunks(user_id, document_id);

      CREATE TABLE IF NOT EXISTS memory_source_tombstones (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        relative_path_hash TEXT NOT NULL,
        reason_kind TEXT NOT NULL CHECK (reason_kind IN ('hard_forget_source', 'soft_forget_source_expired')),
        hard_deleted_at TEXT NOT NULL,
        UNIQUE(user_id, document_id),
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_source_tombstones_hash
        ON memory_source_tombstones(user_id, content_sha256);
    `);

    options.failureInjector?.("after_new_tables");

    // Additive columns on memory_evidence
    const evCols = db
      .prepare("PRAGMA table_info(memory_evidence)")
      .all() as Array<{ name: string }>;
    const evColNames = new Set(evCols.map((c) => c.name));
    if (!evColNames.has("document_id")) {
      db.exec(
        "ALTER TABLE memory_evidence ADD COLUMN document_id TEXT REFERENCES memory_source_documents(id) ON DELETE SET NULL;",
      );
    }
    if (!evColNames.has("chunk_id")) {
      db.exec(
        "ALTER TABLE memory_evidence ADD COLUMN chunk_id TEXT REFERENCES memory_document_chunks(id) ON DELETE SET NULL;",
      );
    }
    if (!evColNames.has("source_locator")) {
      db.exec("ALTER TABLE memory_evidence ADD COLUMN source_locator TEXT;");
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_memory_evidence_doc
        ON memory_evidence(user_id, document_id);
    `);

    options.failureInjector?.("after_evidence_alter");

    // Rebuild memory_learning_jobs safely to allow nullable conversation_id & message_id and add job_kind/priority/batch/document/chunk refs
    const jobCols = db
      .prepare("PRAGMA table_info(memory_learning_jobs)")
      .all() as Array<{ name: string }>;
    const jobColNames = new Set(jobCols.map((c) => c.name));
    if (!jobColNames.has("job_kind")) {
      db.exec(`
        CREATE TABLE memory_learning_jobs_v6 (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          conversation_id TEXT,
          message_id TEXT,
          agent_id TEXT,
          job_kind TEXT NOT NULL DEFAULT 'chat_turn' CHECK (job_kind IN ('chat_turn', 'document_chunk', 'media_asset')),
          priority INTEGER NOT NULL DEFAULT 10,
          batch_id TEXT,
          document_id TEXT,
          chunk_id TEXT,
          provenance_source TEXT NOT NULL CHECK (provenance_source IN ('user_direct', 'tool_or_document', 'model_generated', 'inferred_unverified')),
          payload_json TEXT NOT NULL,
          idempotency_key TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed_retry', 'dead_letter', 'cancelled')),
          attempts INTEGER NOT NULL DEFAULT 0,
          max_attempts INTEGER NOT NULL DEFAULT 3,
          locked_until TEXT,
          next_retry_at TEXT,
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          CHECK (
            (job_kind = 'chat_turn' AND conversation_id IS NOT NULL AND message_id IS NOT NULL)
            OR (job_kind <> 'chat_turn' AND document_id IS NOT NULL)
          ),
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE SET NULL,
          FOREIGN KEY(batch_id) REFERENCES memory_ingestion_batches(id) ON DELETE CASCADE,
          FOREIGN KEY(document_id) REFERENCES memory_source_documents(id) ON DELETE CASCADE,
          FOREIGN KEY(chunk_id) REFERENCES memory_document_chunks(id) ON DELETE CASCADE
        );

        INSERT INTO memory_learning_jobs_v6 (
          id, user_id, conversation_id, message_id, agent_id,
          job_kind, priority, batch_id, document_id, chunk_id,
          provenance_source, payload_json, idempotency_key, status,
          attempts, max_attempts, locked_until, next_retry_at, last_error,
          created_at, updated_at
        )
        SELECT
          id, user_id, conversation_id, message_id, agent_id,
          'chat_turn', 10, NULL, NULL, NULL,
          provenance_source, payload_json, idempotency_key, status,
          attempts, max_attempts, locked_until, next_retry_at, last_error,
          created_at, updated_at
        FROM memory_learning_jobs;

        DROP TABLE memory_learning_jobs;
        ALTER TABLE memory_learning_jobs_v6 RENAME TO memory_learning_jobs;
      `);

      const cntRow = db
        .prepare("SELECT COUNT(*) AS cnt FROM memory_learning_jobs")
        .get() as { cnt: number };
      preservedLearningJobs = Number(cntRow?.cnt || 0);
    }

    db.exec(`
      DROP INDEX IF EXISTS idx_memory_learning_jobs_poll;
      CREATE INDEX IF NOT EXISTS idx_memory_learning_jobs_poll
        ON memory_learning_jobs(status, priority ASC, next_retry_at, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_memory_learning_jobs_batch
        ON memory_learning_jobs(batch_id, status);
    `);

    options.failureInjector?.("before_commit");

    const integrityRow = db.prepare("PRAGMA integrity_check;").get() as
      { integrity_check?: string } | undefined;
    if (integrityRow?.integrity_check !== "ok") {
      throw new Error(
        `Migration 006 integrity check failed: ${JSON.stringify(integrityRow)}`,
      );
    }

    const fkErrors = db.prepare("PRAGMA foreign_key_check;").all() as unknown[];
    if (fkErrors.length > 0) {
      throw new Error(
        `Migration 006 foreign_key_check failed with ${fkErrors.length} violations`,
      );
    }

    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(6, "006_document_ingestion", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error if transaction not open
    }
    throw err;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  return {
    applied: true,
    backupPath,
    preservedLearningJobs,
  };
}
