import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SkillMetadata, ToolCatalogEntry } from "@vrm/platform-contracts";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { IntentRouterService } from "../electron/server/services/context/intent-router.service.js";

describe("ACCE P02: Intent & Task Router (Deterministic-first, LLM-fallback, Safe Fallback)", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let router: IntentRouterService;
  let userId: string;
  let agentId: string;

  const sampleSkills: SkillMetadata[] = [
    {
      id: "sk_code",
      name: "CodingReview",
      category: "Coding",
      description: "Review TypeScript and Python code architecture",
      scope: "agent",
      priority: 1,
      contentTokensEst: 180,
    },
    {
      id: "sk_story",
      name: "Storyteller",
      category: "Creative",
      description: "Creative storytelling and narrative writing",
      scope: "agent",
      priority: 2,
      contentTokensEst: 150,
    },
  ];

  const sampleTools: ToolCatalogEntry[] = [
    {
      id: "t_mem",
      name: "memory_recall",
      canonicalName: "memory_recall",
      description: "Recall facts from user memory",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      executionSource: "builtin",
    },
    {
      id: "t_avatar",
      name: "avatar_set_expression",
      canonicalName: "avatar_set_expression",
      description: "Change the VRM avatar facial expression",
      category: "Presentation",
      permissionLevel: "user-action",
      requiresConfirmation: false,
      executionSource: "builtin",
    },
  ];

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p02-"));
    db = new DatabaseSync(path.join(tmpDir, "p02.db"));
    initSchema(db);

    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);
    router = new IntentRouterService();

    userId = "user_p02_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p02@nerune.local', 'hash', 'active', ?, ?)`,
    ).run(userId, new Date().toISOString(), new Date().toISOString());

    const agent = repo.createAgent(userId, {
      name: "Nerune",
      role: "Personal Companion",
      personality: "Warm, concise",
      conversationalStyle: "Direct",
      systemInstructions: "Always be helpful.",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
    });
    agentId = agent.id;

    const sk = repo.createSkill(userId, {
      name: "CodingReview",
      category: "Coding",
      description: "Review TypeScript and Python code architecture",
      content: "Long detailed coding review instructions ".repeat(12),
      enabled: true,
    });
    repo.bindSkillToAgent(userId, agentId, { skillId: sk.id, enabled: true });

    const memDef = toolExecutor.getDefinition("memory_recall");
    const t = repo.createTool(userId, {
      name: "memory_recall",
      description: memDef?.description || "Recall user memory",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      parameters: memDef?.parameters || {},
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, { toolId: t.id, enabled: true });
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("routes casual_conversation without loading unnecessary Skills, Tools, or Memory", async () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const taskPlan = await composer.routeIntent(
      userId,
      agent,
      "Chào bạn, hôm nay thế nào?",
    );
    expect(taskPlan.primaryIntent).toBe("casual_conversation");
    expect(taskPlan.routingSource).toBe("deterministic");
    expect(taskPlan.requiredSkillIds).toEqual([]);
    expect(taskPlan.candidateToolIds).toEqual([]);
    expect(taskPlan.memoryPolicy).toBe("skip");

    const prepared = composer.prepareContext(
      userId,
      agent,
      "Chào bạn, hôm nay thế nào?",
      { taskPlan },
    );
    expect(prepared.skills).toHaveLength(0);
    expect(prepared.tools).toHaveLength(0);
    expect(prepared.memoryCapsule).toBeNull();
    expect(prepared.costBreakdown.domainInstructionsTokens).toBe(0);
    expect(prepared.costBreakdown.toolsTextTokens).toBe(0);
    expect(prepared.costBreakdown.skillsTokens).toBe(0);
  });

  it("classifies knowledge_query, skill_assisted_task, action_request, and memory_related accurately", async () => {
    const knowledge = await router.route({
      userMessage: "Giải thích kiến trúc SQLite WAL mode là gì?",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
    });
    expect(knowledge.primaryIntent).toBe("knowledge_query");
    expect(knowledge.routingSource).toBe("deterministic");
    expect(knowledge.contextBudget.includeDomainInstructions).toBe(false);

    const skillTask = await router.route({
      userMessage: "Áp dụng skill CodingReview để phân tích module này",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
    });
    expect(skillTask.primaryIntent).toBe("skill_assisted_task");
    expect(skillTask.requiredSkillIds).toContain("sk_code");

    const actionReq = await router.route({
      userMessage: "Hãy đổi avatar expression sang vui nhé",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
    });
    expect(actionReq.primaryIntent).toBe("action_request");
    expect(actionReq.candidateToolIds).toContain("avatar_set_expression");
    expect(actionReq.executionPolicy.allowTools).toBe(true);
    expect(actionReq.executionPolicy.preserveConfirmationGate).toBe(true);

    const memReq = await router.route({
      userMessage: "Bạn nhớ sở thích uống trà của mình không?",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
    });
    expect(memReq.primaryIntent).toBe("memory_related");
    expect(memReq.memoryPolicy).toBe("full");
  });

  it("splits multi_intent_task into ordered subtasks and merges candidate capabilities", async () => {
    const multi = await router.route({
      userMessage:
        "Hãy nhớ sở thích của mình là matcha rồi đổi avatar expression sang vui và áp dụng skill CodingReview",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
    });
    expect(multi.primaryIntent).toBe("multi_intent_task");
    expect(multi.subtasks.length).toBeGreaterThanOrEqual(2);
    expect(multi.memoryPolicy).toBe("full");
    expect(multi.candidateToolIds).toContain("avatar_set_expression");
    expect(multi.requiredSkillIds).toContain("sk_code");
  });

  it("uses LLM fallback for ambiguous prompts and falls back safely on timeout or error", async () => {
    const llmPlan = await router.route({
      userMessage: "Mình đang băn khoăn cái này quá",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
      llmClassifier: async () => ({
        primaryIntent: "knowledge_query",
        confidence: 0.85,
        reason: "Ambiguous user reflection",
      }),
    });
    expect(llmPlan.routingSource).toBe("llm_fallback");
    expect(llmPlan.primaryIntent).toBe("knowledge_query");

    // Timeout case -> safe_fallback preserves all capabilities
    const timeoutPlan = await router.route({
      userMessage: "Mình đang băn khoăn cái này quá",
      skillMetadata: sampleSkills,
      toolCatalog: sampleTools,
      timeoutMs: 200,
      llmClassifier: async () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                primaryIntent: "casual_conversation",
                confidence: 0.9,
              }),
            600,
          ),
        ),
    });
    expect(timeoutPlan.routingSource).toBe("safe_fallback");
    expect(timeoutPlan.fallbackReason).toBe("llm_classifier_timeout");
    expect(timeoutPlan.requiredSkillIds).toEqual(["sk_code", "sk_story"]);
    expect(timeoutPlan.candidateToolIds).toEqual([
      "memory_recall",
      "avatar_set_expression",
    ]);

    // Safe fallback applied to ContextComposerService restores full context
    const agent = repo.getAgentById(userId, agentId)!;
    const preparedFallback = composer.prepareContext(
      userId,
      agent,
      "Mình đang băn khoăn cái này quá",
      { taskPlan: timeoutPlan },
    );
    expect(preparedFallback.skills).toHaveLength(1);
    expect(preparedFallback.tools).toHaveLength(1);
  });
});
