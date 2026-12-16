import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";

describe("ACCE P03: Dynamic Skill Loading & Dynamic Tool Schema Loading", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let userId: string;
  let agentId: string;
  let baseSkillId: string;
  let depSkillId: string;
  let extraSkillId: string;

  beforeAll(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-acce-p03-"));
    db = new DatabaseSync(path.join(tmpDir, "p03.db"));
    initSchema(db);

    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);

    userId = "user_p03_test";
    db.prepare(
      `INSERT INTO users (id, email, password_hash, status, created_at, updated_at)
       VALUES (?, 'p03@nerune.local', 'hash', 'active', ?, ?)`,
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

    const baseSkill = repo.createSkill(userId, {
      name: "BaseFoundation",
      category: "Coding",
      description: "Core architecture principles",
      content: [
        "## Overview",
        "Foundation overview.",
        "## Core Instructions",
        "Keep modules cohesive.",
      ].join("\n"),
      enabled: true,
    });
    baseSkillId = baseSkill.id;

    const depSkill = repo.createSkill(userId, {
      name: "CodingReview",
      category: "Coding",
      description: "Code review with memory recall",
      content: [
        "<!-- dependencies: BaseFoundation -->",
        "<!-- requiredTools: memory_recall -->",
        "## Overview",
        "Review code changes.",
        "## Core Instructions",
        "Check security and types.",
        "## Workflow",
        "1. Inspect diff 2. Verify tests.",
        "## Examples",
        "Example diff comment.",
        "## References",
        "Internal style guide.",
      ].join("\n"),
      enabled: true,
    });
    depSkillId = depSkill.id;

    const extraSkill = repo.createSkill(userId, {
      name: "Storyteller",
      category: "Creative",
      description: "Creative writing",
      content: "## Core Instructions\nTell engaging stories.",
      enabled: true,
    });
    extraSkillId = extraSkill.id;

    repo.bindSkillToAgent(userId, agentId, {
      skillId: baseSkillId,
      enabled: true,
    });
    repo.bindSkillToAgent(userId, agentId, {
      skillId: depSkillId,
      enabled: true,
    });
    repo.bindSkillToAgent(userId, agentId, {
      skillId: extraSkillId,
      enabled: true,
    });

    const memDef = toolExecutor.getDefinition("memory_recall");
    const t1 = repo.createTool(userId, {
      name: "memory_recall",
      description: memDef?.description || "Recall user memory",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      parameters: memDef?.parameters || {},
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, { toolId: t1.id, enabled: true });

    const exprDef = toolExecutor.getDefinition("avatar_set_expression");
    const t2 = repo.createTool(userId, {
      name: "avatar_set_expression",
      description: exprDef?.description || "Change avatar expression",
      category: "Presentation",
      permissionLevel: "user-action",
      requiresConfirmation: true,
      parameters: exprDef?.parameters || {},
      enabled: true,
      status: "ready",
    });
    repo.bindToolToAgent(userId, agentId, { toolId: t2.id, enabled: true });
  });

  afterAll(async () => {
    db?.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("loads 0 skills and 0 tool schemas for casual conversation while keeping catalog/available counts", async () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const taskPlan = await composer.routeIntent(userId, agent, "Chào bạn!");
    const prepared = composer.prepareContext(userId, agent, "Chào bạn!", {
      taskPlan,
    });

    expect(prepared.capabilityTelemetry.skillsAvailable).toBe(3);
    expect(prepared.capabilityTelemetry.skillsLoaded).toBe(0);
    expect(prepared.capabilityTelemetry.toolsInCatalog).toBeGreaterThanOrEqual(
      1,
    );
    expect(prepared.capabilityTelemetry.toolSchemasLoaded).toBe(0);
    expect(prepared.capabilityTelemetry.totalCapabilityTokensEst).toBe(0);
  });

  it("resolves skill dependencies in order, loads only selected sections, and auto-loads requiredTools", () => {
    const agent = repo.getAgentById(userId, agentId)!;
    const prepared = composer.prepareContext(userId, agent, "Review code", {
      contextPlan: {
        skillIds: [depSkillId],
        toolNames: [],
        includeSkillSections: ["overview", "core_instructions", "workflow"],
        includeToolTextSummary: false,
      },
    });

    // Dependency BaseFoundation loads before CodingReview; Storyteller is NOT loaded
    expect(prepared.skills.map((s) => s.name)).toEqual([
      "BaseFoundation",
      "CodingReview",
    ]);
    // Examples & References were NOT requested, so they are omitted
    const reviewSkill = prepared.skills.find((s) => s.name === "CodingReview")!;
    expect(reviewSkill.content).toContain("Check security and types.");
    expect(reviewSkill.content).toContain("1. Inspect diff 2. Verify tests.");
    expect(reviewSkill.content).not.toContain("Example diff comment.");
    expect(reviewSkill.content).not.toContain("Internal style guide.");

    // requiredTools: memory_recall was automatically loaded even though toolNames was []
    expect(prepared.tools.map((t) => t.name)).toEqual(["memory_recall"]);
    expect(prepared.systemPrompt).not.toContain(
      "Available Tools and Capabilities:",
    );
  });

  it("supports supplemental discovery, enforces budget/error isolation, and preserves ToolExecutor confirmation", async () => {
    const agent = repo.getAgentById(userId, agentId)!;

    // Missing skill/tool does NOT trigger loading all resources
    const partial = composer.prepareContext(userId, agent, "Do work", {
      contextPlan: {
        skillIds: ["non_existent_skill"],
        toolNames: ["non_existent_tool"],
        maxCapabilityTokens: 2000,
      },
    });
    expect(partial.skills).toHaveLength(0);
    expect(partial.tools).toHaveLength(0);
    expect(partial.capabilityTelemetry.failedLoadCount).toBe(2);
    expect(partial.capabilityTelemetry.missingCapabilities).toEqual([
      "non_existent_skill",
      "non_existent_tool",
    ]);

    // Supplemental discovery mid-task loads memory_recall on demand
    const supplemented = composer.discoverAndLoadSupplementalCapabilities(
      userId,
      agent,
      "Please recall memory about user",
      partial,
    );
    expect(supplemented.tools.map((t) => t.name)).toContain("memory_recall");
    expect(supplemented.capabilityTelemetry.supplementalLoadCount).toBe(1);

    // Verify ToolExecutor still enforces confirmation/authorization
    const memTool = repo
      .listTools(userId)
      .find((t) => t.name === "memory_recall")!;
    repo.updateAgentToolBinding(userId, agentId, memTool.id, {
      confirmationPolicy: "always",
    });
    const execRes = await toolExecutor.execute(userId, "memory_recall", {
      toolId: "memory_recall",
      args: { query: "tea" },
      confirmed: false,
      agentId,
    });
    expect(execRes.success).toBe(false);
    expect(execRes.error?.code).toBe("confirmation_required");
  });

  it("reuses single-pass discovery between routeIntent and prepareContext and keeps stablePrefixHash stable across code/non-code turns", async () => {
    const agent = repo.getAgentById(userId, agentId)!;
    let listSkillsCalls = 0;
    let listToolsCalls = 0;
    const origListSkills = repo.listSkills.bind(repo);
    const origListTools = repo.listTools.bind(repo);
    repo.listSkills = ((uid: string) => {
      listSkillsCalls++;
      return origListSkills(uid);
    }) as typeof repo.listSkills;
    repo.listTools = ((uid: string) => {
      listToolsCalls++;
      return origListTools(uid);
    }) as typeof repo.listTools;

    try {
      const plan = await composer.routeIntent(
        userId,
        agent,
        "Explain TypeScript generics",
      );
      const preparedCode = composer.prepareContext(
        userId,
        agent,
        "Explain TypeScript generics",
        { taskPlan: plan },
      );

      // Discovery executed once during routeIntent and was reused during prepareContext
      expect(listSkillsCalls).toBe(1);
      expect(listToolsCalls).toBe(1);

      const casualPlan = await composer.routeIntent(userId, agent, "Hello!");
      const preparedCasual = composer.prepareContext(userId, agent, "Hello!", {
        taskPlan: casualPlan,
      });
      // Prefix cache hash remains identical even though code turn toggles domain_instructions
      expect(preparedCode.stabilityZones.stablePrefixHash).toBe(
        preparedCasual.stabilityZones.stablePrefixHash,
      );
    } finally {
      repo.listSkills = origListSkills;
      repo.listTools = origListTools;
    }
  });
});
