import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  createManagedServer,
  type ServerRuntimeHandle,
} from "../electron/server/server.js";
import {
  type ModelProviderAdapter,
  ModelProviderRouter,
} from "../electron/server/provider-adapters.js";
import { resolvePythonRuntimeSpec } from "../electron/server/runtime/python-interpreter.js";

class CapturingProviderAdapter implements ModelProviderAdapter {
  public readonly capturedSystemPrompts: string[] = [];

  constructor(public readonly provider: "openai" | "anthropic" | "gemini") {}

  async testConnection() {
    return {
      success: true,
      availableModels: [
        this.provider === "openai"
          ? "gpt-4o"
          : this.provider === "anthropic"
            ? "claude-3-5-sonnet-20241022"
            : "gemini-2.5-flash",
      ],
    };
  }

  async generateChatResponse(
    _apiKey: string,
    req: { model: string; messages: any[]; systemPrompt?: string },
  ) {
    this.capturedSystemPrompts.push(req.systemPrompt ?? "");
    return {
      content: `Reply from ${this.provider}`,
      model: req.model,
      usage: { promptTokens: 40, completionTokens: 12 },
    };
  }
}

function extractMemoryCapsule(systemPrompt: string): string {
  const match = systemPrompt.match(
    /<memory_capsule\b[^>]*>[\s\S]*?<\/memory_capsule>/,
  );
  return match ? match[0] : "";
}

