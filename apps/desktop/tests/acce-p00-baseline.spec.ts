import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function estimateContextTokens(text: string): number {
  if (!text) return 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
  }
  const ascii = text.length - nonAscii;
  return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 1.8));
}
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { ConversationService } from "../electron/server/services/conversation.service.js";

export interface BaselineScenarioResult {
  scenario: "simple" | "memory" | "skills" | "tools" | "multi_step";
  promptChars: number;
  systemPromptTokensEst: number;
  toolsSchemaTokensEst: number;
  historyTokensEst: number;
  totalInputTokensEst: number;
  skillCount: number;
  toolCount: number;
  historyTurns: number;
}

describe("ACCE P00: Token Baseline Measurement & Evaluation Dataset", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let convService: ConversationService;
  let userId: string;
  let agentId: string;
  let convId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p00-"));
    db = new DatabaseSync(path.join(tmpDir, "baseline.db"));
    initSchema(db);

    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);
    convService = new ConversationService(repo);

    userId = "user_p00_baseline";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p00@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Personal AI Companion",
      personality: "Warm, concise, technically sharp",
      conversationalStyle: "Natural, helpful, direct",
      systemInstructions:
        "Always answer in the user's language and respect workspace constraints.",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
    });
    agentId = agent.id;

    // Seed 3 skills
    for (let i = 1; i <= 3; i++) {
      const sk = repo.createSkill(userId, {
        name: `Skill_${i}`,
        category: i === 1 ? "Coding" : i === 2 ? "Research" : "Memory",
        description: `Capability description for skill ${i}`,
        content: `Detailed operational guidelines for Skill ${i}: `.repeat(8),
        enabled: true,
      });
      repo.bindSkillToAgent(userId, agentId, { skillId: sk.id, enabled: true });
    }

    // Seed 3 rules
    for (let i = 1; i <= 3; i++) {
      repo.createRule(userId, {
        name: `Rule_${i}`,
        content: `Never leak secrets or bypass confirmation for action ${i}.`,
        scope: "global",
        priority: i,
        enabled: true,
      });
    }

    // Seed 4 tools bound to agent
    for (const name of [
      "avatar_set_expression",
      "memory_recall",
      "avatar_play_animation",
      "workspace_open_tab",
    ]) {
      const def = toolExecutor.getDefinition(name);
      const tool = repo.createTool(userId, {
        name,
        description: def?.description || `Tool ${name}`,
        category: def?.category || "General",
        permissionLevel: def?.permissionLevel || "read-only",
        requiresConfirmation: def?.requiresConfirmation || false,
        parameters: def?.parameters || {},
        enabled: true,
        status: "ready",
      });
      repo.bindToolToAgent(userId, agentId, { toolId: tool.id, enabled: true });
    }

    const conv = repo.createConversation(userId, {
      agentId,
      title: "P00 Baseline Evaluation",
    });
    convId = conv.id;

    // Seed 10 history turns
    for (let i = 1; i <= 5; i++) {
      convService.recordUserMessage(
        userId,
        convId,
        agentId,
        `User turn ${i}: Let's discuss architecture step ${i} for our desktop companion.`,
      );
      convService.recordAssistantMessage(
        userId,
        convId,
        agentId,
        `Assistant turn ${i}: Noted. We will keep the TypeScript Control Plane and Python Sidecar separated.`,
      );
    }
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("measures baseline token costs across simple, memory, skills, tools, and multi_step scenarios", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const scenarios: Array<{
      name: BaselineScenarioResult["scenario"];
      prompt: string;
      historyLimit: number;
    }> = [
      { name: "simple", prompt: "Chào bạn, hôm nay thế nào?", historyLimit: 0 },
      {
        name: "memory",
        prompt: "Bạn nhớ gì về sở thích của mình?",
        historyLimit: 2,
      },
      {
        name: "skills",
        prompt: "Hãy áp dụng skill coding để review cấu trúc.",
        historyLimit: 2,
      },
      {
        name: "tools",
        prompt: "Kiểm tra trạng thái avatar và công cụ hiện có.",
        historyLimit: 2,
      },
      {
        name: "multi_step",
        prompt: "Tổng hợp lại các bước kiến trúc và đề xuất bước tiếp theo.",
        historyLimit: 10,
      },
    ];

    const results: BaselineScenarioResult[] = [];
    for (const sc of scenarios) {
      const prepared = composer.prepareContext(userId, agent, sc.prompt, {
        conversationId: convId,
      });
      const history =
        sc.historyLimit > 0
          ? convService.getHistoryWindow(userId, convId, sc.historyLimit)
          : [];
      const systemPromptTokensEst = estimateContextTokens(
        prepared.systemPrompt,
      );
      const toolsSchemaTokensEst = estimateContextTokens(
        JSON.stringify(prepared.tools),
      );
      const historyTokensEst = history.reduce(
        (sum, h) => sum + estimateContextTokens(h.content) + 4,
        0,
      );
      const userPromptTokensEst = estimateContextTokens(sc.prompt);

      results.push({
        scenario: sc.name,
        promptChars: prepared.systemPrompt.length,
        systemPromptTokensEst,
        toolsSchemaTokensEst,
        historyTokensEst,
        totalInputTokensEst:
          systemPromptTokensEst +
          toolsSchemaTokensEst +
          historyTokensEst +
          userPromptTokensEst,
        skillCount: prepared.skills.length,
        toolCount: prepared.tools.length,
        historyTurns: history.length,
      });
    }

    // Print structured baseline table for P00 audit record
    console.table(results);

    // Verify all 5 scenarios were measured and exhibit the expected P00 overhead:
    // even "simple" pays the full systemPrompt + all skills + all tools schema!
    expect(results).toHaveLength(5);
    const simple = results.find((r) => r.scenario === "simple")!;
    expect(simple.skillCount).toBe(3);
    expect(simple.toolCount).toBeGreaterThanOrEqual(1);
    expect(simple.systemPromptTokensEst).toBeGreaterThan(350);
    expect(simple.toolsSchemaTokensEst).toBeGreaterThan(100);
  });
});
