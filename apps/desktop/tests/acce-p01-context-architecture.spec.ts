import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";

describe("ACCE P01: Modular Prompt Layers, Skill/Tool Manifests, ContextPlan & Cost Breakdown", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let userId: string;
  let agentId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p01-"));
    db = new DatabaseSync(path.join(tmpDir, "p01.db"));
    initSchema(db);

    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);

    userId = "user_p01_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p01@nerune.local', 'hash', 'active', ?, ?)`,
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

    const sk1 = repo.createSkill(userId, {
      name: "CodingReview",
      category: "Coding",
      description: "Code review guidelines",
      content: "Inspect diffs carefully and avoid regressions.",
      enabled: true,
    });
    const sk2 = repo.createSkill(userId, {
      name: "Storyteller",
      category: "Creative",
      description: "Narrative style",
      content: "Use vivid imagery when telling stories.",
      enabled: true,
    });
    repo.bindSkillToAgent(userId, agentId, { skillId: sk1.id, enabled: true });
    repo.bindSkillToAgent(userId, agentId, { skillId: sk2.id, enabled: true });

    repo.createRule(userId, {
      name: "NoSecrets",
      content: "Never expose API keys.",
      scope: "global",
      priority: 1,
      enabled: true,
    });

    const memDef = toolExecutor.getDefinition("memory_recall");
    const t1 = repo.createTool(userId, {
      name: "memory_recall",
      description: memDef?.description || "Recall user memory",
      category: memDef?.category || "Context",
      permissionLevel: memDef?.permissionLevel || "read-only",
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

  it("separates Prompt Layers, SkillManifests, ToolManifests and computes full ContextCostBreakdown", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const prepared = composer.prepareContext(
      userId,
      agent,
      "Review this code",
      {
        history: [{ content: "Previous user message" }],
      },
    );

    // 1. Prompt Layers
    expect(prepared.layers.map((l) => l.kind)).toEqual([
      "core_prompt",
      "safety_rules",
      "agent_instructions",
      "domain_instructions",
    ]);
    expect(prepared.layers.every((l) => l.enabled)).toBe(true);

    // 2. SkillManifests separate metadata from content
    expect(prepared.skillManifests).toHaveLength(2);
    expect(
      prepared.skillManifests[0]!.metadata.contentTokensEst,
    ).toBeGreaterThan(0);
    expect(prepared.skillManifests[0]!.contentLoaded).toBe(true);

    // 3. ToolManifests separate catalog from schema
    expect(prepared.toolManifests).toHaveLength(1);
    expect(prepared.toolManifests[0]!.catalog.canonicalName).toBe(
      "memory_recall",
    );
    expect(prepared.toolManifests[0]!.schema.schemaTokensEst).toBeGreaterThan(
      0,
    );

    // 4. Cost Breakdown attribution
    const cb = prepared.costBreakdown;
    expect(cb.corePromptTokens).toBeGreaterThan(0);
    expect(cb.safetyRulesTokens).toBeGreaterThan(0);
    expect(cb.agentInstructionsTokens).toBeGreaterThan(0);
    expect(cb.domainInstructionsTokens).toBeGreaterThan(0);
    expect(cb.skillsTokens).toBeGreaterThan(0);
    expect(cb.toolsTextTokens).toBeGreaterThan(0);
    expect(cb.toolsSchemaTokens).toBeGreaterThan(0);
    expect(cb.historyTokens).toBeGreaterThan(0);
    expect(cb.totalEstimatedTokens).toBe(
      cb.corePromptTokens +
        cb.safetyRulesTokens +
        cb.agentInstructionsTokens +
        cb.domainInstructionsTokens +
        cb.skillsTokens +
        cb.memoryTokens +
        cb.toolsTextTokens +
        cb.toolsSchemaTokens +
        cb.historyTokens +
        cb.attachmentsTokens,
    );
  });

  it("respects ContextPlan filtering without mutating Agent bindings or breaking defaults", () => {
    const agent = repo.getAgentById(userId, agentId)!;

    const minimal = composer.prepareContext(userId, agent, "Hi", {
      contextPlan: {
        includeDomainInstructions: false,
        includeToolTextSummary: false,
        skillIds: [],
        toolNames: [],
      },
    });

    expect(minimal.systemPrompt).not.toContain("Code Artifacts:");
    expect(minimal.systemPrompt).not.toContain(
      "Available Tools and Capabilities:",
    );
    expect(minimal.skillManifests).toHaveLength(0);
    expect(minimal.toolManifests).toHaveLength(0);
    expect(minimal.costBreakdown.domainInstructionsTokens).toBe(0);
    expect(minimal.costBreakdown.toolsTextTokens).toBe(0);
    expect(minimal.costBreakdown.skillsTokens).toBe(0);

    // Agent's persisted bindings remain untouched
    const full = composer.prepareContext(userId, agent, "Hi");
    expect(full.skillManifests).toHaveLength(2);
    expect(full.toolManifests).toHaveLength(1);
    expect(full.costBreakdown.totalEstimatedTokens).toBeGreaterThan(
      minimal.costBreakdown.totalEstimatedTokens,
    );
  });
});
