import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { AgentRuntimeResolverService } from "../electron/server/services/agent-runtime-resolver.service.js";
import { discoverPluginSkills } from "../electron/server/services/plugin-skills.service.js";
import {
  ConversationAgentMismatchError,
  ConversationService,
} from "../electron/server/services/conversation.service.js";
import { parseSkillFolderFiles } from "../src/workspace/galaxy/application/resource-import-parser.js";

describe("SOLARIS Agent Galaxy Production: Multi-Agent Bindings, Effective Config, Authorization & Chat Integration", () => {
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let resolver: AgentRuntimeResolverService;
  let conversationService: ConversationService;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    repo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(repo);
    composer = new ContextComposerService(repo, toolExecutor);
    resolver = new AgentRuntimeResolverService(repo, toolExecutor, composer);
    conversationService = new ConversationService(repo);
  });

  afterEach(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
  });

  function createUser(label = "user"): string {
    const id = `${label}_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, `${id}@example.com`, "hash", "active", now, now);
    db.prepare(
      "INSERT INTO user_profiles (user_id, display_name, locale, timezone, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run(id, label, "en-US", "UTC", now);
    return id;
  }

  it("supports flexible Agent Roles, Clone, Archive/Restore, and prevents deleting last saved Agent", () => {
    const userId = createUser("alpha");
    const first = repo.createAgent(userId, {
      name: "Lyra",
      role: "System Architect",
      description: "Primary companion",
      personality: "Analytical",
      conversationalStyle: "Direct",
      systemInstructions: "Design resilient modules.",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
    });
    expect(first.role).toBe("System Architect");

    const cloned = repo.cloneAgent(userId, first.id, { name: "Lyra DevOps" });
    expect(cloned).toBeTruthy();
    expect(cloned!.role).toBe("System Architect");
    expect(cloned!.isActive).toBe(false);

    // Archiving removes from active list while restore recovers
    const archived = repo.archiveAgent(userId, cloned!.id);
    expect(archived?.status).toBe("archived");
    expect(repo.listAgents(userId).map((a) => a.id)).toEqual([first.id]);
    expect(repo.listAgents(userId, { includeArchived: true }).length).toBe(2);

    const restored = repo.restoreAgent(userId, cloned!.id);
    expect(restored?.status).toBe("active");
    expect(repo.listAgents(userId).length).toBe(2);

    // Deleting cloned succeeds, deleting last agent throws
    repo.deleteAgent(userId, cloned!.id);
    expect(repo.listAgents(userId).map((a) => a.id)).toEqual([first.id]);
    expect(() => repo.deleteAgent(userId, first.id)).toThrow();
  });

  it("isolates per-agent Skill toggling and Rule scoping while preserving shared definitions on Unassign", () => {
    const userId = createUser("skills_rules");

    const sharedSkill = repo.createSkill(userId, {
      name: "Shared Threat Review",
      category: "Security",
      description: "STRIDE check",
      content: "Evaluate auth and ownership boundaries.",
      enabled: true,
    });

    const globalRule = repo.createRule(userId, {
      name: "Global Truthfulness",
      content: "Never fabricate test results.",
      scope: "global",
      priority: 1,
      enabled: true,
    });

    const agentA = repo.createAgent(userId, {
      name: "Sentinel",
      role: "Security Analyst",
      systemInstructions: "Guard boundaries.",
      associatedSkillIds: [sharedSkill.id],
    });
    const agentB = repo.createAgent(userId, {
      name: "Builder",
      role: "Developer",
      systemInstructions: "Implement features.",
      associatedSkillIds: [sharedSkill.id],
    });

    const localRuleB = repo.createRule(userId, {
      name: "Builder Local Rule",
      content: "Keep functions cohesive.",
      scope: "agent",
      applicableAgentId: agentB.id,
      priority: 2,
      enabled: true,
    });

    // Disable sharedSkill for Agent B only
    repo.updateAgentSkillBinding(userId, agentB.id, sharedSkill.id, {
      enabled: false,
      priority: 5,
    });

    const effA = resolver.resolveEffectiveConfiguration(userId, agentA.id);
    const effB = resolver.resolveEffectiveConfiguration(userId, agentB.id);

    expect(effA.activeSkills.map((s) => s.id)).toEqual([sharedSkill.id]);
    expect(effB.activeSkills).toHaveLength(0);
    expect(effB.inactiveBoundSkills.map((x) => x.skill.id)).toEqual([
      sharedSkill.id,
    ]);

    // Global rule appears in both; localRuleB appears ONLY in Agent B
    expect(effA.effectiveRules.map((r) => r.id)).toEqual([globalRule.id]);
    expect(effB.effectiveRules.map((r) => r.id)).toEqual([
      globalRule.id,
      localRuleB.id,
    ]);

    // Effective Configuration preview matches ContextComposer byte-for-byte
    const freshAgentB = repo.getAgentById(userId, agentB.id)!;
    const composedB = composer.prepareContext(userId, freshAgentB, "hello");
    expect(effB.systemPromptPreview).toBe(composedB.systemPrompt);

    // Unassign keeps Skill Definition intact in catalog
    expect(repo.unbindSkillFromAgent(userId, agentB.id, sharedSkill.id)).toBe(
      true,
    );
    expect(repo.listSkills(userId).map((s) => s.id)).toContain(sharedSkill.id);
    expect(repo.getAgentById(userId, agentA.id)?.associatedSkillIds).toContain(
      sharedSkill.id,
    );
  });

  it("enforces AgentToolAuthorizationService gates: unbound, disabled, confirmation, metadata-only, and conversation mismatch", async () => {
    const userId = createUser("authz");

    const f08Tool = repo.createTool(userId, {
      id: "tool_memory_recall",
      name: "Associative Memory Recall",
      description: "Reads long-term memory",
      category: "Context",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    });

    const metaOnlyTool = repo.createTool(userId, {
      name: "Fake Deploy Webhook",
      description: "Metadata only without handler",
      category: "System",
      permissionLevel: "system",
      requiresConfirmation: true,
      enabled: true,
      status: "not_executable",
    });

    const agentA = repo.createAgent(userId, {
      name: "Agent A",
      role: "Researcher",
      associatedToolIds: [f08Tool.id, metaOnlyTool.id],
    });
    const agentB = repo.createAgent(userId, {
      name: "Agent B",
      role: "Writer",
      associatedToolIds: [],
    });

    // Bind F08 tool to Agent A with confirmationPolicy = "always"
    repo.updateAgentToolBinding(userId, agentA.id, f08Tool.id, {
      enabled: true,
      confirmationPolicy: "always",
    });

    const convA = repo.createConversation(userId, {
      agentId: agentA.id,
      title: "Chat A",
    });

    // 1. Metadata-only tool appears in ineligibleTools, never allowedTools, and fails with not_executable
    const effA = resolver.resolveEffectiveConfiguration(userId, agentA.id);
    expect(effA.allowedTools.map((t) => t.id)).toEqual([f08Tool.id]);
    expect(effA.ineligibleTools.map((x) => x.tool.id)).toEqual([
      metaOnlyTool.id,
    ]);

    const execMeta = await toolExecutor.execute(
      userId,
      metaOnlyTool.id,
      {
        toolId: metaOnlyTool.id,
        agentId: agentA.id,
        conversationId: convA.id,
        confirmed: true,
        args: {},
      },
      { requireAgentBinding: true },
    );
    expect(execMeta.success).toBe(false);
    expect(execMeta.error?.code).toBe("not_executable");

    // 2. Agent B cannot invoke Agent A's F08 tool -> tool_not_bound
    const convB = repo.createConversation(userId, {
      agentId: agentB.id,
      title: "Chat B",
    });
    const execUnbound = await toolExecutor.execute(
      userId,
      f08Tool.id,
      {
        toolId: f08Tool.id,
        agentId: agentB.id,
        conversationId: convB.id,
        confirmed: true,
        args: { query: "prefs" },
      },
      { requireAgentBinding: true },
    );
    expect(execUnbound.success).toBe(false);
    expect(execUnbound.error?.code).toBe("tool_not_bound");

    // 3. Mismatched conversationId + agentId blocked by backend even if renderer lies
    const execSpoof = await toolExecutor.execute(
      userId,
      f08Tool.id,
      {
        toolId: f08Tool.id,
        agentId: agentA.id,
        conversationId: convB.id,
        confirmed: true,
        args: { query: "prefs" },
      },
      { requireAgentBinding: true },
    );
    expect(execSpoof.success).toBe(false);
    expect(execSpoof.error?.code).toBe("permission_denied");

    // 4. Confirmation gate enforced when binding confirmationPolicy="always"
    const execUnconfirmed = await toolExecutor.execute(
      userId,
      f08Tool.id,
      {
        toolId: f08Tool.id,
        agentId: agentA.id,
        conversationId: convA.id,
        confirmed: false,
        args: { query: "prefs" },
      },
      { requireAgentBinding: true },
    );
    expect(execUnconfirmed.success).toBe(false);
    expect(execUnconfirmed.error?.code).toBe("confirmation_required");

    const execConfirmed = await toolExecutor.execute(
      userId,
      f08Tool.id,
      {
        toolId: f08Tool.id,
        agentId: agentA.id,
        conversationId: convA.id,
        confirmed: true,
        args: { query: "prefs" },
      },
      { requireAgentBinding: true },
    );
    expect(execConfirmed.success).toBe(true);

    // 5. Disabled binding blocks tool even if confirmed
    repo.updateAgentToolBinding(userId, agentA.id, f08Tool.id, {
      enabled: false,
    });
    const execDisabled = await toolExecutor.execute(
      userId,
      f08Tool.id,
      {
        toolId: f08Tool.id,
        agentId: agentA.id,
        conversationId: convA.id,
        confirmed: true,
        args: { query: "prefs" },
      },
      { requireAgentBinding: true },
    );
    expect(execDisabled.success).toBe(false);
    expect(execDisabled.error?.code).toBe("tool_disabled");

    // Audit trail recorded without secrets
    const events = repo.listAgentAuditEvents(userId, agentA.id, 20);
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it("enforces multi-tenant ownership across Users A & B and preserves Conversation Agent isolation", () => {
    const userA = createUser("tenant_a");
    const userB = createUser("tenant_b");

    const agentA = repo.createAgent(userA, { name: "Alpha", role: "Lead" });
    const agentA2 = repo.createAgent(userA, {
      name: "Beta",
      role: "Researcher",
    });
    const skillB = repo.createSkill(userB, {
      name: "Secret B Skill",
      category: "Private",
      description: "Private",
      content: "Private prompt",
      enabled: true,
    });

    // User A cannot access User B agent or bind User B's skill
    expect(repo.getAgentById(userB, agentA.id)).toBeNull();
    expect(() =>
      repo.bindSkillToAgent(userA, agentA.id, { skillId: skillB.id }),
    ).toThrow();

    // Conversation bound to agentA2 rejects chat attempt targeting agentA
    const convA2 = repo.createConversation(userA, {
      agentId: agentA2.id,
      title: "Beta Chat",
    });
    const resolvedOk = conversationService.resolveConversationAndAgent(
      userA,
      convA2.id,
      agentA2.id,
    );
    expect(resolvedOk?.agent.id).toBe(agentA2.id);

    expect(() =>
      conversationService.resolveConversationAndAgent(
        userA,
        convA2.id,
        agentA.id,
      ),
    ).toThrow(ConversationAgentMismatchError);
  });

  it("supports Agent Config Versioning snapshots + restore and Agent Templates", () => {
    const userId = createUser("versioning");
    const agent = repo.createAgent(userId, {
      name: "Atlas",
      role: "Data Engineer",
      systemInstructions: "v1 instructions",
    });

    const snap = repo.saveAgentConfigVersion(userId, agent.id, "Initial v1");
    expect(snap?.versionNumber).toBe(1);

    repo.updateAgent(userId, agent.id, {
      role: "Staff Engineer",
      systemInstructions: "v2 instructions",
    });
    expect(repo.getAgentById(userId, agent.id)?.role).toBe("Staff Engineer");

    const restored = repo.restoreAgentConfigVersion(userId, agent.id, snap!.id);
    expect(restored?.role).toBe("Data Engineer");
    expect(restored?.systemInstructions).toBe("v1 instructions");

    const tpl = repo.createAgentTemplate(userId, {
      name: "Data Template",
      role: "Data Engineer",
      description: "SQL + pipelines",
      personality: "Methodical",
      conversationalStyle: "Clear",
      systemInstructions: "Check schemas.",
      preferredProvider: "gemini",
      preferredModel: "gemini-2.5-flash",
      behaviorPreferences: {
        proactiveEngagement: false,
        memoryRetention: true,
        expressiveness: "standard",
      },
      skillIds: [],
      toolIds: [],
      ruleIds: [],
    });
    expect(repo.listAgentTemplates(userId).map((t) => t.id)).toContain(tpl.id);
    expect(repo.deleteAgentTemplate(userId, tpl.id)).toBe(true);
  });

  it("discovers workspace/plugin SKILL.md packs, parses uploaded skill/plugin folders, and transactionally binds batch imports", () => {
    const userA = createUser("plugin_user_a");
    const userB = createUser("plugin_user_b");
    const agentA = repo.createAgent(userA, {
      name: "Nova",
      role: "Frontend Architect",
    });

    // 1. Parse an uploaded folder with SKILL.md pack + plugin.json, skipping README & ignored dirs
    const folderResult = parseSkillFolderFiles(
      [
        {
          relativePath: "my-plugin/plugin.json",
          name: "plugin.json",
          content: JSON.stringify({
            id: "solaris-ui-plugin",
            name: "Solaris UI Plugin",
            version: "2.1.0",
            description: "UI architecture skills",
          }),
        },
        {
          relativePath: "my-plugin/README.md",
          name: "README.md",
          content: "# Documentation only\nDo not import README.",
        },
        {
          relativePath: "my-plugin/node_modules/bad/SKILL.md",
          name: "SKILL.md",
          content: "---\nname: Bad\n---\nIgnored node_modules skill",
        },
        {
          relativePath: "my-plugin/skills/glass-cards/SKILL.md",
          name: "SKILL.md",
          content:
            "---\nname: Glass Cards\ndescription: Translucent panels\n---\nAlways keep drawers translucent.",
        },
        {
          relativePath: "my-plugin/skills/empty-skip/SKILL.md",
          name: "SKILL.md",
          content: "   ",
        },
      ],
      [],
    );

    expect(folderResult.mode).toBe("plugin");
    expect(folderResult.plugin?.pluginId).toBe("solaris-ui-plugin");
    expect(folderResult.items).toHaveLength(1);
    expect(folderResult.items[0]?.name).toBe("Glass Cards");
    expect(folderResult.items[0]?.source).toBe("plugin");
    expect(folderResult.skipped.length).toBeGreaterThanOrEqual(1);

    // 2. Transactional batch import persists skills + plugin provenance + agent_skills bindings
    const batchRes = repo.importSkillsBatch(userA, agentA.id, [
      {
        name: folderResult.items[0]!.name,
        description: folderResult.items[0]!.description,
        category: folderResult.items[0]!.category,
        content: folderResult.items[0]!.content,
        source: "plugin",
        version: "2.1.0",
        pluginId: "solaris-ui-plugin",
        pluginName: "Solaris UI Plugin",
        sourcePath: "skills/glass-cards/SKILL.md",
        enabledForAgent: true,
      },
    ]);

    expect(batchRes.createdCount).toBe(1);
    expect(batchRes.boundCount).toBe(1);
    expect(batchRes.skills[0]?.pluginId).toBe("solaris-ui-plugin");
    expect(batchRes.skills[0]?.pluginName).toBe("Solaris UI Plugin");
    expect(batchRes.agent?.associatedSkillIds).toContain(
      batchRes.skills[0]!.id,
    );

    // Re-importing same plugin skill updates idempotently instead of duplicating
    const reimport = repo.importSkillsBatch(userA, agentA.id, [
      {
        name: "Glass Cards",
        content: "Updated instructions",
        source: "plugin",
        pluginId: "solaris-ui-plugin",
        pluginName: "Solaris UI Plugin",
      },
    ]);
    expect(reimport.createdCount).toBe(0);
    expect(reimport.updatedCount).toBe(1);
    expect(
      repo.listSkills(userA).filter((s) => s.name === "Glass Cards"),
    ).toHaveLength(1);

    // Effective runtime resolves newly linked plugin skill into prompt context
    const effective = resolver.resolveEffectiveConfiguration(userA, agentA.id);
    expect(effective.activeSkills.map((s) => s.name)).toContain("Glass Cards");

    // Multi-tenant isolation: User B cannot batch import onto User A's agent
    expect(() =>
      repo.importSkillsBatch(userB, agentA.id, [
        { name: "Hijack", content: "Not allowed" },
      ]),
    ).toThrow();

    // 3. Backend plugin discovery reads sanctioned workspace & custom plugin dirs cleanly
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nerune-plugins-"));
    try {
      const samplePlugin = path.join(
        tmpRoot,
        "plugins",
        "demo-pack",
        "skills",
        "qa-check",
      );
      fs.mkdirSync(samplePlugin, { recursive: true });
      fs.writeFileSync(
        path.join(tmpRoot, "plugins", "demo-pack", "plugin.json"),
        JSON.stringify({
          id: "demo-pack",
          name: "Demo Pack",
          version: "1.2.0",
        }),
      );
      fs.writeFileSync(
        path.join(samplePlugin, "SKILL.md"),
        "---\nname: QA Verification\ndescription: Verify builds\n---\nRun typecheck and tests.",
      );
      const discovered = discoverPluginSkills({
        workspaceRoot: tmpRoot,
        existingSkills: repo.listSkills(userA),
      });
      const pack = discovered.find((p) => p.pluginId === "demo-pack");
      expect(pack).toBeDefined();
      expect(pack?.skills[0]?.name).toBe("QA Verification");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
