import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../dist-electron/server/database.js";
import { AuthService } from "../dist-electron/server/auth-service.js";
import { CompanionRepository } from "../dist-electron/server/companion-repository.js";
import { buildSpatialGraphProjection } from "../dist-electron/server/memory/engine/graph-projection.js";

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

const DOMAIN_BLUEPRINTS = [
  {
    domainKind: "preference",
    macro: "beverage",
    subs: [
      "espresso_roast",
      "matcha_ceremonial",
      "herbal_infusion",
      "cold_brew",
    ],
    vocab: ["caffeine", "morning", "barista", "extraction", "aroma"],
  },
  {
    domainKind: "constraint",
    macro: "health",
    subs: [
      "digestive_gastritis",
      "allergy_shellfish",
      "sleep_curfew",
      "ergonomics",
    ],
    vocab: ["doctor", "avoid", "symptom", "restriction", "threshold"],
  },
  {
    domainKind: "skill_context",
    macro: "nerune_arch",
    subs: [
      "sqlite_wal",
      "electron_ipc",
      "vrm_shader",
      "python_sidecar",
      "acce_router",
    ],
    vocab: ["latency", "contract", "pipeline", "throughput", "invariant"],
  },
  {
    domainKind: "goal",
    macro: "roadmap",
    subs: ["q1_release", "memory_tree", "local_gguf", "benchmarks"],
    vocab: ["milestone", "target", "deliverable", "objective", "metric"],
  },
  {
    domainKind: "habit",
    macro: "routine",
    subs: ["deep_work", "gym_cardio", "reading_sprint", "journaling"],
    vocab: ["schedule", "cadence", "session", "consistency", "ritual"],
  },
  {
    domainKind: "fact",
    macro: "reference",
    subs: [
      "hardware_rig",
      "cloud_quotas",
      "dataset_corpus",
      "network_topology",
    ],
    vocab: [
      "specification",
      "capacity",
      "configuration",
      "baseline",
      "inventory",
    ],
  },
];

