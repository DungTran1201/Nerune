import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { buildSpatialGraphProjection } from "../electron/server/memory/engine/graph-projection.js";
import { deriveTopicTreePath } from "../electron/server/memory/tree-hierarchy.js";
import { createManagedServer } from "../electron/server/server.js";
import { buildClientPartitionRegions } from "../src/workspace/utils/spatial-graph-layout.js";

describe("MEM-002: Hierarchical Tree Routing, Cross-Branch Synapse Hydration, Auto-Split & 3D Tree Observatory", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-mem002-tree-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("derives normalized 1..4 level materialized tree paths without duplicating leading domain segments", () => {
    const p1 = deriveTopicTreePath("preference", "preference.beverage.coffee");
    expect(p1.treePath).toBe("/preference/beverage/coffee");
    expect(p1.treeDepth).toBe(3);
    expect(p1.macroPath).toBe("/preference/beverage");

    const p2 = deriveTopicTreePath(
      "skill_context",
      "nerune.memory.routing.beam.extra",
    );
    expect(p2.treePath).toBe("/skill_context/nerune/memory/routing");
    expect(p2.treeDepth).toBe(4);
    expect(p2.macroPath).toBe("/skill_context/nerune");
  });

  it("recalls ancient deep-branch claims and lazy-hydrates cross-branch contradicts synapses outside the 500-claim recency window while enforcing privacy boundaries", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const eng = repo.autonomousMemory;

    const reg = await auth.register(
      "tree.recall@example.com",
      "StrongPass123!@#",
      "TreeUser",
    );
    const userId = reg.user.id;
    const agentA = repo.createAgent(userId, { name: "Nora" });
    const agentB = repo.createAgent(userId, { name: "OtherPersona" });
    const conv = repo.createConversation(userId, {
      agentId: agentA.id,
      title: "Tree Recall Test",
    });

    // 1. Insert ancient claims (#0 and #1) that will soon be buried > 650 claims deep:
    //    - Ancient health constraint in `/constraint/health/stomach`
    //    - Ancient private secret in `/constraint/private/vault` (must NEVER leak via cross-branch synapse!)
    //    - Ancient other-agent scoped note (must NEVER leak to agentA!)
    const ancientRes = eng.integration.integrateChangeSet(
      userId,
      {
        changesetId: "cs_ancient_seed",
        userId,
        idempotencyKey: "idem_ancient_seed",
        claimOps: [
          {
            operation: "create",
            topicCanonicalKey: "constraint.health.stomach",
            topicLabel: "Digestive Medical Regimen",
            domainKind: "constraint",
            subjectSlot: "health:gastritis",
            statement:
              "Physician prescribed strict fasting omeprazole capsule protocol before 09:30 due to chronic duodenal ulcer.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.96,
            importance: 0.92,
            salienceScore: 0.9,
            evidenceExcerpt: "fasting omeprazole protocol duodenal ulcer",
          },
          {
            operation: "create",
            topicCanonicalKey: "skill_context.rust.tokio_runtime",
            topicLabel: "Tokio Async Runtime Architecture",
            domainKind: "skill_context",
            subjectSlot: "rust:tokio_pinning",
            statement:
              "Work-stealing worker threads use bounded MPSC channels to prevent unbounded backpressure stalls.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.94,
            importance: 0.88,
            salienceScore: 0.85,
            evidenceExcerpt:
              "bounded MPSC channels prevent backpressure stalls",
          },
        ],
      },
      { agentId: agentA.id, conversationId: conv.id },
    );

    const ancientHealthClaim = ancientRes.claims[0]!;
    const ancientRustClaim = ancientRes.claims[1]!;

    // Create a hidden `user_private` claim and another agent's `agent_scoped` claim
    const hiddenRes = eng.integration.integrateChangeSet(
      userId,
      {
        changesetId: "cs_hidden_neighbors",
        userId,
        idempotencyKey: "idem_hidden_neighbors",
        claimOps: [
          {
            operation: "create",
            topicCanonicalKey: "identity.private_diary",
            topicLabel: "Private Diary",
            domainKind: "identity",
            subjectSlot: "diary:secret_1",
            statement: "PRIVATE_HIDDEN_NEIGHBOR_DO_NOT_HYDRATE",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.95,
            importance: 0.9,
            salienceScore: 0.9,
            evidenceExcerpt: "private diary",
          },
          {
            operation: "create",
            topicCanonicalKey: "fact.agent_b_exclusive",
            topicLabel: "Agent B Exclusive",
            domainKind: "fact",
            subjectSlot: "agentb:secret_2",
            statement: "AGENT_B_SCOPED_NEIGHBOR_DO_NOT_LEAK",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "agent_scoped",
            privacyClassification: "standard",
            confidence: 0.95,
            importance: 0.9,
            salienceScore: 0.9,
            evidenceExcerpt: "agent B only",
          },
        ],
      },
      { agentId: agentB.id, conversationId: conv.id },
    );
    const privateClaim = hiddenRes.claims[0]!;
    const agentBClaim = hiddenRes.claims[1]!;
    eng.governance.updateVisibility(userId, privateClaim.id, "user_private");

    // 2. Flood 650 newer unrelated claims across 25 unrelated branches (`episode.log_0..24`)
    //    so ancient claims fall completely outside the legacy 500-claim recency window!
    const floodSubjects = [
      "astronomy",
      "archery",
      "ceramics",
      "origami",
      "aquarium",
      "calligraphy",
      "cycling",
      "woodworking",
      "photography",
      "meteorology",
    ];
    for (let batch = 0; batch < 650; batch += 100) {
      const ops = [];
      for (let j = 0; j < 100 && batch + j < 650; j++) {
        const idx = batch + j;
        const subj = floodSubjects[idx % floodSubjects.length]!;
        ops.push({
          operation: "create" as const,
          topicCanonicalKey: `episode.daily_log_${idx % 25}`,
          topicLabel: `Daily Episode Log ${idx % 25}`,
          domainKind: "episode" as const,
          subjectSlot: `episode:entry_${idx}`,
          statement: `Field notebook ${subj} record_${idx}: logged specimen_${idx * 7} calibration_${idx * 13} at station_${idx % 37}.`,
          provenanceSource: "user_direct" as const,
          proposedVisibilityScope: "user_global" as const,
          privacyClassification: "standard" as const,
          confidence: 0.85,
          importance: 0.55,
          salienceScore: 0.55,
          evidenceExcerpt: `${subj} record_${idx}`,
        });
      }
      eng.integration.integrateChangeSet(
        userId,
        {
          changesetId: `cs_flood_${batch}`,
          userId,
          idempotencyKey: `idem_flood_${batch}`,
          claimOps: ops,
        },
        { agentId: agentA.id, conversationId: conv.id },
      );
    }

    // 3. Insert recent coffee preference in `/preference/beverage/coffee` and connect it via
    //    cross-branch `contradicts` synapse to the ancient health constraint (+ synapses to forbidden claims!)
    const recentPrefRes = eng.integration.integrateChangeSet(
      userId,
      {
        changesetId: "cs_recent_coffee",
        userId,
        idempotencyKey: "idem_recent_coffee",
        claimOps: [
          {
            operation: "create",
            topicCanonicalKey: "preference.beverage.coffee",
            topicLabel: "Morning Coffee Preferences",
            domainKind: "preference",
            subjectSlot: "beverage:morning_coffee",
            statement:
              "User loves ordering double shot iced caramel latte before morning coding sessions.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.94,
            importance: 0.86,
            salienceScore: 0.88,
            evidenceExcerpt: "double shot iced caramel latte",
          },
        ],
      },
      { agentId: agentA.id, conversationId: conv.id },
    );
    const recentCoffeeClaim = recentPrefRes.claims[0]!;
    eng.indexWorker.processPendingOutbox(userId, 1000);

    // Connect cross-branch synapses: recent coffee -> ancient health constraint (`contradicts`),
    // plus attempts to bridge into `user_private` and `agentB` scoped claims
    eng.synRepo.upsertSynapse({
      userId,
      sourceClaimId: recentCoffeeClaim.id,
      targetClaimId: ancientHealthClaim.id,
      relType: "contradicts",
      weight: 0.91,
    });
    eng.synRepo.upsertSynapse({
      userId,
      sourceClaimId: recentCoffeeClaim.id,
      targetClaimId: privateClaim.id,
      relType: "supports",
      weight: 0.99,
    });
    eng.synRepo.upsertSynapse({
      userId,
      sourceClaimId: recentCoffeeClaim.id,
      targetClaimId: agentBClaim.id,
      relType: "supports",
      weight: 0.99,
    });

    // Query 1: Cross-branch coffee recommendation (does NOT contain words "gastritis", "stomach", or "espresso"!)
    const coffeeQuery = "morning caramel latte coding drink";
    const legacyCoffee = eng.retrieval.retrieve(userId, coffeeQuery, {
      agentId: agentA.id,
      retrievalStrategy: "flat_legacy",
      topK: 6,
    });
    const treeCoffee = eng.retrieval.retrieve(userId, coffeeQuery, {
      agentId: agentA.id,
      retrievalStrategy: "tree_hybrid",
      topK: 6,
    });

    // Legacy misses the ancient cross-branch gastritis constraint because it fell outside top-500 recent claims
    expect(legacyCoffee.selectedClaimIds).not.toContain(ancientHealthClaim.id);
    expect(legacyCoffee.conflictWarnings.length).toBe(0);

    // Tree-Hybrid routes to `/preference/beverage/coffee` AND lazy-hydrates the ancient `/constraint/health/stomach`
    // neighbor across branches, surfacing both the constraint claim and the conflict warning!
    expect(treeCoffee.selectedClaimIds).toContain(recentCoffeeClaim.id);
    expect(treeCoffee.selectedClaimIds).toContain(ancientHealthClaim.id);
    expect(treeCoffee.conflictWarnings.length).toBeGreaterThanOrEqual(1);
    expect(treeCoffee.compiledText).toContain("Conflict note:");
    expect(treeCoffee.candidatesEvaluated ?? 999).toBeLessThan(150);

    // Privacy & Agent Scope invariants MUST hold on cross-branch lazy hydration
    expect(treeCoffee.selectedClaimIds).not.toContain(privateClaim.id);
    expect(treeCoffee.selectedClaimIds).not.toContain(agentBClaim.id);
    expect(treeCoffee.compiledText).not.toContain("PRIVATE_HIDDEN_NEIGHBOR");
    expect(treeCoffee.compiledText).not.toContain("AGENT_B_SCOPED_NEIGHBOR");

    // Query 2: Ancient deep technical branch recall (paraphrased topic query matching branch metadata without exact rare claim words)
    const rustQuery = "tokio async runtime architecture";
    const treeRust = eng.retrieval.retrieve(userId, rustQuery, {
      agentId: agentA.id,
      retrievalStrategy: "tree_hybrid",
      topK: 6,
    });
    expect(treeRust.selectedClaimIds).toContain(ancientRustClaim.id);
    expect(
      treeRust.routedBranches?.some(
        (b) => b.canonicalKey === "skill_context.rust.tokio_runtime",
      ),
    ).toBe(true);

    db.close();
  });

  it("auto-splits overgrown topics (>64 claims) into semantic sub-branches and preserves zero-plaintext Hard Forget across parent/child summaries and binary SQLite pages", async () => {
    const dbPath = path.join(tmpDir, "tree-split-hardforget.db");
    const db = new DatabaseSync(dbPath);
    initSchema(db, { dbPath });
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const eng = repo.autonomousMemory;

    const reg = await auth.register(
      "split.forget@example.com",
      "StrongPass123!@#",
      "SplitUser",
    );
    const userId = reg.user.id;
    const agent = repo.createAgent(userId, { name: "Nora" });

    const SENTINEL = "TREESENTINEL_ZERO_LEAK_445566";
    const themes = [
      (k: number) =>
        `Kubernetes pod autoscaling cluster deployment manifest replica_${k} ingress latency policy.`,
      (k: number) =>
        `Sourdough fermentation starter hydration baking crumb oven temperature loaf_${k} flour.`,
      (k: number) =>
        `Acoustic guitar fingerstyle chord progression capo tuning melody strings_${k} practice.`,
    ];

    const ops = [];
    for (let i = 0; i < 75; i++) {
      const baseText = themes[i % 3]!(i);
      ops.push({
        operation: "create" as const,
        topicCanonicalKey: "fact.mega_knowledge_bucket",
        topicLabel: "Mega Knowledge Bucket",
        domainKind: "fact" as const,
        subjectSlot: `mega:item_${i}`,
        statement:
          i === 12
            ? `${baseText} Confidential token ${SENTINEL} classified.`
            : baseText,
        provenanceSource: "user_direct" as const,
        proposedVisibilityScope: "user_global" as const,
        privacyClassification: "standard" as const,
        confidence: 0.91,
        importance: i === 12 ? 0.99 : 0.7,
        salienceScore: 0.75,
        evidenceExcerpt: `excerpt_${i}`,
      });
    }

    const integrated = eng.integration.integrateChangeSet(
      userId,
      {
        changesetId: "cs_mega_75",
        userId,
        idempotencyKey: "idem_mega_75",
        claimOps: ops,
      },
      { agentId: agent.id },
    );
    eng.indexWorker.processPendingOutbox(userId, 200);

    const sentinelClaim = integrated.claims.find((c) =>
      c.statement.includes(SENTINEL),
    )!;
    expect(sentinelClaim).toBeTruthy();

    const beforeSplitTopic = eng.topicClaimRepo.getTopicByKey(
      userId,
      "fact.mega_knowledge_bucket",
    )!;
    expect(beforeSplitTopic.activeClaimCount).toBe(75);
    expect(beforeSplitTopic.needsConsolidation).toBe(true);

    // Run Phase 2 Auto-Split Consolidation
    const splitRes = eng.topicClaimRepo.consolidateOvergrownTopics(userId, 4);
    expect(splitRes.splitTopics).toBe(1);
    expect(splitRes.createdSubBranches).toBeGreaterThanOrEqual(2);
    expect(splitRes.movedClaims).toBe(75);

    const allTopics = eng.topicClaimRepo.listTopics(userId, 20);
    const childBranches = allTopics.filter(
      (t) => t.parentTopicId === beforeSplitTopic.id,
    );
    expect(childBranches.length).toBe(splitRes.createdSubBranches);
    for (const child of childBranches) {
      expect(child.treePath?.startsWith("/fact/mega_knowledge_bucket/")).toBe(
        true,
      );
      expect(child.treeDepth).toBe((beforeSplitTopic.treeDepth ?? 2) + 1);
      expect((child.activeClaimCount ?? 0) > 0).toBe(true);
      expect((child.summaryText || "").length > 0).toBe(true);
    }

    // Retrieval routes directly into the Kubernetes sub-branch
    eng.retrieval.invalidateTopicCache(userId);
    const k8sRecall = eng.retrieval.retrieve(
      userId,
      "kubernetes autoscaling ingress pod deployment",
      { agentId: agent.id, topK: 5 },
    );
    expect(k8sRecall.selectedClaimIds.length).toBeGreaterThanOrEqual(3);
    expect(
      k8sRecall.scoredClaims.every((sc) =>
        sc.claim.statement.toLowerCase().includes("kubernetes"),
      ),
    ).toBe(true);

    // Execute Hard Forget on the sentinel claim inside a split child sub-branch
    const hf = eng.governance.hardForget(userId, sentinelClaim.id, {
      confirmIrreversible: true,
    });
    expect(hf.purged).toBe(true);

    // Verify ZERO sentinel residue across all memory_topics (both child sub-branch AND parent summary_text!)
    const leakedTopics = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM memory_topics WHERE summary_text LIKE ? OR label LIKE ? OR canonical_key LIKE ?",
      )
      .get(
        `%${SENTINEL.toLowerCase()}%`,
        `%${SENTINEL.toLowerCase()}%`,
        `%${SENTINEL.toLowerCase()}%`,
      ) as { cnt: number };
    expect(leakedTopics.cnt).toBe(0);

    db.close();

    // Binary scan of SQLite DB file & WAL (if present)
    const dbBytes = fs.readFileSync(dbPath).toString("utf8");
    expect(dbBytes.toLowerCase()).not.toContain(SENTINEL.toLowerCase());
  });

  it("projects 3D Observatory regions in O(N) 'tree' mode on both server API and client fallback", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const managed = createManagedServer({
      db,
      adminToken: "tree-obs-admin",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const reg = await auth.register(
        "obs.tree@example.com",
        "StrongPass123!@#",
        "ObsUser",
      );
      const userId = reg.user.id;
      repo.autonomousMemory.integration.integrateChangeSet(userId, {
        changesetId: "cs_obs_tree",
        userId,
        idempotencyKey: "idem_obs_tree",
        claimOps: [
          {
            operation: "create",
            topicCanonicalKey: "preference.drink.coffee",
            topicLabel: "Coffee",
            domainKind: "preference",
            statement: "User drinks pour-over coffee every morning.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.95,
            importance: 0.85,
            salienceScore: 0.85,
            evidenceExcerpt: "pour-over coffee",
          },
          {
            operation: "create",
            topicCanonicalKey: "preference.drink.tea",
            topicLabel: "Tea",
            domainKind: "preference",
            statement: "User drinks jasmine oolong tea in the evening.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.95,
            importance: 0.85,
            salienceScore: 0.85,
            evidenceExcerpt: "jasmine oolong tea",
          },
          {
            operation: "create",
            topicCanonicalKey: "skill_context.nerune.sqlite",
            topicLabel: "Nerune SQLite",
            domainKind: "skill_context",
            statement: "Nerune uses node:sqlite with WAL mode.",
            provenanceSource: "user_direct",
            proposedVisibilityScope: "user_global",
            privacyClassification: "standard",
            confidence: 0.95,
            importance: 0.85,
            salienceScore: 0.85,
            evidenceExcerpt: "node:sqlite WAL",
          },
        ],
      });

      const topics = repo.autonomousMemory.topicClaimRepo.listTopics(
        userId,
        20,
      );
      const claims = repo.autonomousMemory.topicClaimRepo.listClaims(userId, {
        lifecycleState: "active",
      });

      // Both `preference.drink.coffee` and `preference.drink.tea` roll up into macro branch `tree:/preference/drink`!
      const serverProj = buildSpatialGraphProjection(topics, claims, "tree");
      expect(serverProj.regions.length).toBe(2);
      const drinkRegion = serverProj.regions.find(
        (r) => r.key === "tree:/preference/drink",
      );
      expect(drinkRegion).toBeTruthy();
      expect(drinkRegion?.claimIds.length).toBe(2);

      const clientRegions = buildClientPartitionRegions(topics, claims, "tree");
      expect(clientRegions.length).toBe(2);
      expect(
        clientRegions.find((r) => r.key === "tree:/preference/drink")?.claimIds
          .length,
      ).toBe(2);

      // Verify HTTP Observatory API accepts `partitionBy: "tree"`
      const loginRes = await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "obs.tree@example.com",
          password: "StrongPass123!@#",
        }),
      });
      const loginJson = (await loginRes.json()) as {
        refreshToken: string;
        csrfToken: string;
      };

      const patchRes = await fetch(`${baseUrl}/api/v1/memory/policies/global`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${loginJson.refreshToken}`,
          "X-CSRF-Token": loginJson.csrfToken,
        },
        body: JSON.stringify({
          graphPreferences: { partitionBy: "tree" },
        }),
      });
      expect(patchRes.status).toBe(200);

      const graphRes = await fetch(
        `${baseUrl}/api/v1/memory/graph?partitionBy=tree`,
        {
          headers: { Authorization: `Bearer ${loginJson.refreshToken}` },
        },
      );
      expect(graphRes.status).toBe(200);
      const graphJson = (await graphRes.json()) as {
        partitionBy: string;
        regions: Array<{ key: string; claimIds: string[] }>;
      };
      expect(graphJson.partitionBy).toBe("tree");
      expect(
        graphJson.regions.some((r) => r.key === "tree:/preference/drink"),
      ).toBe(true);
    } finally {
      await managed.dispose();
      db.close();
    }
  });
});
