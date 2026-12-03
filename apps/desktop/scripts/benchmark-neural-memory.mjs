import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../dist-electron/server/database.js";
import { AuthService } from "../dist-electron/server/auth-service.js";
import { CompanionRepository } from "../dist-electron/server/companion-repository.js";

function percentile(sorted, pct) {
  if (sorted.length === 0) return 0;
  const k = (sorted.length - 1) * pct;
  const f = Math.floor(k);
  const c = Math.min(f + 1, sorted.length - 1);
  if (f === c) return sorted[f];
  return sorted[f] + (sorted[c] - sorted[f]) * (k - f);
}

function summarizeMs(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg =
    samples.reduce((acc, v) => acc + v, 0) / Math.max(1, samples.length);
  return {
    avgMs: Math.round(avg * 1000) / 1000,
    p50Ms: Math.round(percentile(sorted, 0.5) * 1000) / 1000,
    p95Ms: Math.round(percentile(sorted, 0.95) * 1000) / 1000,
    p99Ms: Math.round(percentile(sorted, 0.99) * 1000) / 1000,
  };
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-bench-amem-"));
  const dbPath = path.join(tmpDir, "bench-vrm-005.db");
  const db = new DatabaseSync(dbPath);
  initSchema(db, { dbPath });

  const auth = new AuthService(db);
  const repo = new CompanionRepository(db);
  const engine = repo.autonomousMemory;

  const reg = await auth.register(
    "bench@example.com",
    "BenchPassword123!@#",
    "BenchUser",
  );
  const userId = reg.user.id;
  const agent = repo.createAgent(userId, { name: "BenchCompanion" });
  const conv = repo.createConversation(userId, {
    agentId: agent.id,
    title: "Benchmark Conversation",
  });

  const TARGET_CLAIMS = 5000;
  const TARGET_SYNAPSES = 10000;
  const QUERY_ITERATIONS = 200;

  const domainKinds = [
    "preference",
    "fact",
    "habit",
    "goal",
    "constraint",
    "skill_context",
  ];
  const relTypes = [
    "supports",
    "co_occurs",
    "refines",
    "depends_on",
    "temporal_next",
    "contradicts",
  ];

  const createdClaimIds = [];
  const singleClaimWriteLatencies = [];

  // 1. Measure 200 single-claim ChangeSet writes (real TX + validator + FTS5 + outbox)
  for (let i = 0; i < 200; i++) {
    const dk = domainKinds[i % domainKinds.length];
    const t0 = performance.now();
    const res = engine.integration.integrateChangeSet(
      userId,
      {
        changesetId: `cs_single_${i}`,
        userId,
        idempotencyKey: `idem_single_${i}`,
        claimOps: [
          {
            operation: "create",
            topicCanonicalKey: `bench.topic_${i % 250}`,
            topicLabel: `Benchmark Topic ${i % 250}`,
            domainKind: dk,
            subjectSlot: `bench:slot_${i}`,
            statement: `Benchmark claim #${i}: companion architecture pattern_${i} cluster_${i % 20} keyword_${i % 100}`,
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.92,
            importance: 0.55 + (i % 5) * 0.08,
            salienceScore: 0.65,
            evidenceExcerpt: `pattern_${i} keyword_${i % 100}`,
          },
        ],
      },
      { agentId: agent.id, conversationId: conv.id },
    );
    singleClaimWriteLatencies.push(performance.now() - t0);
    for (const c of res.claims) createdClaimIds.push(c.id);
  }

  // 2. Populate remaining 4,800 claims via batched 100-claim ChangeSets
  for (let offset = 200; offset < TARGET_CLAIMS; offset += 100) {
    const ops = [];
    for (let j = 0; j < 100 && offset + j < TARGET_CLAIMS; j++) {
      const i = offset + j;
      const dk = domainKinds[i % domainKinds.length];
      ops.push({
        operation: "create",
        topicCanonicalKey: `bench.topic_${i % 250}`,
        topicLabel: `Benchmark Topic ${i % 250}`,
        domainKind: dk,
        subjectSlot: `bench:slot_${i}`,
        statement: `Benchmark claim #${i}: companion architecture pattern_${i} cluster_${i % 20} keyword_${i % 100}`,
        provenanceSource: "user_direct",
        proposedVisibilityScope: "user_global",
        privacyClassification: "standard",
        confidence: 0.9,
        importance: 0.5 + (i % 5) * 0.09,
        salienceScore: 0.6,
        evidenceExcerpt: `pattern_${i} keyword_${i % 100}`,
      });
    }
    const res = engine.integration.integrateChangeSet(
      userId,
      {
        changesetId: `cs_batch_${offset}`,
        userId,
        idempotencyKey: `idem_batch_${offset}`,
        claimOps: ops,
      },
      { agentId: agent.id, conversationId: conv.id },
    );
    for (const c of res.claims) createdClaimIds.push(c.id);
  }

  // 3. Index all 5,000 claims (FTS5 + 128-d deterministic vectors) via LocalIndexWorker
  const tIndex = performance.now();
  const indexed = engine.indexWorker.processPendingOutbox(userId, 6000);
  const indexDrainMs = Math.round((performance.now() - tIndex) * 1000) / 1000;

  // 4. Measure 200 individual synapse writes & bulk-populate up to 10,000 synapses
  const synapseWriteLatencies = [];
  for (let i = 0; i < 200; i++) {
    const src = createdClaimIds[i];
    const tgt = createdClaimIds[(i + 7) % createdClaimIds.length];
    const t0 = performance.now();
    engine.synRepo.upsertSynapse({
      userId,
      sourceClaimId: src,
      targetClaimId: tgt,
      relType: relTypes[i % relTypes.length],
      weight: 0.72,
    });
    synapseWriteLatencies.push(performance.now() - t0);
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    for (let i = 200; i < TARGET_SYNAPSES; i++) {
      const src = createdClaimIds[i % createdClaimIds.length];
      const tgt =
        createdClaimIds[
          (i + 13 + Math.floor(i / createdClaimIds.length) * 17) %
            createdClaimIds.length
        ];
      if (src === tgt) continue;
      engine.synRepo.upsertSynapse({
        userId,
        sourceClaimId: src,
        targetClaimId: tgt,
        relType: relTypes[i % relTypes.length],
        weight: 0.65,
      });
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  // 5. Measure pre-stream LearningJobScheduler.enqueueTurn overhead (200 turns)
  const enqueueLatencies = [];
  for (let i = 0; i < QUERY_ITERATIONS; i++) {
    const t0 = performance.now();
    engine.scheduler.enqueueTurn({
      userId,
      conversationId: conv.id,
      messageId: `msg_bench_${i}`,
      agentId: agent.id,
      provenanceSource: "user_direct",
      userUtterance: `Remember I enjoyed green tea batch ${i} this morning.`,
    });
    enqueueLatencies.push(performance.now() - t0);
  }

  // 6. Measure Hybrid Retrieval (FTS5 + 128-d Cosine + 2-hop BFS + Capsule Compile)
  const hybridRetrieveLatencies = [];
  let retrievedClaimsTotal = 0;
  for (let i = 0; i < QUERY_ITERATIONS; i++) {
    const q = `companion architecture pattern_${(i * 19) % TARGET_CLAIMS} keyword_${i % 100}`;
    const t0 = performance.now();
    const capsule = engine.retrieval.retrieve(userId, q, {
      agentId: agent.id,
      conversationId: conv.id,
      topK: 6,
      maxChars: 1600,
      touchAccess: false,
    });
    hybridRetrieveLatencies.push(performance.now() - t0);
    retrievedClaimsTotal += capsule.selectedClaimIds.length;
  }

  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  const dbSizeBytes = fs.statSync(dbPath).size;
  const memUsage = process.memoryUsage();
  const totalClaimsFinal = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM memory_claims WHERE user_id = ? AND lifecycle_state = 'active'",
      )
      .get(userId).cnt,
  );
  const totalSynapsesFinal = Number(
    db
      .prepare("SELECT COUNT(*) AS cnt FROM memory_claim_synapses WHERE user_id = ?")
      .get(userId).cnt,
  );
  const totalEmbeddingsFinal = Number(
    db
      .prepare("SELECT COUNT(*) AS cnt FROM memory_claim_embeddings WHERE user_id = ?")
      .get(userId).cnt,
  );

  const report = {
    engine: "Migration 005 Local-First AutonomousMemoryEngine",
    environment: {
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0]?.model || "unknown",
      cpuLogicalCores: os.cpus().length,
      totalSystemRamGb:
        Math.round((os.totalmem() / (1024 * 1024 * 1024)) * 10) / 10,
      nodeVersion: process.version,
    },
    dataset: {
      activeClaims: totalClaimsFinal,
      synapses: totalSynapsesFinal,
      embeddings128d: totalEmbeddingsFinal,
      indexedOutboxCompleted: indexed.completed,
      queryIterations: QUERY_ITERATIONS,
      avgRetrievedClaimsPerQuery:
        Math.round((retrievedClaimsTotal / QUERY_ITERATIONS) * 100) / 100,
    },
    metrics: {
      singleClaimIntegrateWrite: summarizeMs(singleClaimWriteLatencies),
      synapseUpsertWrite: summarizeMs(synapseWriteLatencies),
      preStreamSchedulerEnqueue: summarizeMs(enqueueLatencies),
      hybridRetrieval5kClaims10kSynapses: summarizeMs(hybridRetrieveLatencies),
      initialIndexOutboxDrainTotalMs: indexDrainMs,
    },
    footprint: {
      sqliteDbSizeKb: Math.round((dbSizeBytes / 1024) * 10) / 10,
      sqliteDbSizeMb: Math.round((dbSizeBytes / (1024 * 1024)) * 100) / 100,
      bytesPerClaimApprox: Math.round(
        dbSizeBytes / Math.max(1, totalClaimsFinal),
      ),
      nodeRssMb: Math.round((memUsage.rss / (1024 * 1024)) * 100) / 100,
      nodeHeapUsedMb:
        Math.round((memUsage.heapUsed / (1024 * 1024)) * 100) / 100,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