describe("AMEM-11: WAL Purge Audit, Python Sidecar Recovery & Cross-Provider Parity", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ycw-amem11-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces 12-target zero-plaintext Hard Forget across SQL tables, WAL, binary DB scan, and anti-resurrection tombstone", async () => {
    const dbPath = path.join(tmpDir, "vrm-amem11-hardforget.db");
    const db = new DatabaseSync(dbPath);
    initSchema(db, { dbPath });

    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const managed = createManagedServer({
      db,
      providerRouter: new ModelProviderRouter([
        new CapturingProviderAdapter("openai"),
      ]),
      adminToken: "amem11-admin-token",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const SENTINEL = "SENTINEL_VANISHING_TOKEN_987654";
    const SECOND_CLAIM_TEXT = "User prefers green tea in quiet mornings.";

    try {
      const reg = await auth.register(
        "hardforget.audit@example.com",
        "StrongPass123!@#",
        "AuditUser",
      );
      const userId = reg.user.id;
      const agent = repo.createAgent(userId, { name: "Nora" });
      const conv = repo.createConversation(userId, {
        agentId: agent.id,
        title: "Hard Forget Audit",
      });

      const loginRes = await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "hardforget.audit@example.com",
          password: "StrongPass123!@#",
        }),
      });
      const loginJson = (await loginRes.json()) as {
        refreshToken: string;
        csrfToken: string;
      };

      const msg = repo.addMessage(userId, conv.id, {
        role: "user",
        content: "Turn message reference for audit evidence linkage.",
      });

      // Integrate target claim + a neighbor claim to populate all 12 SQLite tables
      const integrated = repo.autonomousMemory.integration.integrateChangeSet(
        userId,
        {
          changesetId: "cs_amem11_seed",
          userId,
          idempotencyKey: "k_amem11_seed",
          claimOps: [
            {
              operation: "create",
              topicCanonicalKey: "audit.sentinel",
              topicLabel: "Audit Sentinel",
              domainKind: "fact",
              subjectSlot: "audit:sentinel",
              statement: `Secret note ${SENTINEL} initial`,
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.95,
              importance: 0.85,
              salienceScore: 0.85,
              evidenceExcerpt: `excerpt ${SENTINEL}`,
            },
            {
              operation: "create",
              topicCanonicalKey: "preference.drinks",
              topicLabel: "Drinks",
              domainKind: "preference",
              subjectSlot: "drink:morning",
              statement: SECOND_CLAIM_TEXT,
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.9,
              importance: 0.7,
              salienceScore: 0.7,
              evidenceExcerpt: SECOND_CLAIM_TEXT,
            },
          ],
        },
        { agentId: agent.id, conversationId: conv.id, messageId: msg.id },
      );
      const targetClaim = integrated.claims.find((c) =>
        c.statement.includes(SENTINEL),
      )!;
      const otherClaim = integrated.claims.find(
        (c) => c.statement === SECOND_CLAIM_TEXT,
      )!;

      // Reinforce claim once to create a memory_claim_versions row with SENTINEL
      repo.autonomousMemory.integration.integrateChangeSet(
        userId,
        {
          changesetId: "cs_amem11_rev",
          userId,
          idempotencyKey: "k_amem11_rev",
          claimOps: [
            {
              operation: "reinforce",
              targetClaimId: targetClaim.id,
              topicCanonicalKey: "audit.sentinel",
              statement: `Secret note ${SENTINEL} initial`,
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.97,
              importance: 0.9,
              salienceScore: 0.9,
              evidenceExcerpt: `updated excerpt ${SENTINEL}`,
            },
          ],
        },
        { agentId: agent.id, conversationId: conv.id, messageId: msg.id },
      );

      // Synapse, Working Memory, Learning Event, Completed Job, Outbox, Audit Log referencing SENTINEL
      repo.autonomousMemory.synRepo.upsertSynapse({
        userId,
        sourceClaimId: targetClaim.id,
        targetClaimId: otherClaim.id,
        relType: "co_occurs",
        weight: 0.6,
      });
      repo.autonomousMemory.workingMemory.upsertProposals(
        userId,
        conv.id,
        agent.id,
        [
          {
            scopeKind: "session",
            content: `Active context tracking ${SENTINEL}`,
            salienceScore: 0.85,
            ttlSeconds: 3600,
          },
        ],
      );
      repo.autonomousMemory.jobRepo.recordEvent({
        userId,
        eventType: "learned",
        claimId: targetClaim.id,
        actorKind: "router",
        provenanceSource: "user_direct",
        summary: `Learned ${SENTINEL}`,
      });
      const { job } = repo.autonomousMemory.jobRepo.enqueueJob({
        userId,
        conversationId: conv.id,
        messageId: msg.id,
        agentId: agent.id,
        provenanceSource: "user_direct",
        payloadJson: JSON.stringify({ userUtterance: `Utterance ${SENTINEL}` }),
        idempotencyKey: `job:${msg.id}`,
      });
      repo.autonomousMemory.jobRepo.markJobCompleted(job.id);
      repo.autonomousMemory.indexWorker.processPendingOutbox(userId, 20);
      db.prepare(
        `INSERT INTO audit_logs (id, user_id, event_type, status, ip_subnet, user_agent_summary, metadata, created_at)
         VALUES (?, ?, 'memory_audit', 'ok', '127.0.0.x', 'vitest', ?, ?)`,
      ).run(
        "audit_sentinel_1",
        userId,
        JSON.stringify({ claimId: targetClaim.id, snippet: SENTINEL }),
        new Date().toISOString(),
      );

      // Verify GET /api/v1/memory/overview reads memory_claim_index_outbox properly
      const outboxNow = new Date().toISOString();
      db.prepare(
        `INSERT INTO memory_claim_index_outbox (id, user_id, claim_id, action, status, attempts, created_at, updated_at)
         VALUES ('outbox_check_1', ?, ?, 'upsert_index', 'pending', 0, ?, ?)`,
      ).run(userId, targetClaim.id, outboxNow, outboxNow);
      const ovRes = await fetch(`${baseUrl}/api/v1/memory/overview`, {
        headers: { Authorization: `Bearer ${loginJson.refreshToken}` },
      });
      expect(ovRes.status).toBe(200);
      const ovData = (await ovRes.json()) as {
        counts?: { pendingOutboxCount?: number };
      };
      expect((ovData.counts?.pendingOutboxCount ?? 0) >= 1).toBe(true);

      // Export verified bundle BEFORE hard forget
      const exportRes = await fetch(`${baseUrl}/api/v1/memory/export`, {
        headers: { Authorization: `Bearer ${loginJson.refreshToken}` },
      });
      expect(exportRes.status).toBe(200);
      const exportBundle = (await exportRes.json()) as {
        payload: { claims: Array<{ id: string }> };
      };
      expect(
        exportBundle.payload.claims.some((c) => c.id === targetClaim.id),
      ).toBe(true);

      // Execute HTTP Hard Forget
      const hfRes = await fetch(
        `${baseUrl}/api/v1/memory/claims/${targetClaim.id}/forget`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${loginJson.refreshToken}`,
            "X-CSRF-Token": loginJson.csrfToken,
          },
          body: JSON.stringify({ mode: "hard", confirmIrreversible: true }),
        },
      );
      expect(hfRes.status).toBe(200);
      const hfData = (await hfRes.json()) as {
        mode: string;
        tombstoned: boolean;
        tombstoneId: string;
      };
      expect(hfData.mode).toBe("hard");
      expect(hfData.tombstoned).toBe(true);
      expect(hfData.tombstoneId).toBeTruthy();

      // Anti-resurrection check via backup restore
      const restoreRes = await fetch(`${baseUrl}/api/v1/memory/restore`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${loginJson.refreshToken}`,
          "X-CSRF-Token": loginJson.csrfToken,
        },
        body: JSON.stringify(exportBundle),
      });
      expect(restoreRes.status).toBe(200);
      const restoreData = (await restoreRes.json()) as {
        restoredClaims: number;
        tombstonedSkipped: number;
      };
      expect(restoreData.restoredClaims).toBe(0);
      expect(restoreData.tombstonedSkipped).toBe(1);

      // SQL 12-target verification
      const countWhereLike = (table: string, col: string) =>
        (
          db
            .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${col} LIKE ?`)
            .get(`%${SENTINEL}%`) as { cnt: number }
        ).cnt;

      expect(countWhereLike("memory_claims", "statement")).toBe(0);
      expect(countWhereLike("memory_evidence", "excerpt")).toBe(0);
      expect(
        countWhereLike("memory_claim_versions", "statement_snapshot"),
      ).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_claim_synapses WHERE source_claim_id = ? OR target_claim_id = ?`,
            )
            .get(targetClaim.id, targetClaim.id) as { cnt: number }
        ).cnt,
      ).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_claims_fts WHERE memory_claims_fts MATCH ?`,
            )
            .get(`"${SENTINEL}"`) as { cnt: number }
        ).cnt,
      ).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_claim_embeddings WHERE claim_id = ?`,
            )
            .get(targetClaim.id) as { cnt: number }
        ).cnt,
      ).toBe(0);
      expect(countWhereLike("working_memory_entries", "content")).toBe(0);
      expect(countWhereLike("memory_learning_events", "summary")).toBe(0);
      expect(countWhereLike("memory_learning_jobs", "payload_json")).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_claim_index_outbox WHERE claim_id = ?`,
            )
            .get(targetClaim.id) as { cnt: number }
        ).cnt,
      ).toBe(0);
      expect(countWhereLike("audit_logs", "metadata")).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_topics WHERE user_id = ? AND canonical_key = 'audit.sentinel'`,
            )
            .get(userId) as { cnt: number }
        ).cnt,
      ).toBe(0);
      expect(
        (
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM memory_tombstones WHERE id = ?`,
            )
            .get(hfData.tombstoneId) as { cnt: number }
        ).cnt,
      ).toBe(1);
    } finally {
      await managed.dispose();
      try {
        db.close();
      } catch {}
    }

    // Raw file + WAL zero-plaintext forensic byte scan after DB closes
    const dbBytes = fs.readFileSync(dbPath);
    expect(dbBytes.indexOf(SENTINEL)).toBe(-1);
    const walPath = `${dbPath}-wal`;
    if (fs.existsSync(walPath)) {
      const walBytes = fs.readFileSync(walPath);
      expect(walBytes.indexOf(SENTINEL)).toBe(-1);
    }
  }, 20000);

  it("recovers Python Sidecar memory routing and scheduler learning after unexpected SIGKILL", async () => {
    const spec = await resolvePythonRuntimeSpec();
    if (!spec) {
      throw new Error(
        "Python >=3.11 runtime is required for AMEM-11 recovery test",
      );
    }

    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const managed: ServerRuntimeHandle = createManagedServer({
      db,
      usePythonSidecar: true,
      adminToken: "amem11-sidecar-test",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );

    try {
      const reg = await auth.register(
        "sidecar.recover@example.com",
        "StrongPass123!@#",
        "Huy",
      );
      const agent = repo.createAgent(reg.user.id, { name: "Kira" });
      const conv = repo.createConversation(reg.user.id, {
        agentId: agent.id,
        title: "Crash Recovery",
      });

      const routeBefore = await managed.runtimeLifecycle.gateway
        .routeMemoryTurn!({
        userId: reg.user.id,
        agentId: agent.id,
        conversationId: conv.id,
        messageId: "msg_before_kill",
        provenanceSource: "user_direct",
        sensitiveMemoryPolicy: "redact",
        userUtterance: "My name is Huy and I live in Da Nang.",
        assistantReply: null,
        activeTopicsSummary: [],
      });
      expect(routeBefore.decision).toBe("changeset");

      // Simulate unexpected Python worker crash mid-session
      const child = (managed.runtimeLifecycle.gateway as any).child;
      expect(child).toBeDefined();
      child.kill("SIGKILL");
      await new Promise((r) => setTimeout(r, 150));

      // Enqueue turn after crash & drain scheduler; Python sidecar respawns automatically
      const msg = repo.addMessage(reg.user.id, conv.id, {
        role: "user",
        content: "Remember that my favorite drink is matcha latte.",
      });
      repo.autonomousMemory.scheduler.setRuntimeGateway(
        managed.runtimeLifecycle.gateway,
      );
      repo.autonomousMemory.scheduler.enqueueTurn({
        userId: reg.user.id,
        agentId: agent.id,
        conversationId: conv.id,
        messageId: msg.id,
        provenanceSource: "user_direct",
        userUtterance: msg.content,
      });

      await repo.autonomousMemory.scheduler.drainOnce();
      const claims = repo.autonomousMemory.topicClaimRepo.listClaims(
        reg.user.id,
        {
          lifecycleState: "active",
        },
      );
      expect(
        claims.some((c) => c.statement.toLowerCase().includes("matcha latte")),
      ).toBe(true);
    } finally {
      await managed.dispose();
      db.close();
    }
  }, 30000);

  it("delivers byte-identical <memory_capsule> recall parity across openai, anthropic, and gemini providers", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const openaiAdapter = new CapturingProviderAdapter("openai");
    const anthropicAdapter = new CapturingProviderAdapter("anthropic");
    const geminiAdapter = new CapturingProviderAdapter("gemini");

    const managed = createManagedServer({
      db,
      providerRouter: new ModelProviderRouter([
        openaiAdapter,
        anthropicAdapter,
        geminiAdapter,
      ]),
      adminToken: "amem11-parity-test",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const reg = await auth.register(
        "parity.check@example.com",
        "StrongPass123!@#",
        "Linh",
      );
      const userId = reg.user.id;
      const agent = repo.createAgent(userId, { name: "Sora" });
      auth.saveSecret(userId, "openai", "sk-openai-mock-secret-value");
      auth.saveSecret(userId, "anthropic", "sk-ant-mock-secret-value");
      auth.saveSecret(userId, "gemini", "AIzaMockGeminiSecretValue");

      repo.autonomousMemory.integration.integrateChangeSet(
        userId,
        {
          changesetId: "cs_parity_1",
          userId,
          idempotencyKey: "k_parity_1",
          claimOps: [
            {
              operation: "create",
              topicCanonicalKey: "preference.drinks",
              topicLabel: "Drinks",
              domainKind: "preference",
              subjectSlot: "drink:favorite",
              statement: "User loves cold brew coffee without sugar",
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.96,
              importance: 0.88,
              salienceScore: 0.88,
              evidenceExcerpt: "cold brew coffee without sugar",
            },
          ],
        },
        { agentId: agent.id },
      );

      const loginRes = await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "parity.check@example.com",
          password: "StrongPass123!@#",
        }),
      });
      const loginJson = (await loginRes.json()) as { refreshToken: string };

      const sendTurn = async (provider: string, model: string) => {
        const res = await fetch(`${baseUrl}/api/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${loginJson.refreshToken}`,
          },
          body: JSON.stringify({
            agentId: agent.id,
            provider,
            model,
            message: "What coffee should we order today?",
          }),
        });
        expect(res.status).toBe(200);
      };

      await sendTurn("openai", "gpt-4o");
      await sendTurn("anthropic", "claude-3-5-sonnet-20241022");
      await sendTurn("gemini", "gemini-2.5-flash");

      const openaiCapsule = extractMemoryCapsule(
        openaiAdapter.capturedSystemPrompts[0]!,
      );
      const anthropicCapsule = extractMemoryCapsule(
        anthropicAdapter.capturedSystemPrompts[0]!,
      );
      const geminiCapsule = extractMemoryCapsule(
        geminiAdapter.capturedSystemPrompts[0]!,
      );

      expect(openaiCapsule).toContain("cold brew coffee without sugar");
      expect(anthropicCapsule).toBe(openaiCapsule);
      expect(geminiCapsule).toBe(openaiCapsule);
    } finally {
      await managed.dispose();
      db.close();
    }
  });

  it("forwards raised 180s default and up to 600s chat response timeout end-to-end", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const seenTimeouts: Array<number | undefined> = [];

    const managed = createManagedServer({
      db,
      runtimeGateway: {
        name: "mock-timeout-spy",
        getHealth: async () => ({
          status: "healthy",
          uptimeSeconds: 1,
          activeRequests: 0,
          queuedRequests: 0,
          maxConcurrentRequests: 16,
        }),
        testProviderConnection: async () => ({
          success: true,
          availableModels: ["gpt-4o"],
        }),
        executeChatTurn: async (input) => {
          seenTimeouts.push(input.timeoutMs);
          return {
            content: "ok",
            model: input.model,
            finishReason: "stop",
            toolExecutions: [],
            pendingConfirmations: [],
            latencyMs: 1,
          };
        },
        dispose: async () => {},
      },
      adminToken: "amem11-timeout-test",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      expect(managed.server.requestTimeout).toBeGreaterThanOrEqual(600000);
      const reg = await auth.register(
        "timeout.check@example.com",
        "StrongPass123!@#",
        "TimeoutTester",
      );
      const agent = repo.createAgent(reg.user.id, { name: "Nora" });
      auth.saveSecret(reg.user.id, "openai", "sk-openai-mock-secret-value");

      const loginRes = await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "timeout.check@example.com",
          password: "StrongPass123!@#",
        }),
      });
      const { refreshToken } = (await loginRes.json()) as {
        refreshToken: string;
      };

      const callChat = async (timeoutMs?: number) => {
        const res = await fetch(`${baseUrl}/api/v1/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${refreshToken}`,
          },
          body: JSON.stringify({
            agentId: agent.id,
            provider: "openai",
            model: "gpt-4o",
            message: "Slow reasoning check",
            ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          }),
        });
        expect(res.status).toBe(200);
      };

      await callChat();
      await callChat(450000);
      await callChat(999999);

      expect(seenTimeouts).toEqual([180000, 450000, 600000]);
    } finally {
      await managed.dispose();
      db.close();
    }
  });

  it("persists 3D spatial graphPreferences and partitions /api/v1/memory/graph by content, type, and topic", async () => {
    const db = new DatabaseSync(":memory:");
    initSchema(db);
    const auth = new AuthService(db);
    const repo = new CompanionRepository(db);
    const managed = createManagedServer({
      db,
      adminToken: "amem11-partition-test",
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const reg = await auth.register(
        "partition.test@example.com",
        "StrongPass123!@#",
        "PartUser",
      );
      const agent = repo.createAgent(reg.user.id, { name: "Kira" });
      repo.autonomousMemory.integration.integrateChangeSet(
        reg.user.id,
        {
          changesetId: "cs_part_1",
          userId: reg.user.id,
          idempotencyKey: "k_part_1",
          claimOps: [
            {
              operation: "create",
              topicCanonicalKey: "preference.drink",
              topicLabel: "Drinks",
              domainKind: "preference",
              subjectSlot: "drink:a",
              statement: "User prefers black cold brew coffee in mornings",
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.95,
              importance: 0.85,
              salienceScore: 0.85,
              evidenceExcerpt: "black cold brew coffee",
            },
            {
              operation: "create",
              topicCanonicalKey: "skill.rust",
              topicLabel: "Rust Programming",
              domainKind: "skill_context",
              subjectSlot: "skill:rust",
              statement: "User builds async Rust services for telemetry",
              provenanceSource: "user_direct",
              proposedVisibilityScope: "user_global",
              privacyClassification: "standard",
              confidence: 0.9,
              importance: 0.8,
              salienceScore: 0.8,
              evidenceExcerpt: "async Rust services",
            },
          ],
        },
        { agentId: agent.id },
      );

      const loginRes = await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "partition.test@example.com",
          password: "StrongPass123!@#",
        }),
      });
      const { refreshToken, csrfToken } = (await loginRes.json()) as {
        refreshToken: string;
        csrfToken: string;
      };

      // Reject invalid partition mode cleanly
      const badGraph = await fetch(
        `${baseUrl}/api/v1/memory/graph?partitionBy=invalid_mode`,
        { headers: { Authorization: `Bearer ${refreshToken}` } },
      );
      expect(badGraph.status).toBe(400);

      // Persist graphPreferences via global policy PATCH
      const patchRes = await fetch(`${baseUrl}/api/v1/memory/policies/global`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${refreshToken}`,
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          graphPreferences: {
            partitionBy: "content",
            labelDensity: "all",
            showSynapses: true,
            showRegionHalos: false,
          },
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as {
        graphPreferences?: { partitionBy: string; showRegionHalos: boolean };
      };
      expect(patched.graphPreferences?.partitionBy).toBe("content");
      expect(patched.graphPreferences?.showRegionHalos).toBe(false);

      // Default GET /memory/graph honors persisted 'content' partition & returns shortLabels
      const graphRes = await fetch(`${baseUrl}/api/v1/memory/graph`, {
        headers: { Authorization: `Bearer ${refreshToken}` },
      });
      expect(graphRes.status).toBe(200);
      const graphData = (await graphRes.json()) as {
        partitionBy: string;
        regions: Array<{ label: string; claimIds: string[] }>;
        shortLabels: Record<string, string>;
        documents?: unknown[];
        claimEvidenceCounts?: Record<string, number>;
        totalActiveClaims?: number;
      };
      expect(graphData.partitionBy).toBe("content");
      expect(graphData.regions.length).toBeGreaterThanOrEqual(2);
      expect(graphData.totalActiveClaims).toBe(2);
      expect(Object.keys(graphData.claimEvidenceCounts || {}).length).toBe(2);
      expect(Array.isArray(graphData.documents)).toBe(true);
      for (const lbl of Object.values(graphData.shortLabels)) {
        expect(lbl.length).toBeLessThanOrEqual(24);
      }
    } finally {
      await managed.dispose();
      db.close();
    }
  });
});
