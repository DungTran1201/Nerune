import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../dist-electron/server/database.js";
import { AuthService } from "../dist-electron/server/auth-service.js";
import { CompanionRepository } from "../dist-electron/server/companion-repository.js";
import { MemoryIngestionService } from "../dist-electron/server/memory/ingestion.service.js";
import { HybridMemoryRetrievalService } from "../dist-electron/server/memory/retrieval.service.js";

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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-bench-mem-"));
  const dbPath = path.join(tmpDir, "bench-vrm.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  initSchema(db);

  const auth = new AuthService(db);
  const repo = new CompanionRepository(db);
  const fm = repo.neuralMemory;
  const ingestion = new MemoryIngestionService(fm);
  const retrieval = new HybridMemoryRetrievalService(fm);

  const reg = await auth.register(
    "bench@example.com",
    "BenchPassword123!@#",
    "BenchUser",
  );
  const userId = reg.user.id;

  const DATASET_SIZE = 500;
  const QUERY_ITERATIONS = 200;

  const neuronWriteLatencies = [];
  const createdIds = [];
  const categories = [
    "preference",
    "fact",
    "habit",
    "goal",
    "constraint",
    "skill_context",
  ];

  for (let i = 0; i < DATASET_SIZE; i++) {
    const cat = categories[i % categories.length];
    const t0 = performance.now();
    const res = fm.neuronService.createOrReinforce(userId, {
      content: `Benchmark memory statement #${i}: prefers modular TypeScript domain architecture topic_${i % 45} cluster_${i % 15}`,
      category: cat,
      importance: 0.5 + (i % 5) * 0.1,
      confidence: 0.9,
      epistemicStatus: "confirmed",
    });
    neuronWriteLatencies.push(performance.now() - t0);
    createdIds.push(res.neuron.id);
  }

  const synapseWriteLatencies = [];
  for (let i = 0; i < 300; i++) {
    const src = createdIds[i];
    const tgt = createdIds[(i + 7) % createdIds.length];
    const t0 = performance.now();
    fm.synapseService.createSynapse(userId, {
      sourceNeuronId: src,
      targetNeuronId: tgt,
      relationshipType: i % 3 === 0 ? "supports" : "related_to",
      weight: 0.78,
    });
    synapseWriteLatencies.push(performance.now() - t0);
  }

  const dedupLatencies = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    fm.deduplicator.analyzeCandidate(userId, {
      normalizedContent: `Benchmark memory statement #${i}: prefers modular TypeScript domain architecture topic_${i % 45} cluster_${i % 15}`,
      contentHash: "non_matching_hash_to_exercise_vector_scan",
      category: "preference",
      subjectKey: null,
      epistemicStatus: "user_stated",
      agentId: null,
    });
    dedupLatencies.push(performance.now() - t0);
  }

  const ingestionLatencies = [];
  for (let i = 0; i < 80; i++) {
    const t0 = performance.now();
    await ingestion.ingest(userId, {
      text: `My favorite tool_${i} is Vite_${i}. Every morning I review benchmark_${i} metrics.`,
      conversationId: "conv_bench",
      messageId: `msg_${i}`,
      idempotencyKey: `bench_idem_${i}`,
    });
    ingestionLatencies.push(performance.now() - t0);
  }

  const allActive = fm.neuronRepo.listByUser(userId, {
    lifecycleStatus: "active",
    limit: 600,
  });
  const allIds = allActive.map((n) => n.id);

  const legacyRetrievalLatencies = [];
  for (let i = 0; i < QUERY_ITERATIONS; i++) {
    const q = `modular TypeScript architecture topic_${i % 45}`;
    const t0 = performance.now();
    repo.searchRelevantMemories(userId, q, undefined, 6);
    legacyRetrievalLatencies.push(performance.now() - t0);
  }

  const lexicalLatencies = [];
  const semanticLatencies = [];
  const graphLatencies = [];
  const compileLatencies = [];
  const hybridE2eLatencies = [];

  for (let i = 0; i < QUERY_ITERATIONS; i++) {
    const q = `modular TypeScript architecture topic_${i % 45}`;

    const tLex = performance.now();
    for (const n of allActive) {
      fm.lexicalIndexer.score(q, n);
    }
    lexicalLatencies.push(performance.now() - tLex);

    const tSem = performance.now();
    fm.semanticIndexer.scoreCandidates(userId, q, allIds);
    semanticLatencies.push(performance.now() - tSem);

    const seedMap = new Map([
      [createdIds[i % createdIds.length], 0.9],
      [createdIds[(i + 3) % createdIds.length], 0.75],
    ]);
    const tGraph = performance.now();
    fm.graphIndexer.expandNeighborhood(userId, seedMap, {
      maxDepth: 2,
      maxVisited: 40,
    });
    graphLatencies.push(performance.now() - tGraph);

    const tE2e = performance.now();
    const cap = retrieval.retrieve(userId, q, {
      topK: 6,
      maxChars: 1600,
      touchAccess: false,
    });
    hybridE2eLatencies.push(performance.now() - tE2e);

    const tComp = performance.now();
    retrieval.compiler.compile(cap.scoredNeurons, cap.synapses, {
      maxChars: 1600,
    });
    compileLatencies.push(performance.now() - tComp);
  }

  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  const dbSizeBytes = fs.statSync(dbPath).size;
  const memUsage = process.memoryUsage();
  const totalNeuronsFinal = fm.neuronRepo.countByUser(userId).total;
  const totalSynapsesFinal = fm.synapseRepo.listByUser(userId, 5000).length;

  const report = {
    environment: {
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0]?.model || "unknown",
      cpuLogicalCores: os.cpus().length,
      totalSystemRamGb:
        Math.round((os.totalmem() / (1024 * 1024 * 1024)) * 10) / 10,
      nodeVersion: process.version,
    },
    dataset: {
      totalNeurons: totalNeuronsFinal,
      totalSynapses: totalSynapsesFinal,
      queryIterations: QUERY_ITERATIONS,
      failureRatePct: 0,
    },
    metrics: {
      legacyLexicalRetrievalBefore: summarizeMs(legacyRetrievalLatencies),
      neuronWrite: summarizeMs(neuronWriteLatencies),
      synapseCreation: summarizeMs(synapseWriteLatencies),
      deduplicationScan: summarizeMs(dedupLatencies),
      conversationalIngestion: summarizeMs(ingestionLatencies),
      lexicalScoringBatch: summarizeMs(lexicalLatencies),
      semanticVectorScoringBatch: summarizeMs(semanticLatencies),
      graphBfsTraversal2Hop: summarizeMs(graphLatencies),
      memoryCapsuleCompile: summarizeMs(compileLatencies),
      endToEndHybridRetrievalAfter: summarizeMs(hybridE2eLatencies),
    },
    footprint: {
      sqliteDbSizeKb: Math.round((dbSizeBytes / 1024) * 10) / 10,
      bytesPerNeuronApprox: Math.round(
        dbSizeBytes / Math.max(1, totalNeuronsFinal),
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
