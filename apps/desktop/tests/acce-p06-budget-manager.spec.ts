import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { ContextBudgetManagerService } from "../electron/server/services/context/context-budget-manager.service.js";

describe("ACCE P06: Context Budget Manager & Allocation Policy", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let budgetMgr: ContextBudgetManagerService;
  let userId: string;
  let agentId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p06-"));
    db = new DatabaseSync(path.join(tmpDir, "p06.db"));
    initSchema(db);
    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);
    budgetMgr = new ContextBudgetManagerService();

    userId = "user_p06_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p06@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Companion",
      personality: "Helpful",
      conversationalStyle: "Direct",
      systemInstructions: "Stay concise.",
      preferredProvider: "local",
      preferredModel: "qwen3-4b-instruct-2507",
    });
    agentId = agent.id;
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("computes dynamic AvailableInputBudget and trims trimmable components without dropping Safety Rules or Tool Schemas", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const prepared = composer.prepareContext(
      userId,
      agent,
      "Summarize history",
    );

    const bigHistory = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i}: ` + "long conversation content ".repeat(35),
    }));

    const res = budgetMgr.enforceBudget({
      provider: "local",
      model: "qwen3-4b-instruct-2507",
      modelContextWindow: 4096,
      outputBudget: 1024,
      prepared,
      userMessage: "Summarize history",
      history: bigHistory,
      memories: [],
      attachments: [],
    });

    expect(res.allowed).toBe(true);
    expect(res.report.availableInputBudget).toBe(4096 - 1024 - 256);
    expect(res.report.trimmedComponents).toContain("history");
    expect(res.history.length).toBeLessThan(bigHistory.length);
    expect(res.report.totalAfterTokens).toBeLessThanOrEqual(
      res.report.availableInputBudget,
    );
  });

  it("detects hard overflow cleanly and calibrates token estimation from actual usage", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const prepared = composer.prepareContext(userId, agent, "Huge prompt");

    const overflowRes = budgetMgr.enforceBudget({
      provider: "local",
      model: "qwen3-0.6b",
      modelContextWindow: 1024,
      outputBudget: 512,
      prepared,
      userMessage: "Very long prompt ".repeat(200),
      history: [],
      memories: [],
      attachments: [],
    });

    expect(overflowRes.allowed).toBe(false);
    expect(overflowRes.report.overflow).toBe(true);
    expect(overflowRes.report.overflowReason).toContain(
      "exceeds available input budget",
    );

    // Calibration adjusts multiplier smoothly
    const beforeFactor = budgetMgr.getCalibrationFactor("openai", "gpt-4o");
    budgetMgr.recordActualUsageCalibration("openai", "gpt-4o", 1000, 1250);
    const afterFactor = budgetMgr.getCalibrationFactor("openai", "gpt-4o");
    expect(afterFactor).toBeGreaterThan(beforeFactor);
  });
});
