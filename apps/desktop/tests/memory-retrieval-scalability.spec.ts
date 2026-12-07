import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema, runWalCheckpoint } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import {
  AutonomousMemoryEngine,
  AutonomousRetrievalService,
  LocalIndexWorker,
  MAX_VECTOR_CACHE_ENTRIES,
} from "../electron/server/memory/engine/index.js";
import type { EmbeddingProvider } from "../electron/server/memory/indexers.js";

describe("P2-C/D Memory Retrieval Scalability, EmbeddingProvider & SQLite WAL Maintenance", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("retrieves FTS-matched claims beyond the 500-claim window and bounds vectorCache LRU", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    const auth = new AuthService(db);
    const reg = await auth.register(
      "scale@desktop.local",
      "Password1234!",
      "Scale User",
    );
    const userId = reg.user.id;
    const engine = new AutonomousMemoryEngine(db);

    const topic = engine.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: "scale.notes",
      label: "Scale Notes",
      domainKind: "fact",
    });

    // Seed an older target claim first (so it falls outside the newest 500 rows)
    const targetClaim = engine.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: null,
      statement: "User keeps an antique brass astrolabe in Kyoto.",
      normalizedHash: crypto
        .createHash("sha256")
        .update("astrolabe_kyoto")
        .digest("hex"),
      subjectSlot: "heirloom.astrolabe",
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.9,
      salienceScore: 0.9,
      validFrom: "2026-01-01T00:00:00.000Z",
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    engine.topicClaimRepo.upsertFtsEntry({
      claimId: targetClaim.id,
      userId,
      topicLabel: topic.label,
      statement: targetClaim.statement,
      subjectSlot: targetClaim.subjectSlot,
    });
    engine.indexWorker.upsertClaimEmbedding(targetClaim, topic.label);

    // Seed 540 newer filler claims
    const baseMs = Date.parse("2026-02-01T00:00:00.000Z");
    for (let i = 0; i < 540; i += 1) {
      const ts = new Date(baseMs + i * 1000).toISOString();
      const stmt = `Filler note number ${i} about ordinary daily routine`;
      const clm = engine.topicClaimRepo.insertClaim({
        userId,
        topicId: topic.id,
        learnedByAgentId: null,
        statement: stmt,
        normalizedHash: crypto.createHash("sha256").update(stmt).digest("hex"),
        subjectSlot: null,
        provenanceSource: "user_direct",
        trustState: "corroborated",
        lifecycleState: "active",
        visibilityScope: "user_global",
        privacyClassification: "standard",
        confidence: 0.7,
        importance: 0.5,
        salienceScore: 0.5,
        validFrom: ts,
        validUntil: null,
        purgeAfterAt: null,
        legacyNeuronId: null,
        legacyMemoryId: null,
        createdAt: ts,
        updatedAt: ts,
      });
      engine.indexWorker.upsertClaimEmbedding(clm, topic.label);
    }

    const capsule = engine.retrieval.retrieve(
      userId,
      "Where is the antique brass astrolabe?",
      { topK: 5 },
    );
    expect(capsule.selectedClaimIds).toContain(targetClaim.id);
    expect(capsule.compiledText).toContain("astrolabe");
    expect(engine.retrieval.getVectorCacheSize()).toBeLessThanOrEqual(
      MAX_VECTOR_CACHE_ENTRIES,
    );

    engine.retrieval.invalidateVectorCache(targetClaim.id);
    engine.retrieval.invalidateVectorCache();
    expect(engine.retrieval.getVectorCacheSize()).toBe(0);
    db.close();
  });

  it("detects embedding model mismatch and rebuilds indexes via LocalIndexWorker.reconcile()", async () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    const auth = new AuthService(db);
    const reg = await auth.register(
      "embed@desktop.local",
      "Password1234!",
      "Embed User",
    );
    const userId = reg.user.id;
    const engine = new AutonomousMemoryEngine(db);

    const topic = engine.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: "embed.topic",
      label: "Embed Topic",
      domainKind: "fact",
    });
    const claim = engine.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: null,
      statement: "User prefers dark espresso in the morning.",
      normalizedHash: crypto
        .createHash("sha256")
        .update("espresso")
        .digest("hex"),
      subjectSlot: "drink.morning",
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.9,
      importance: 0.8,
      salienceScore: 0.8,
      validFrom: "2026-01-01T00:00:00.000Z",
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });
    engine.topicClaimRepo.upsertFtsEntry({
      claimId: claim.id,
      userId,
      topicLabel: topic.label,
      statement: claim.statement,
      subjectSlot: claim.subjectSlot,
    });
    engine.indexWorker.upsertClaimEmbedding(claim, topic.label);

    const customEmbedder: EmbeddingProvider = {
      id: "custom-semantic-8d-v2",
      dimensions: 8,
      embed: () => [1, 0, 0, 0, 0, 0, 0, 0],
    };

    const customRetrieval = new AutonomousRetrievalService(
      db,
      engine.topicClaimRepo,
      engine.synRepo,
      engine.policyService,
      engine.workingMemory,
      customEmbedder,
    );
    const beforeReconcile = customRetrieval.retrieve(userId, "espresso");
    expect(beforeReconcile.degradedModes).toContain("embedding_model_mismatch");

    const customWorker = new LocalIndexWorker(
      db,
      engine.topicClaimRepo,
      engine.jobRepo,
      customEmbedder,
    );
    const rec = customWorker.reconcile(userId);
    expect(rec.rebuiltIndexes).toBe(1);

    const afterReconcile = customRetrieval.retrieve(userId, "espresso");
    expect(afterReconcile.degradedModes).not.toContain(
      "embedding_model_mismatch",
    );
    expect(afterReconcile.selectedClaimIds).toContain(claim.id);
    db.close();
  });

  it("checkpoints and truncates file-backed WAL databases cleanly", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-wal-"));
    tempDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, "wal-test.db");

    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    initSchema(db);

    const auth = new AuthService(db);
    await auth.register("wal@desktop.local", "Password1234!", "WAL User");

    const ckpt = runWalCheckpoint(db, "TRUNCATE");
    expect(ckpt).not.toBeNull();
    expect(ckpt!.busy).toBe(0);

    db.close();
  });
});
