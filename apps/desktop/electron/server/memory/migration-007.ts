import { DatabaseSync } from "node:sqlite";

export interface Migration007Result {
  applied: boolean;
  preservedBatches: number;
  preservedJobs: number;
}

/**
 * Migration 007: Adds `'paused'` lifecycle status to `memory_ingestion_batches`
 * and `memory_learning_jobs` so users can pause and resume ingestion batches cleanly.
 */
export function runMigration007(db: DatabaseSync): Migration007Result {
  let preservedBatches = 0;
  let preservedJobs = 0;

  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`
      CREATE TABLE memory_ingestion_batches_v7 (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        agent_id TEXT,
        source_mode TEXT NOT NULL CHECK (source_mode IN ('single_file', 'directory', 'chat_attachment')),
        root_label TEXT NOT NULL,
        default_visibility_scope TEXT NOT NULL DEFAULT 'user_global' CHECK (default_visibility_scope IN ('user_global', 'agent_scoped')),
        status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'paused', 'completed', 'completed_with_errors', 'cancelled')),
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

      INSERT INTO memory_ingestion_batches_v7 (
        id, user_id, agent_id, source_mode, root_label, default_visibility_scope,
        status, total_files, processed_files, skipped_files, failed_files,
        claims_created, claims_reinforced, error_summary, created_at, updated_at, completed_at
      )
      SELECT
        id, user_id, agent_id, source_mode, root_label, default_visibility_scope,
        status, total_files, processed_files, skipped_files, failed_files,
        claims_created, claims_reinforced, error_summary, created_at, updated_at, completed_at
      FROM memory_ingestion_batches;

      DROP TABLE memory_ingestion_batches;
      ALTER TABLE memory_ingestion_batches_v7 RENAME TO memory_ingestion_batches;

      CREATE INDEX IF NOT EXISTS idx_ingest_batches_user_status
        ON memory_ingestion_batches(user_id, status, created_at DESC);

      CREATE TABLE memory_learning_jobs_v7 (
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
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed_retry', 'dead_letter', 'paused', 'cancelled')),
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

      INSERT INTO memory_learning_jobs_v7 (
        id, user_id, conversation_id, message_id, agent_id,
        job_kind, priority, batch_id, document_id, chunk_id,
        provenance_source, payload_json, idempotency_key, status,
        attempts, max_attempts, locked_until, next_retry_at, last_error,
        created_at, updated_at
      )
      SELECT
        id, user_id, conversation_id, message_id, agent_id,
        job_kind, priority, batch_id, document_id, chunk_id,
        provenance_source, payload_json, idempotency_key, status,
        attempts, max_attempts, locked_until, next_retry_at, last_error,
        created_at, updated_at
      FROM memory_learning_jobs;

      DROP TABLE memory_learning_jobs;
      ALTER TABLE memory_learning_jobs_v7 RENAME TO memory_learning_jobs;

      CREATE INDEX IF NOT EXISTS idx_memory_learning_jobs_poll
        ON memory_learning_jobs(status, priority ASC, next_retry_at, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_memory_learning_jobs_batch
        ON memory_learning_jobs(batch_id, status);
    `);

    preservedBatches = Number(
      (
        db
          .prepare("SELECT COUNT(*) AS cnt FROM memory_ingestion_batches")
          .get() as { cnt?: number }
      )?.cnt || 0,
    );
    preservedJobs = Number(
      (
        db
          .prepare("SELECT COUNT(*) AS cnt FROM memory_learning_jobs")
          .get() as { cnt?: number }
      )?.cnt || 0,
    );

    const integrityRow = db.prepare("PRAGMA integrity_check;").get() as
      { integrity_check?: string } | undefined;
    if (integrityRow?.integrity_check !== "ok") {
      throw new Error(
        `Migration 007 integrity check failed: ${JSON.stringify(integrityRow)}`,
      );
    }

    const fkErrors = db.prepare("PRAGMA foreign_key_check;").all() as unknown[];
    if (fkErrors.length > 0) {
      throw new Error(
        `Migration 007 foreign_key_check failed with ${fkErrors.length} violations`,
      );
    }

    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
    ).run(7, "007_ingest_pause_and_quota_cooldown", new Date().toISOString());

    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Ignore rollback error if no active tx
    }
    throw err;
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }

  return {
    applied: true,
    preservedBatches,
    preservedJobs,
  };
}
