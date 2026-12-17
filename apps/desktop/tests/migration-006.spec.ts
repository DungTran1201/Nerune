import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AuthService } from "../electron/server/auth-service.js";
import { initSchema } from "../electron/server/database.js";
import { runMigration006 } from "../electron/server/memory/migration-006.js";
import { AutonomousMemoryEngine } from "../electron/server/memory/engine/index.js";

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-mig006-"));
  tempDirs.push(dir);
  return path.join(dir, "vrm.db");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe("P2 Migration 006 & Learning Queue Priority", () => {
  it("AC-INGEST-05: fresh install runs 001->006 cleanly and passes integrity & FK checks", () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);

    const migRows = db
      .prepare(
        "SELECT version, name FROM schema_migrations ORDER BY version ASC",
      )
      .all() as Array<{ version: number; name: string }>;
    expect(migRows.map((r) => r.version)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);

    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));
    expect(names.has("memory_ingestion_batches")).toBe(true);
    expect(names.has("memory_source_documents")).toBe(true);
    expect(names.has("memory_document_chunks")).toBe(true);
    expect(names.has("memory_source_tombstones")).toBe(true);

    const integrity = db.prepare("PRAGMA integrity_check;").get() as {
      integrity_check?: string;
    };
    expect(integrity.integrity_check).toBe("ok");
    expect(db.prepare("PRAGMA foreign_key_check;").all()).toEqual([]);

    db.close();
  });

  it("AC-INGEST-05: upgrades file-backed DB from 005->006 preserving existing jobs and creating backup", async () => {
    const dbPath = makeTempDbPath();
    const db = new DatabaseSync(dbPath);
    initSchema(db);

    // Roll back version 6 marker & drop v6 columns/tables to simulate an existing v0.5 DB cleanly
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DELETE FROM schema_migrations WHERE version >= 6;
      DROP TABLE IF EXISTS memory_document_chunks;
      DROP TABLE IF EXISTS memory_source_tombstones;
      DROP TABLE IF EXISTS memory_source_documents;
      DROP TABLE IF EXISTS memory_ingestion_batches;
      DROP TABLE IF EXISTS memory_learning_jobs;
      CREATE TABLE memory_learning_jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        agent_id TEXT,
        provenance_source TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        locked_until TEXT,
        next_retry_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      PRAGMA foreign_keys = ON;
    `);

    const auth = new AuthService(db);
    const { user } = await auth.register(
      "mig006@example.com",
      "StrongPass123!@#",
      "MigUser",
    );
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO memory_learning_jobs (
        id, user_id, conversation_id, message_id, agent_id, provenance_source,
        payload_json, idempotency_key, status, attempts, max_attempts, created_at, updated_at
      ) VALUES ('job_legacy_1', ?, 'conv_1', 'msg_1', NULL, 'user_direct', '{"userUtterance":"hi"}', 'turn:msg_1', 'completed', 1, 3, ?, ?)`,
    ).run(user.id, now, now);

    // Verify failure injection rolls back without recording version 6
    expect(() =>
      runMigration006(db, {
        dbPath,
        failureInjector: (stage) => {
          if (stage === "before_commit") throw new Error("Injected failure");
        },
      }),
    ).toThrow("Injected failure");

    const preVer = db
      .prepare("SELECT version FROM schema_migrations WHERE version = 6")
      .get();
    expect(preVer).toBeUndefined();

    // Now run actual upgrade
    const res = runMigration006(db, { dbPath });
    expect(res.applied).toBe(true);
    expect(res.preservedLearningJobs).toBe(1);
    expect(res.backupPath && fs.existsSync(res.backupPath)).toBe(true);

    const preserved = db
      .prepare("SELECT * FROM memory_learning_jobs WHERE id = 'job_legacy_1'")
      .get() as any;
    expect(preserved.job_kind).toBe("chat_turn");
    expect(preserved.priority).toBe(10);
    expect(preserved.conversation_id).toBe("conv_1");

    // Verify nullable conversation_id & message_id work for document_chunk jobs
    const engine = new AutonomousMemoryEngine(db);
    const batch = engine.docRepo.createBatch({
      userId: user.id,
      sourceMode: "single_file",
      rootLabel: "notes.md",
      totalFiles: 1,
    });
    const doc = engine.docRepo.createSourceDocument({
      userId: user.id,
      batchId: batch.id,
      relativePath: "notes.md",
      displayName: "notes.md",
      mediaKind: "markdown",
      mimeType: "text/markdown",
      byteSize: 42,
      contentSha256: "abc123",
    });
    const chunk = engine.docRepo.createChunk({
      userId: user.id,
      documentId: doc.id,
      chunkIndex: 0,
      chunkSha256: "chk123",
      sourceLocator: "notes.md#L1-L2",
      excerptPreview: "sample",
    });

    const { job } = engine.jobRepo.enqueueJob({
      userId: user.id,
      jobKind: "document_chunk",
      batchId: batch.id,
      documentId: doc.id,
      chunkId: chunk.id,
      provenanceSource: "tool_or_document",
      payloadJson: JSON.stringify({ text: "hello" }),
      idempotencyKey: `doc:${doc.id}:chunk:0:chk123`,
    });
    expect(job.conversationId).toBeNull();
    expect(job.messageId).toBeNull();
    expect(job.jobKind).toBe("document_chunk");
    expect(job.priority).toBe(50);

    // Enqueue a chat_turn job AFTER document_chunk and verify priority scheduling picks chat_turn first
    engine.jobRepo.enqueueJob({
      userId: user.id,
      conversationId: "conv_2",
      messageId: "msg_2",
      jobKind: "chat_turn",
      provenanceSource: "user_direct",
      payloadJson: JSON.stringify({ userUtterance: "I like tea" }),
      idempotencyKey: "turn:msg_2",
    });

    const firstPicked = engine.jobRepo.acquireNextJob();
    expect(firstPicked?.jobKind).toBe("chat_turn");
    const secondPicked = engine.jobRepo.acquireNextJob();
    expect(secondPicked?.jobKind).toBe("document_chunk");

    db.close();
  }, 15000);
});
