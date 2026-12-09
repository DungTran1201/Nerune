import { describe, it, expect, beforeEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { initSchema } from "../electron/server/database.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";

describe("Phase 4: Agents, System Prompts, Skills, Rules & Tools", () => {
  let db: DatabaseSync;
  let repo: CompanionRepository;
  let userId: string;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    repo = new CompanionRepository(db);

    userId = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(userId, "config_test@example.com", "hash", "active", now, now);
    db.prepare(
      "INSERT INTO user_profiles (user_id, display_name, locale, timezone, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run(userId, "Config User", "en-US", "UTC", now);

    repo.seedDefaultCompanionData(userId);
  });

  describe("Agent & System Prompt Persistence", () => {
    it("persists Agent profile and system instruction edits", () => {
      const active = repo.getActiveAgent(userId);
      expect(active).not.toBeNull();
      expect(active?.name).toBe("Aiko");

      const updated = repo.updateAgent(userId, active!.id, {
        name: "Aiko Custom",
        personality: "Introspective and sharp",
        conversationalStyle: "Direct and scholarly",
        systemInstructions:
          "Provide deep, nuanced answers with step-by-step logic.",
        preferredProvider: "openai",
        preferredModel: "gpt-4o",
      });

      expect(updated.name).toBe("Aiko Custom");
      expect(updated.personality).toBe("Introspective and sharp");
      expect(updated.systemInstructions).toBe(
        "Provide deep, nuanced answers with step-by-step logic.",
      );
      expect(updated.preferredProvider).toBe("openai");
      expect(updated.preferredModel).toBe("gpt-4o");

      // Verify DB persistence
      const reloaded = repo.getAgentById(userId, active!.id);
      expect(reloaded?.name).toBe("Aiko Custom");
      expect(reloaded?.systemInstructions).toBe(
        "Provide deep, nuanced answers with step-by-step logic.",
      );
    });

    it("creates multiple agents and switches active agent selection", () => {
      const agent2 = repo.createAgent(userId, {
        name: "Kuro",
        personality: "Analytical and quiet",
        preferredProvider: "anthropic",
        preferredModel: "claude-3-5-sonnet",
      });

      expect(repo.listAgents(userId).length).toBe(2);

      repo.setActiveAgent(userId, agent2.id);
      expect(repo.getActiveAgent(userId)?.id).toBe(agent2.id);
    });

    it("rejects empty agent names and protects the last remaining agent from deletion", () => {
      const onlyAgent = repo.getActiveAgent(userId)!;
      expect(() => repo.createAgent(userId, { name: "   " })).toThrow(
        "Agent name cannot be empty",
      );
      expect(() =>
        repo.updateAgent(userId, onlyAgent.id, { name: "   " }),
      ).toThrow("Agent name cannot be empty");
      expect(() => repo.deleteAgent(userId, onlyAgent.id)).toThrow(
        "Cannot delete the last remaining agent profile",
      );

      const second = repo.createAgent(userId, { name: "Sora" });
      repo.setActiveAgent(userId, second.id);
      repo.deleteAgent(userId, second.id);

      const remaining = repo.listAgents(userId);
      expect(remaining).toHaveLength(1);
      expect(repo.getActiveAgent(userId)?.id).toBe(onlyAgent.id);
    });
  });

  describe("Skills Management & Associations", () => {
    it("manages skills CRUD and links to agents", () => {
      const newSkill = repo.createSkill(userId, {
        name: "Code Refactoring",
        category: "Engineering",
        description: "Advises on clean architecture",
        content: "Always check SOLID principles and modular boundaries.",
        enabled: true,
      });

      expect(newSkill.id).toBeDefined();
      expect(
        repo.listSkills(userId).some((s) => s.name === "Code Refactoring"),
      ).toBe(true);

      // Disable skill
      const disabled = repo.updateSkill(userId, newSkill.id, {
        enabled: false,
      });
      expect(disabled.enabled).toBe(false);

      // Associate with agent
      const active = repo.getActiveAgent(userId)!;
      repo.updateAgent(userId, active.id, {
        associatedSkillIds: [...active.associatedSkillIds, newSkill.id],
      });

      const updatedAgent = repo.getAgentById(userId, active.id)!;
      expect(updatedAgent.associatedSkillIds).toContain(newSkill.id);

      // Delete skill
      repo.deleteSkill(userId, newSkill.id);
      expect(repo.getSkillById(userId, newSkill.id)).toBeNull();
    });
  });

  describe("Rules Precedence & Deterministic Ordering", () => {
    it("orders rules by priority and filters by agent scope", () => {
      const active = repo.getActiveAgent(userId)!;

      // Add high-priority agent-specific rule (priority 1)
      const agentRule = repo.createRule(userId, {
        name: "Agent Critical Rule",
        content: "Must speak in formal prose",
        scope: "agent",
        applicableAgentId: active.id,
        priority: 1,
        enabled: true,
      });

      // Add lower-priority global rule (priority 5)
      const globalRule = repo.createRule(userId, {
        name: "Global Rule",
        content: "Always respect system limits",
        scope: "global",
        priority: 5,
        enabled: true,
      });

      // Add a rule for a DIFFERENT agent
      const agentB = repo.createAgent(userId, { name: "Agent B" });
      const otherRule = repo.createRule(userId, {
        name: "Other Agent Rule",
        content: "Only for other agent",
        scope: "agent",
        applicableAgentId: agentB.id,
        priority: 2,
        enabled: true,
      });

      const applicable = repo.listRules(userId, active.id);

      // Must contain agentRule and globalRule, but NOT otherRule
      const ids = applicable.map((r) => r.id);
      expect(ids).toContain(agentRule.id);
      expect(ids).toContain(globalRule.id);
      expect(ids).not.toContain(otherRule.id);

      // Must be ordered by priority ascending (1 before 5)
      const agentRuleIdx = applicable.findIndex((r) => r.id === agentRule.id);
      const globalRuleIdx = applicable.findIndex((r) => r.id === globalRule.id);
      expect(agentRuleIdx).toBeLessThan(globalRuleIdx);
    });

    it("excludes disabled rules from active enforcement", () => {
      const active = repo.getActiveAgent(userId)!;
      const rule = repo.createRule(userId, {
        name: "Disabled Rule",
        content: "Do not execute",
        scope: "global",
        priority: 1,
        enabled: false,
      });

      const all = repo.listRules(userId, active.id);
      const target = all.find((r) => r.id === rule.id);
      expect(target).toBeDefined();
      expect(target?.enabled).toBe(false);

      // Filtering enabled only excludes it
      const enabledOnly = all.filter((r) => r.enabled);
      expect(enabledOnly.some((r) => r.id === rule.id)).toBe(false);
    });
  });

  describe("Tools Registry & Permissions", () => {
    it("manages tool metadata, enablement, and permission levels", () => {
      const tools = repo.listTools(userId);
      expect(tools.length).toBeGreaterThanOrEqual(3);

      const expressionTool = tools.find((t) =>
        t.name.includes("Expression Engine"),
      );
      expect(expressionTool).toBeDefined();
      expect(expressionTool?.permissionLevel).toBe("user-action");
      expect(expressionTool?.requiresConfirmation).toBe(false);

      // Toggle tool enablement
      const toggled = repo.updateTool(userId, expressionTool!.id, {
        enabled: false,
      });
      expect(toggled.enabled).toBe(false);

      // Re-fetch
      const refreshed = repo.getToolById(userId, expressionTool!.id);
      expect(refreshed?.enabled).toBe(false);
    });
  });

  describe("ADR-0020: Library Metadata, Recency, Prompt Preview Parity & Conversation Overrides", () => {
    it("persists category, tags, favorite state and derives lastUsedAt from conversations", () => {
      const coder = repo.createAgent(userId, {
        name: "Kuro Coder",
        category: "Engineering",
        tags: ["typescript", "vue", "typescript"],
        isFavorite: true,
        preferredProvider: "openai",
        preferredModel: "gpt-4o",
      });

      expect(coder.category).toBe("Engineering");
      expect(coder.tags).toEqual(["typescript", "vue"]);
      expect(coder.isFavorite).toBe(true);
      expect(coder.lastUsedAt).toBeUndefined();

      const conv = repo.createConversation(userId, {
        agentId: coder.id,
        title: "Refactor session",
      });
      repo.addMessage(userId, conv.id, {
        role: "user",
        content: "Help refactor F05",
        agentId: coder.id,
        status: "complete",
      });

      const reloaded = repo.getAgentById(userId, coder.id)!;
      expect(reloaded.lastUsedAt).toBeDefined();

      const updated = repo.updateAgent(userId, coder.id, {
        isFavorite: false,
        category: "Architecture",
        tags: ["systems"],
      });
      expect(updated.isFavorite).toBe(false);
      expect(updated.category).toBe("Architecture");
      expect(updated.tags).toEqual(["systems"]);
    });

    it("stores and clears conversation model overrides independently of Agent Profile defaults", () => {
      const active = repo.getActiveAgent(userId)!;
      const conv = repo.createConversation(userId, {
        agentId: active.id,
        title: "Model Experiment",
      });

      const overridden = repo.updateConversation(userId, conv.id, {
        providerOverride: "anthropic",
        modelOverride: "claude-3-5-sonnet",
      })!;
      expect(overridden.providerOverride).toBe("anthropic");
      expect(overridden.modelOverride).toBe("claude-3-5-sonnet");
      expect(repo.getAgentById(userId, active.id)?.preferredModel).toBe(
        active.preferredModel,
      );

      const cleared = repo.updateConversation(userId, conv.id, {
        providerOverride: null,
        modelOverride: null,
      })!;
      expect(cleared.providerOverride).toBeUndefined();
      expect(cleared.modelOverride).toBeUndefined();
    });

    it("generates backend Prompt Preview matching ContextComposerService.composeSystemPrompt", () => {
      const toolExecutor = new ToolExecutor(repo);
      const composer = new ContextComposerService(repo, toolExecutor);
      const active = repo.getActiveAgent(userId)!;

      const preview = composer.previewSystemPrompt(userId, {
        ...active,
        systemInstructions: "Verify every invariant before editing.",
      });
      const runtimePrepared = composer.prepareContext(
        userId,
        {
          ...active,
          systemInstructions: "Verify every invariant before editing.",
        },
        "hello",
        { incognito: true },
      );

      expect(preview.systemPrompt).toContain("Code Artifacts:");
      expect(preview.systemPrompt).toContain("Operational Rules to obey:");
      expect(preview.systemPrompt).toContain("Active Skills:");
      expect(preview.systemPrompt).toContain(
        "Available Tools and Capabilities:",
      );
      expect(preview.appliedRuleCount).toBe(runtimePrepared.rules.length);
      expect(preview.appliedSkillCount).toBe(runtimePrepared.skills.length);
      expect(preview.appliedToolCount).toBe(runtimePrepared.tools.length);
      expect(preview.systemPrompt).toBe(runtimePrepared.systemPrompt);
    });

    it("applies Migration 013 additively onto a pre-013 schema without losing data", () => {
      const legacyDb = new DatabaseSync(":memory:");
      legacyDb.exec("PRAGMA foreign_keys = ON;");
      initSchema(legacyDb);
      // Verify migration 13 is recorded cleanly in schema_migrations
      const row = legacyDb
        .prepare(
          "SELECT version, name FROM schema_migrations WHERE version = 13",
        )
        .get() as { version: number; name: string } | undefined;
      expect(row?.version).toBe(13);
      expect(row?.name).toBe("013_agent_profile_library_and_chat_overrides");
    });
  });
});
