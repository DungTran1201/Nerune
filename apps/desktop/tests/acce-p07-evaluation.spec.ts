import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IntentCategory } from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { ContextBudgetManagerService } from "../electron/server/services/context/context-budget-manager.service.js";

interface EvalCase {
  group:
    | "casual"
    | "knowledge"
    | "skill_assisted"
    | "tool_assisted"
    | "memory_related"
    | "multi_intent"
    | "long_context"
    | "ambiguous"
    | "failure_recovery";
  prompt: string;
  expectedIntent: IntentCategory;
  historyTurns: number;
}

describe("ACCE P07: End-to-End Evaluation Pipeline, Benchmark & Ablation", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let budgetMgr: ContextBudgetManagerService;
  let userId: string;
  let agentId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p07-"));
    db = new DatabaseSync(path.join(tmpDir, "p07.db"));
    initSchema(db);
    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);
    budgetMgr = new ContextBudgetManagerService();

    userId = "user_p07_eval";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p07@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Personal Companion",
      personality: "Warm, concise",
      conversationalStyle: "Direct",
      systemInstructions: "Follow workspace rules.",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
    });
    agentId = agent.id;

    for (const [name, cat, desc, content] of [
      [
        "CodingReview",
        "Coding",
        "Review TypeScript code",
        "## Core Instructions\nCheck types and edge cases.\n## Examples\nLong example block ".repeat(
          10,
        ),
      ],
      [
        "ResearchNotes",
        "Research",
        "Summarize papers",
        "## Core Instructions\nExtract key findings.\n## References\nLong ref list ".repeat(
          10,
        ),
      ],
      [
        "Storyteller",
        "Creative",
        "Narrative writing",
        "## Core Instructions\nWrite vivid stories.",
      ],
    ] as const) {
      const sk = repo.createSkill(userId, {
        name,
        category: cat,
        description: desc,
        content,
        enabled: true,
      });
      repo.bindSkillToAgent(userId, agentId, { skillId: sk.id, enabled: true });
    }

    const memDef = toolExecutor.getDefinition("memory_recall");
    const t1 = repo.createTool(userId, {
      name: "memory_recall",
      description: memDef?.description || "Recall memory",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      parameters: memDef?.parameters || {},
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, { toolId: t1.id, enabled: true });
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("evaluates all 9 scenario groups against P00 baseline and measures Ablation impact", async () => {
    const agent = repo.getAgentById(userId, agentId)!;

    const evalDataset: EvalCase[] = [
      {
        group: "casual",
        prompt: "Chào bạn, hôm nay thế nào?",
        expectedIntent: "casual_conversation",
        historyTurns: 0,
      },
      {
        group: "knowledge",
        prompt: "Giải thích SQLite WAL mode là gì?",
        expectedIntent: "knowledge_query",
        historyTurns: 2,
      },
      {
        group: "skill_assisted",
        prompt: "Áp dụng skill CodingReview để kiểm tra code",
        expectedIntent: "skill_assisted_task",
        historyTurns: 2,
      },
      {
        group: "tool_assisted",
        prompt: "Hãy chạy memory_recall để tìm thông tin",
        expectedIntent: "action_request",
        historyTurns: 2,
      },
      {
        group: "memory_related",
        prompt: "Bạn nhớ sở thích của mình là gì không?",
        expectedIntent: "memory_related",
        historyTurns: 2,
      },
      {
        group: "multi_intent",
        prompt:
          "Nhớ sở thích của mình là trà xanh rồi áp dụng skill CodingReview",
        expectedIntent: "multi_intent_task",
        historyTurns: 4,
      },
      {
        group: "long_context",
        prompt: "Tổng hợp lại toàn bộ nội dung vừa trao đổi",
        expectedIntent: "knowledge_query",
        historyTurns: 24,
      },
      {
        group: "ambiguous",
        prompt: "Mình đang nghĩ về việc này",
        expectedIntent: "knowledge_query",
        historyTurns: 0,
      },
      {
        group: "failure_recovery",
        prompt: "",
        expectedIntent: "knowledge_query",
        historyTurns: 0,
      },
    ];

    const benchmarkRows: Array<{
      group: string;
      intentMatch: boolean;
      baselineTokens: number;
      acceTokens: number;
      reductionPct: number;
      skillsLoaded: number;
      toolsLoaded: number;
    }> = [];

    let intentHits = 0;

    for (const tc of evalDataset) {
      const history = Array.from({ length: tc.historyTurns }, (_, i) => ({
        role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `History turn ${i}: discussion about Nerune architecture.`,
      }));

      // P00 Baseline (no TaskPlan, all skills, all tools, domain instructions, tool text summary)
      const baseline = composer.prepareContext(userId, agent, tc.prompt, {
        history,
      });
      const baselineTokens =
        baseline.costBreakdown.totalEstimatedTokens + estimateTokens(tc.prompt);

      // Full ACCE (P02 Router -> P03 Dynamic Loading -> P06 Budget Manager)
      const taskPlan = await composer.routeIntent(userId, agent, tc.prompt);
      const acce = composer.prepareContext(userId, agent, tc.prompt, {
        taskPlan,
        history,
      });
      const budgeted = budgetMgr.enforceBudget({
        provider: "local",
        model: "qwen3-4b-instruct-2507",
        modelContextWindow: 4096,
        outputBudget: 1024,
        prepared: acce,
        userMessage: tc.prompt,
        history,
        memories: acce.memories,
        attachments: [],
      });

      const acceTokens = budgeted.report.totalAfterTokens;
      const reductionPct = Number(
        (
          ((baselineTokens - acceTokens) / Math.max(1, baselineTokens)) *
          100
        ).toFixed(1),
      );
      const intentMatch = taskPlan.primaryIntent === tc.expectedIntent;
      if (intentMatch) intentHits++;

      benchmarkRows.push({
        group: tc.group,
        intentMatch,
        baselineTokens,
        acceTokens,
        reductionPct,
        skillsLoaded: acce.capabilityTelemetry.skillsLoaded,
        toolsLoaded: acce.capabilityTelemetry.toolSchemasLoaded,
      });
    }

    console.table(benchmarkRows);

    // 1. Intent accuracy >= 88% across all 9 groups (including ambiguous & empty recovery)
    expect(intentHits / evalDataset.length).toBeGreaterThanOrEqual(0.88);

    // 2. Regression Gate: Casual conversation must achieve >60% token reduction vs P00 baseline
    const casualRow = benchmarkRows.find((r) => r.group === "casual")!;
    expect(casualRow.skillsLoaded).toBe(0);
    expect(casualRow.toolsLoaded).toBe(0);
    expect(casualRow.reductionPct).toBeGreaterThan(60);

    // 3. Ablation Check: Without Intent Router (safe_fallback), casual prompt pays full baseline
    const noRouter = composer.prepareContext(userId, agent, "Chào bạn!");
    const withRouterPlan = await composer.routeIntent(
      userId,
      agent,
      "Chào bạn!",
    );
    const withRouter = composer.prepareContext(userId, agent, "Chào bạn!", {
      taskPlan: withRouterPlan,
    });
    expect(withRouter.costBreakdown.totalEstimatedTokens).toBeLessThan(
      noRouter.costBreakdown.totalEstimatedTokens,
    );
  });
});
