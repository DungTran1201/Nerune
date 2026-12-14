import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { PromptCacheAnalyticsService } from "../electron/server/services/context/prompt-cache-analytics.js";

describe("ACCE P05: Provider Prompt Caching & Cache Analytics", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let userId: string;
  let agentId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p05-"));
    db = new DatabaseSync(path.join(tmpDir, "p05.db"));
    initSchema(db);
    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);

    userId = "user_p05_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p05@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Companion",
      personality: "Helpful",
      conversationalStyle: "Direct",
      systemInstructions: "Follow workspace rules.",
      preferredProvider: "anthropic",
      preferredModel: "claude-3-5-sonnet-20241022",
    });
    agentId = agent.id;
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("orders Stable Context before Capability and Dynamic Context with deterministic stablePrefixHash", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const p1 = composer.prepareContext(userId, agent, "Hello");
    const p2 = composer.prepareContext(
      userId,
      agent,
      "Different dynamic query",
    );

    expect(p1.stabilityZones.stableContext.length).toBeGreaterThan(0);
    expect(p1.systemPrompt.startsWith(p1.stabilityZones.stableContext)).toBe(
      true,
    );
    expect(p1.stabilityZones.stablePrefixHash).toBe(
      p2.stabilityZones.stablePrefixHash,
    );
  });

  it("tracks Cache Analytics strictly from provider-reported fields without fabricating hits", () => {
    const analytics = new PromptCacheAnalyticsService();

    // Provider does not report cache fields -> cacheHitRate remains null
    analytics.record({
      promptTokens: 500,
      completionTokens: 50,
      totalTokens: 550,
    });
    expect(analytics.getSummary().cacheHitRate).toBeNull();
    expect(analytics.getSummary().requestsWithCacheData).toBe(0);

    // OpenAI / Anthropic report actual cache hits
    analytics.record({
      promptTokens: 1000,
      completionTokens: 100,
      totalTokens: 1100,
      cachedPromptTokens: 750,
    });
    const summary = analytics.getSummary();
    expect(summary.requestsWithCacheData).toBe(1);
    expect(summary.totalCachedPromptTokens).toBe(750);
    expect(summary.cacheHitRate).toBe(0.5); // 750 / 1500
  });
});
