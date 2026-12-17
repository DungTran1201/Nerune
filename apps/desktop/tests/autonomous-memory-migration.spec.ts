import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  initSchema,
  getDatabase,
  closeDatabase,
} from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  deriveTopicFromLegacyNeuron,
  mapLegacySynapseRelType,
} from "../electron/server/memory/migration-005.js";
import {
  ClaimSynapseRepository,
  EvidenceVersionRepository,
  LearningJobRepository,
  MemoryPolicyRepository,
  TombstoneRepository,
  TopicClaimRepository,
  WorkingMemoryRepository,
} from "../electron/server/memory/repos/index.js";

describe("AMEM-03: Local-First SQLite Migration 005 & Core Repositories", () => {
  let tmpDirs: string[] = [];

  function makeTempDbPath(filename: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-mig005-"));
    tmpDirs.push(dir);
    return path.join(dir, filename);
  }

  afterEach(() => {
    closeDatabase();
    for (const d of tmpDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tmpDirs = [];
  });

  it("fresh install runs Migrations 001..005 cleanly with all 13 physical tables + FTS5", () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);

    const applied = db
      .prepare(
        "SELECT version, name FROM schema_migrations ORDER BY version ASC",
      )
      .all() as Array<{ version: number; name: string }>;
    expect(applied.map((r) => r.version)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
    ]);
    expect(applied[4]!.name).toBe("005_autonomous_memory_engine");
    expect(applied[5]!.name).toBe("006_document_ingestion");
    expect(applied[6]!.name).toBe("007_ingest_pause_and_quota_cooldown");
    expect(applied[7]!.name).toBe("008_user_profile_and_account_security");
    expect(applied[8]!.name).toBe("009_model_manager");

    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type IN ('table') ORDER BY name ASC",
      )
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((t) => t.name));

    for (const expected of [
      "user_memory_profiles",
      "agent_memory_policies",
      "memory_topics",
      "memory_claims",
      "memory_evidence",
      "memory_claim_versions",
      "memory_claim_synapses",
      "working_memory_entries",
      "memory_learning_jobs",
      "memory_learning_events",
      "memory_claim_index_outbox",
      "memory_tombstones",
      "memory_claim_embeddings",
      "memory_claims_fts",
    ]) {
      expect(tableSet.has(expected)).toBe(true);
    }

    const fkCheck = db.prepare("PRAGMA foreign_key_check;").all();
    expect(fkCheck).toEqual([]);
    const integrity = db.prepare("PRAGMA integrity_check;").get() as {
      integrity_check: string;
    };
    expect(integrity.integrity_check).toBe("ok");

    db.close();
  });

  it("upgrades existing file-backed v0.5.0 (Migration 004) DB with VACUUM backup, avoids 'fact' mega-topic, and preserves deleted-agent safety", async () => {
    const dbPath = makeTempDbPath("vrm.db");
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA journal_mode = WAL;");

    // Initialize schema up to v4 by rolling back v5 tables & ledger before seeding v4 data
    initSchema(db);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS memory_document_chunks;
      DROP TABLE IF EXISTS memory_source_tombstones;
      DROP TABLE IF EXISTS memory_source_documents;
      DROP TABLE IF EXISTS memory_ingestion_batches;
      DROP TABLE IF EXISTS memory_claims_fts;
      DROP TABLE IF EXISTS memory_claim_embeddings;
      DROP TABLE IF EXISTS memory_tombstones;
      DROP TABLE IF EXISTS memory_claim_index_outbox;
      DROP TABLE IF EXISTS memory_learning_events;
      DROP TABLE IF EXISTS memory_learning_jobs;
      DROP TABLE IF EXISTS working_memory_entries;
      DROP TABLE IF EXISTS memory_claim_synapses;
      DROP TABLE IF EXISTS memory_claim_versions;
      DROP TABLE IF EXISTS memory_evidence;
      DROP TABLE IF EXISTS memory_claims;
      DROP TABLE IF EXISTS memory_topics;
      DROP TABLE IF EXISTS agent_memory_policies;
      DROP TABLE IF EXISTS user_memory_profiles;
      DELETE FROM schema_migrations WHERE version >= 5;
      PRAGMA foreign_keys = ON;
    `);

    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const alice = await auth.register(
      "alice.mig005@example.com",
      "StrongPass123!@#",
      "Alice",
    );
    const userId = alice.user.id;

    const agentKept = repo.createAgent(userId, {
      name: "PrivacyBot",
      behaviorPreferences: {
        proactiveEngagement: false,
        memoryRetention: false,
        expressiveness: "subtle",
      },
    });
    const agentDeleted = repo.createAgent(userId, { name: "EphemeralBot" });

    // Seed keyed + 2 unkeyed 'fact' neurons + 1 inferred neuron + 1 deleted neuron + synapse
    const n1 = repo.neuralMemory.neuronService.createOrReinforce(userId, {
      content: "My favorite drink is oolong tea",
      category: "preference",
      epistemicStatus: "confirmed",
      actor: "user",
    }).neuron;
    const n2 = repo.neuralMemory.neuronService.createOrReinforce(userId, {
      content: "I have a shiba inu dog named Mochi",
      category: "fact",
      subjectKey: null,
      topicTags: ["shiba", "mochi", "dog"],
      epistemicStatus: "user_stated",
      actor: "user",
      agentId: agentDeleted.id,
    }).neuron;
    const n3 = repo.neuralMemory.neuronService.createOrReinforce(userId, {
      content: "User prefers TypeScript strict mode for backend services",
      category: "fact",
      subjectKey: null,
      topicTags: ["typescript", "strict", "backend"],
      epistemicStatus: "inferred",
      actor: "ai_extractor",
    }).neuron;
    const nDeleted = repo.neuralMemory.neuronService.createOrReinforce(userId, {
      content: "Already deleted legacy neuron",
      category: "fact",
      actor: "user",
    }).neuron;
    repo.neuralMemory.lifecycleService.deleteNeuron(userId, nDeleted.id, {
      hard: true,
    });

    repo.neuralMemory.synapseService.createSynapse(userId, {
      sourceNeuronId: n2.id,
      targetNeuronId: n3.id,
      relationshipType: "derived_from",
    });

    // Seed an unlinked orphan row in legacy `memories`
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO memories (id, user_id, agent_id, category, content, confidence, created_at, updated_at)
       VALUES ('orphan_mem_1', ?, NULL, 'habit', 'Reviews PRs every morning with coffee', 0.9, ?, ?)`,
    ).run(userId, now, now);

    // Delete agentDeleted before migration -> sets memory_neurons.agent_id = NULL via FK
    db.prepare("DELETE FROM agents WHERE id = ?").run(agentDeleted.id);
    db.close();

    // Re-open via getDatabase() to trigger automatic VACUUM INTO backup + Migration 005
    const upgraded = getDatabase(dbPath);

    const backupFile = `${path.resolve(dbPath)}.pre-005.bak`;
    expect(fs.existsSync(backupFile)).toBe(true);

    const policyRepo = new MemoryPolicyRepository(upgraded);
    const topicClaimRepo = new TopicClaimRepository(upgraded);
    const evVerRepo = new EvidenceVersionRepository(upgraded);
    const synRepo = new ClaimSynapseRepository(upgraded);

    // Agent memoryRetention=false migrated to (0, 0)
    const keptPolicy = policyRepo.getOrCreateAgentPolicy(userId, agentKept.id);
    expect(keptPolicy.memoryContextEnabled).toBe(false);
    expect(keptPolicy.memoryLearningEnabled).toBe(false);

    const topics = topicClaimRepo.listTopics(userId);
    // Unkeyed 'fact' neurons n2 & n3 MUST NOT be lumped into a single "fact" topic!
    expect(topics.some((t) => t.canonicalKey === "fact")).toBe(false);
    expect(topics.length).toBeGreaterThanOrEqual(4);

    const claims = topicClaimRepo.listClaims(userId, {
      lifecycleState: "all_non_purged",
    });
    // n1, n2, n3 + orphan_mem_1 = 4 claims (nDeleted excluded)
    expect(claims).toHaveLength(4);

    const c1 = topicClaimRepo.getClaimByLegacyNeuronId(userId, n1.id)!;
    const c2 = topicClaimRepo.getClaimByLegacyNeuronId(userId, n2.id)!;
    const c3 = topicClaimRepo.getClaimByLegacyNeuronId(userId, n3.id)!;
    expect(c1.subjectSlot).toBe("favorite:drink");
    expect(c2.learnedByAgentId).toBeNull();
    expect(c2.trustState).toBe("corroborated");
    expect(c3.provenanceSource).toBe("inferred_unverified");
    expect(c3.trustState).toBe("unverified");

    const synList = synRepo.listByClaim(userId, c2.id);
    expect(
      synList.some((s) => s.relType === "refines" && s.targetClaimId === c3.id),
    ).toBe(true);

    expect(
      evVerRepo.listEvidenceByClaim(userId, c2.id).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      evVerRepo.listVersionsByClaim(userId, c2.id).length,
    ).toBeGreaterThanOrEqual(1);

    // FTS5 search finds migrated active claims
    const ftsHits = topicClaimRepo.searchFts(userId, "shiba Mochi");
    expect(ftsHits.some((h) => h.claimId === c2.id)).toBe(true);

    // Idempotent re-run leaves counts unchanged
    initSchema(upgraded);
    expect(
      topicClaimRepo.listClaims(userId, { lifecycleState: "all_non_purged" }),
    ).toHaveLength(4);
  });

  it("rolls back atomically on failure injection leaving Migration 004 intact", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS memory_document_chunks;
      DROP TABLE IF EXISTS memory_source_tombstones;
      DROP TABLE IF EXISTS memory_source_documents;
      DROP TABLE IF EXISTS memory_ingestion_batches;
      DROP TABLE IF EXISTS memory_claims_fts;
      DROP TABLE IF EXISTS memory_claim_embeddings;
      DROP TABLE IF EXISTS memory_tombstones;
      DROP TABLE IF EXISTS memory_claim_index_outbox;
      DROP TABLE IF EXISTS memory_learning_events;
      DROP TABLE IF EXISTS memory_learning_jobs;
      DROP TABLE IF EXISTS working_memory_entries;
      DROP TABLE IF EXISTS memory_claim_synapses;
      DROP TABLE IF EXISTS memory_claim_versions;
      DROP TABLE IF EXISTS memory_evidence;
      DROP TABLE IF EXISTS memory_claims;
      DROP TABLE IF EXISTS memory_topics;
      DROP TABLE IF EXISTS agent_memory_policies;
      DROP TABLE IF EXISTS user_memory_profiles;
      DELETE FROM schema_migrations WHERE version >= 5;
      PRAGMA foreign_keys = ON;
    `);

    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const user = await auth.register(
      "fail.mig005@example.com",
      "StrongPass123!@#",
      "FailTest",
    );
    repo.neuralMemory.neuronService.createOrReinforce(user.user.id, {
      content: "Must survive simulated migration crash",
      category: "fact",
      actor: "user",
    });

    expect(() =>
      initSchema(db, {
        failureInjector: (stage) => {
          if (stage === "after_claims") {
            throw new Error("SIMULATED_CRASH_MID_MIGRATION");
          }
        },
      }),
    ).toThrow("SIMULATED_CRASH_MID_MIGRATION");

    const versions = db
      .prepare("SELECT version FROM schema_migrations ORDER BY version")
      .all() as Array<{ version: number }>;
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4]);
    expect(repo.neuralMemory.neuronRepo.listByUser(user.user.id)).toHaveLength(
      1,
    );

    // Recovery re-run succeeds cleanly
    initSchema(db);
    const claimRepo = new TopicClaimRepository(db);
    expect(claimRepo.listClaims(user.user.id)).toHaveLength(1);
    db.close();
  });

  it("validates deterministic topic/synapse helpers and repository WorkingMemory/Job/Tombstone contracts", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const alice = await auth.register(
      "repos.mig005@example.com",
      "StrongPass123!@#",
      "Alice",
    );
    const userId = alice.user.id;

    // Topic & synapse helpers
    expect(
      deriveTopicFromLegacyNeuron({
        category: "fact",
        subjectKey: null,
        topicTagsJson: '["python","streaming"]',
        contentHash: "abcdef1234567890",
      }).canonicalKey,
    ).toBe("legacy.fact.python_streaming");
    expect(mapLegacySynapseRelType("supersedes")).toBe("temporal_next");
    expect(mapLegacySynapseRelType("derived_from")).toBe("refines");
    expect(mapLegacySynapseRelType("depends_on")).toBe("depends_on");

    // Working memory TTL isolation
    const wmRepo = new WorkingMemoryRepository(db);
    wmRepo.upsertEntry({
      userId,
      conversationId: "conv_1",
      scopeKind: "session",
      content: "Debugging SSE timeout right now",
      salienceScore: 0.85,
      ttlSeconds: 3600,
    });
    expect(wmRepo.listActive(userId, "conv_1")).toHaveLength(1);
    const futureIso = new Date(Date.now() + 7200 * 1000).toISOString();
    expect(wmRepo.listActive(userId, "conv_1", futureIso)).toHaveLength(0);
    expect(wmRepo.purgeExpired(futureIso)).toBe(1);

    // Learning job idempotency & lease acquisition
    const jobRepo = new LearningJobRepository(db);
    const firstEnq = jobRepo.enqueueJob({
      userId,
      conversationId: "conv_1",
      messageId: "msg_1",
      provenanceSource: "user_direct",
      payloadJson: JSON.stringify({ text: "hello" }),
      idempotencyKey: "turn:msg_1",
    });
    const dupEnq = jobRepo.enqueueJob({
      userId,
      conversationId: "conv_1",
      messageId: "msg_1",
      provenanceSource: "user_direct",
      payloadJson: JSON.stringify({ text: "hello" }),
      idempotencyKey: "turn:msg_1",
    });
    expect(firstEnq.created).toBe(true);
    expect(dupEnq.created).toBe(false);
    expect(dupEnq.job.id).toBe(firstEnq.job.id);

    const leased = jobRepo.acquireNextJob(60);
    expect(leased?.id).toBe(firstEnq.job.id);
    expect(leased?.status).toBe("processing");
    expect(jobRepo.acquireNextJob(60)).toBeNull();

    // Tombstone hash check & ON DELETE CASCADE on user delete
    const tombRepo = new TombstoneRepository(db);
    tombRepo.recordTombstone({
      userId,
      claimId: "clm_secret_1",
      topicCanonicalKey: "identity.secret",
      contentSha256: "deadbeef1234",
      reasonKind: "hard_forget",
    });
    expect(tombRepo.isTombstonedHash(userId, "deadbeef1234")).toBe(true);
    expect(tombRepo.isTombstonedClaimId(userId, "clm_secret_1")).toBe(true);

    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    expect(tombRepo.listByUser(userId)).toEqual([]);
    db.close();
  });
});