async function runScaleBenchmark(scaleConfig) {
  const { totalClaims, totalSynapses, queryCount } = scaleConfig;
  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `ycw-tree-vs-flat-${totalClaims}-`),
  );
  const dbPath = path.join(tmpDir, `vault-${totalClaims}.db`);
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  // Fast bulk-fixture seeding; restored to production `synchronous = NORMAL` before measuring retrieval
  db.exec("PRAGMA synchronous = OFF;");
  initSchema(db, { dbPath });

  const auth = new AuthService(db);
  const repo = new CompanionRepository(db);
  const engine = repo.autonomousMemory;

  const reg = await auth.register(
    `bench.${totalClaims}@example.com`,
    "BenchPassword123!@#",
    "BenchUser",
  );
  const userId = reg.user.id;
  const agent = repo.createAgent(userId, { name: "BenchCompanion" });
  const conv = repo.createConversation(userId, {
    agentId: agent.id,
    title: `Scale ${totalClaims}`,
  });

  const claimIds = [];
  const ancientNeedleCases = [];
  const crossBranchCases = [];

  // 1. Seed 40 ground-truth Ancient Deep-Branch Claims & 40 Ancient Constraints (oldest in DB!)
  const archSeedOps = [];
  for (let k = 0; k < 40; k++) {
    const bp = DOMAIN_BLUEPRINTS[2]; // skill_context.nerune_arch
    const sub = bp.subs[k % bp.subs.length];
    const modTag = `archmodule_${k}`;
    archSeedOps.push({
      operation: "create",
      topicCanonicalKey: `skill_context.nerune_arch.${sub}_${k}`,
      topicLabel: `Nerune ${sub} ${modTag}`,
      domainKind: "skill_context",
      subjectSlot: `arch:deep_${k}`,
      // Statement intentionally uses words distinct from the topic label query to test semantic/tree branch routing!
      statement: `Subsystem specification #${k}: enforces deterministic zero-copy ringbuffer serialization under backpressure load.`,
      provenanceSource: "user_direct",
      proposedVisibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.9,
      salienceScore: 0.88,
      evidenceExcerpt: `subsystem spec ${k}`,
    });
    ancientNeedleCases.push({
      index: k,
      query: `nerune ${sub.replace(/_/g, " ")} ${modTag}`,
      expectedClaimId: null,
    });
  }

  const archSeedRes = engine.integration.integrateChangeSet(
    userId,
    {
      changesetId: "cs_ground_truth_arch",
      userId,
      idempotencyKey: "idem_ground_truth_arch",
      claimOps: archSeedOps,
    },
    { agentId: agent.id, conversationId: conv.id },
  );
  for (let k = 0; k < 40; k++) {
    ancientNeedleCases[k].expectedClaimId = archSeedRes.claims[k].id;
    claimIds.push(archSeedRes.claims[k].id);
  }

  const constraintSeedOps = [];
  const constraintDrugs = [
    "omeprazole",
    "pantoprazole",
    "famotidine",
    "sucralfate",
    "lansoprazole",
  ];
  for (let k = 0; k < 40; k++) {
    const drug = constraintDrugs[k % constraintDrugs.length];
    constraintSeedOps.push({
      operation: "create",
      topicCanonicalKey: `constraint.health.rule_${k}`,
      topicLabel: `Medical Regimen Rule ${k}`,
      domainKind: "constraint",
      subjectSlot: `health:ancient_rule_${k}`,
      statement: `Clinical safety protocol #${k}: strict fasting ${drug} dosage window after 16:00 due to gastric ulcer flare_${k}.`,
      provenanceSource: "user_direct",
      proposedVisibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.96,
      importance: 0.93,
      salienceScore: 0.9,
      evidenceExcerpt: `ulcer protocol ${k}`,
    });
  }

  const constraintSeedRes = engine.integration.integrateChangeSet(
    userId,
    {
      changesetId: "cs_ground_truth_constraints",
      userId,
      idempotencyKey: "idem_ground_truth_constraints",
      claimOps: constraintSeedOps,
    },
    { agentId: agent.id, conversationId: conv.id },
  );
  const ancientConstraintClaims = constraintSeedRes.claims;
  for (const c of ancientConstraintClaims) claimIds.push(c.id);

  // 2. Populate bulk background corpus up to `totalClaims - 40` across ~220 branches
  //    (plus one 120-claim overgrown topic to exercise Phase 2 Auto-Split!)
  const bulkTarget = totalClaims - 40;
  for (let offset = claimIds.length; offset < bulkTarget; offset += 100) {
    const ops = [];
    for (let j = 0; j < 100 && offset + j < bulkTarget; j++) {
      const i = offset + j;
      const bp = DOMAIN_BLUEPRINTS[i % DOMAIN_BLUEPRINTS.length];
      const sub = bp.subs[i % bp.subs.length];
      const v1 = bp.vocab[i % bp.vocab.length];
      const v2 = bp.vocab[(i + 2) % bp.vocab.length];
      const isOvergrownBucket = i >= 200 && i < 320;
      const topicKey = isOvergrownBucket
        ? "fact.reference.mega_archive"
        : `${bp.domainKind}.${bp.macro}.${sub}_b${i % 45}`;
      ops.push({
        operation: "create",
        topicCanonicalKey: topicKey,
        topicLabel: isOvergrownBucket
          ? "Mega Archive Bucket"
          : `${bp.macro} ${sub} #${i % 45}`,
        domainKind: isOvergrownBucket ? "fact" : bp.domainKind,
        subjectSlot: `corpus:slot_${i}`,
        statement: `Corpus memory record #${i}: companion system ${v1} ${v2} artifact_${i} group_${i % 60} tag_${i % 120}.`,
        provenanceSource: "user_direct",
        proposedVisibilityScope: "user_global",
        privacyClassification: "standard",
        confidence: 0.9,
        importance: 0.52 + (i % 5) * 0.08,
        salienceScore: 0.62,
        evidenceExcerpt: `${v1} artifact_${i}`,
      });
    }
    const res = engine.integration.integrateChangeSet(
      userId,
      {
        changesetId: `cs_bulk_${offset}`,
        userId,
        idempotencyKey: `idem_bulk_${offset}`,
        claimOps: ops,
      },
      { agentId: agent.id, conversationId: conv.id },
    );
    for (const c of res.claims) claimIds.push(c.id);
  }

  // 3. Insert 40 Recent Beverage Preference Claims and link each via Cross-Branch `contradicts` Synapse
  //    to its corresponding Ancient Health Constraint (#40..#79)!
  const recentPrefOps = [];
  for (let k = 0; k < 40; k++) {
    recentPrefOps.push({
      operation: "create",
      topicCanonicalKey: `preference.beverage.evening_choice_${k}`,
      topicLabel: `Evening Beverage Choice ${k}`,
      domainKind: "preference",
      subjectSlot: `beverage:evening_${k}`,
      statement: `User enjoys ordering sweet vanilla cold brew blend_${k} during late afternoon coding.`,
      provenanceSource: "user_direct",
      proposedVisibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.93,
      importance: 0.85,
      salienceScore: 0.86,
      evidenceExcerpt: `vanilla cold brew blend_${k}`,
    });
  }
  const recentPrefRes = engine.integration.integrateChangeSet(
    userId,
    {
      changesetId: "cs_recent_prefs",
      userId,
      idempotencyKey: "idem_recent_prefs",
      claimOps: recentPrefOps,
    },
    { agentId: agent.id, conversationId: conv.id },
  );
  for (const c of recentPrefRes.claims) claimIds.push(c.id);

  // Run Phase 2 Auto-Split Consolidation & drain FTS/Embedding outbox
  const tSplit0 = performance.now();
  const splitStats = engine.topicClaimRepo.consolidateOvergrownTopics(
    userId,
    6,
  );
  const autoSplitMs = Math.round((performance.now() - tSplit0) * 1000) / 1000;
  engine.indexWorker.processPendingOutbox(userId, totalClaims + 500);

  // Populate Cross-Branch Ground-Truth Synapses + Bulk Graph Synapses
  db.exec("BEGIN IMMEDIATE");
  for (let k = 0; k < 40; k++) {
    const prefClaim = recentPrefRes.claims[k];
    const constraintClaim = ancientConstraintClaims[k];
    engine.synRepo.upsertSynapse({
      userId,
      sourceClaimId: prefClaim.id,
      targetClaimId: constraintClaim.id,
      relType: "contradicts",
      weight: 0.9,
    });
    crossBranchCases.push({
      query: `vanilla cold brew blend_${k} afternoon drink`,
      expectedPrefId: prefClaim.id,
      expectedCrossConstraintId: constraintClaim.id,
    });
  }

  const relTypes = [
    "supports",
    "co_occurs",
    "refines",
    "depends_on",
    "temporal_next",
  ];
  const bulkSynStmt = db.prepare(
    `INSERT OR IGNORE INTO memory_claim_synapses (
       id, user_id, source_claim_id, target_claim_id, rel_type,
       weight, evidence_count, auto_generated, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
  );
  const synNow = new Date().toISOString();
  for (let i = 0; i < totalSynapses; i++) {
    const src = claimIds[i % claimIds.length];
    const tgt =
      claimIds[
        (i + 17 + Math.floor(i / claimIds.length) * 23) % claimIds.length
      ];
    if (src === tgt) continue;
    bulkSynStmt.run(
      `csyn_bench_${totalClaims}_${i}`,
      userId,
      src,
      tgt,
      relTypes[i % relTypes.length],
      0.62,
      synNow,
      synNow,
    );
  }
  db.exec("COMMIT");
  // Restore production WAL durability mode before executing retrieval benchmarks
  db.exec("PRAGMA synchronous = NORMAL;");
  db.exec("PRAGMA wal_checkpoint(PASSIVE);");

  // Prepare mixed realistic workload queries
  const mixedQueries = [];
  for (let i = 0; i < queryCount; i++) {
    const mode = i % 4;
    if (mode === 0) {
      const targetIdx = (i * 37) % claimIds.length;
      mixedQueries.push(
        `companion system artifact_${targetIdx} tag_${targetIdx % 120}`,
      );
    } else if (mode === 1) {
      mixedQueries.push(
        ancientNeedleCases[i % ancientNeedleCases.length].query,
      );
    } else if (mode === 2) {
      mixedQueries.push(crossBranchCases[i % crossBranchCases.length].query);
    } else {
      const naturalPrompts = [
        "Hôm nay tôi nên uống đồ uống gì buổi chiều?",
        "What are my Nerune SQLite architecture latency invariants?",
        "Bạn nhớ gì về sở thích và các lưu ý sức khỏe của tôi?",
        "Show my Q1 roadmap milestones and benchmark targets",
      ];
      mixedQueries.push(naturalPrompts[i % naturalPrompts.length]);
    }
  }

  function evaluateStrategy(strategy) {
    // Clear caches before each strategy run for a fair cold+warm trajectory
    engine.retrieval.invalidateTopicCache(userId);
    for (const cid of claimIds) engine.retrieval.invalidateClaim(cid);

    const mixedLatencies = [];
    let totalCandidatesEvaluated = 0;
    for (const q of mixedQueries) {
      const t0 = performance.now();
      const cap = engine.retrieval.retrieve(userId, q, {
        agentId: agent.id,
        conversationId: conv.id,
        topK: 6,
        maxChars: 1800,
        touchAccess: false,
        retrievalStrategy: strategy,
      });
      mixedLatencies.push(performance.now() - t0);
      totalCandidatesEvaluated += cap.candidatesEvaluated ?? 0;
    }

    // Ground-Truth Quality Test 1: Ancient Deep-Branch Recall@6 (outside top-500 recency window)
    let ancientHits = 0;
    for (const tc of ancientNeedleCases) {
      const cap = engine.retrieval.retrieve(userId, tc.query, {
        agentId: agent.id,
        topK: 6,
        touchAccess: false,
        retrievalStrategy: strategy,
      });
      if (cap.selectedClaimIds.includes(tc.expectedClaimId)) {
        ancientHits += 1;
      }
    }

    // Ground-Truth Quality Test 2: Cross-Branch Synapse Constraint Recall@6 & Conflict Warning Detection
    let crossBranchConstraintHits = 0;
    let conflictWarningHits = 0;
    for (const cb of crossBranchCases) {
      const cap = engine.retrieval.retrieve(userId, cb.query, {
        agentId: agent.id,
        topK: 6,
        touchAccess: false,
        retrievalStrategy: strategy,
      });
      if (cap.selectedClaimIds.includes(cb.expectedCrossConstraintId)) {
        crossBranchConstraintHits += 1;
      }
      if (cap.conflictWarnings.length > 0) {
        conflictWarningHits += 1;
      }
    }

    return {
      mixedQueryLatency: summarizeMs(mixedLatencies),
      avgCandidatesEvaluated:
        Math.round((totalCandidatesEvaluated / mixedQueries.length) * 10) / 10,
      ancientDeepBranchRecallAt6Pct:
        Math.round((ancientHits / ancientNeedleCases.length) * 1000) / 10,
      crossBranchSynapseRecallAt6Pct:
        Math.round(
          (crossBranchConstraintHits / crossBranchCases.length) * 1000,
        ) / 10,
      crossBranchConflictDetectionPct:
        Math.round((conflictWarningHits / crossBranchCases.length) * 1000) / 10,
    };
  }

  const flatLegacy = evaluateStrategy("flat_legacy");
  const treeHybrid = evaluateStrategy("tree_hybrid");

  // 4. Measure 3D Observatory Spatial Projection: O(N^2) `content` clustering vs O(N) `tree` regions
  const allTopics = engine.topicClaimRepo.listTopics(userId, 2500);
  const sampleClaims = engine.topicClaimRepo.listClaims(userId, {
    lifecycleState: "active",
    limit: 2000,
  });
  const tContent0 = performance.now();
  const contentProj = buildSpatialGraphProjection(
    allTopics,
    sampleClaims,
    "content",
  );
  const contentProjectionMs =
    Math.round((performance.now() - tContent0) * 1000) / 1000;

  const tTree0 = performance.now();
  const treeProj = buildSpatialGraphProjection(allTopics, sampleClaims, "tree");
  const treeProjectionMs =
    Math.round((performance.now() - tTree0) * 1000) / 1000;

  const actualSynapses = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM memory_claim_synapses WHERE user_id = ?",
      )
      .get(userId).cnt,
  );
  const actualTopics = Number(
    db
      .prepare("SELECT COUNT(*) AS cnt FROM memory_topics WHERE user_id = ?")
      .get(userId).cnt,
  );

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  return {
    scale: {
      activeClaims: claimIds.length,
      topicsInTree: actualTopics,
      synapses: actualSynapses,
      queriesEvaluated: queryCount,
      autoSplitConsolidation: { ...splitStats, latencyMs: autoSplitMs },
    },
    flatLegacy,
    treeHybrid,
    speedupFactorAvg:
      Math.round(
        (flatLegacy.mixedQueryLatency.avgMs /
          Math.max(0.001, treeHybrid.mixedQueryLatency.avgMs)) *
          100,
      ) / 100,
    candidateReductionPct:
      Math.round(
        ((flatLegacy.avgCandidatesEvaluated -
          treeHybrid.avgCandidatesEvaluated) /
          Math.max(1, flatLegacy.avgCandidatesEvaluated)) *
          1000,
      ) / 10,
    observatory3dProjection2kNodes: {
      legacyContentClusterMs: contentProjectionMs,
      legacyRegions: contentProj.regions.length,
      newTreeBranchMs: treeProjectionMs,
      newTreeRegions: treeProj.regions.length,
      projectionSpeedupFactor:
        Math.round(
          (contentProjectionMs / Math.max(0.001, treeProjectionMs)) * 100,
        ) / 100,
    },
  };
}

async function main() {
  const scaleArg = process.argv.find((a) => a.startsWith("--scales="));
  const requested = scaleArg
    ? scaleArg
        .slice("--scales=".length)
        .split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => n > 0)
    : [1000, 5000, 15000];

  const allScales = [
    { totalClaims: 1000, totalSynapses: 2500, queryCount: 160 },
    { totalClaims: 5000, totalSynapses: 12500, queryCount: 160 },
    { totalClaims: 15000, totalSynapses: 35000, queryCount: 160 },
  ];
  const scales = allScales.filter((s) => requested.includes(s.totalClaims));

  const results = [];
  for (const sc of scales) {
    results.push(await runScaleBenchmark(sc));
  }

  console.log(
    JSON.stringify(
      {
        benchmark:
          "Nerune Hierarchical Tree + Cross-Branch Graph vs Flat Legacy Retrieval",
        environment: {
          platform: `${os.platform()} ${os.release()} (${os.arch()})`,
          cpuModel: os.cpus()[0]?.model || "unknown",
          nodeVersion: process.version,
        },
        comparisons: results,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
