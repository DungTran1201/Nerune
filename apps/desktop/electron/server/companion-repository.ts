import type { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import type {
  AgentAuditEvent,
  AgentConfigVersion,
  AgentGalaxyLayoutMetadata,
  AgentProfile,
  AgentSkillBinding,
  AgentTemplate,
  AgentToolBinding,
  AIProviderId,
  SkillBatchImportItemInput,
  SkillBatchImportResultDTO,
  SkillItem,
  RuleItem,
  ToolItem,
  ModelConnection,
  ModelConfigEntry,
  ModelManagerPreferences,
  ModelParameters,
  MemoryItem,
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
} from "@vrm/platform-contracts";
import {
  DEFAULT_MODEL_PARAMETERS,
  DEFAULT_RESOURCE_SAVER_CONFIG,
  LOCAL_QWEN3_MODELS,
  sanitizeModelParameters,
  sanitizeResourceSaverConfig,
} from "@vrm/shared";
import {
  coerceLegacyCategory,
  computeContentHash,
  normalizeMemoryContent,
} from "./memory/domain.js";
import { AutonomousMemoryEngine } from "./memory/engine/index.js";
import { NeuralMemoryFoundation } from "./memory/services.js";

export interface CreateMemoryInput {
  category: MemoryItem["category"];
  content: string;
  agentId?: string;
  confidence?: number;
}

export class CompanionRepository {
  public readonly neuralMemory: NeuralMemoryFoundation;
  public readonly autonomousMemory: AutonomousMemoryEngine;

  constructor(private db: DatabaseSync) {
    this.neuralMemory = new NeuralMemoryFoundation(db);
    this.autonomousMemory = new AutonomousMemoryEngine(db);
  }

  private hasMigration005Tables(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_claims'",
      )
      .get();
    return Boolean(row);
  }

  // ==========================================
  // AGENTS
  // ==========================================

  private assertOwnedSkillIds(
    userId: string,
    skillIds: readonly string[],
  ): void {
    if (skillIds.length === 0) return;
    const check = this.db.prepare(
      "SELECT id FROM skills WHERE user_id = ? AND id = ?",
    );
    for (const skillId of skillIds) {
      const row = check.get(userId, skillId);
      if (!row) {
        throw new Error(`Skill not found or unauthorized: ${skillId}`);
      }
    }
  }

  private assertOwnedToolIds(userId: string, toolIds: readonly string[]): void {
    if (toolIds.length === 0) return;
    const check = this.db.prepare(
      "SELECT id FROM tools WHERE user_id = ? AND id = ?",
    );
    for (const toolId of toolIds) {
      const row = check.get(userId, toolId);
      if (!row) {
        throw new Error(`Tool not found or unauthorized: ${toolId}`);
      }
    }
  }

  public listAgents(
    userId: string,
    options?: { includeArchived?: boolean },
  ): AgentProfile[] {
    const includeArchived = Boolean(options?.includeArchived);
    const sql = includeArchived
      ? `SELECT id, name, role, description, personality, conversational_style,
                system_instructions, preferred_provider, preferred_model,
                behavior_preferences, is_active, status, archived_at,
                galaxy_layout_json, created_at, updated_at
         FROM agents WHERE user_id = ? ORDER BY created_at ASC`
      : `SELECT id, name, role, description, personality, conversational_style,
                system_instructions, preferred_provider, preferred_model,
                behavior_preferences, is_active, status, archived_at,
                galaxy_layout_json, created_at, updated_at
         FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived'
         ORDER BY created_at ASC`;
    const rows = this.db.prepare(sql).all(userId) as any[];
    return rows.map((r) => this.mapAgentRow(userId, r));
  }

  public getAgentById(userId: string, id: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT id, name, role, description, personality, conversational_style,
                system_instructions, preferred_provider, preferred_model,
                behavior_preferences, is_active, status, archived_at,
                galaxy_layout_json, created_at, updated_at
         FROM agents WHERE user_id = ? AND id = ?`,
      )
      .get(userId, id) as any;

    if (!row) return null;
    return this.mapAgentRow(userId, row);
  }

  public getActiveAgent(userId: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT id, name, role, description, personality, conversational_style,
                system_instructions, preferred_provider, preferred_model,
                behavior_preferences, is_active, status, archived_at,
                galaxy_layout_json, created_at, updated_at
         FROM agents
         WHERE user_id = ? AND is_active = 1 AND COALESCE(status, 'active') != 'archived'
         LIMIT 1`,
      )
      .get(userId) as any;

    if (!row) {
      const first = this.db
        .prepare(
          `SELECT id, name, role, description, personality, conversational_style,
                  system_instructions, preferred_provider, preferred_model,
                  behavior_preferences, is_active, status, archived_at,
                  galaxy_layout_json, created_at, updated_at
           FROM agents
           WHERE user_id = ? AND COALESCE(status, 'active') != 'archived'
           ORDER BY created_at ASC LIMIT 1`,
        )
        .get(userId) as any;
      if (!first) return null;
      return this.mapAgentRow(userId, first);
    }
    return this.mapAgentRow(userId, row);
  }

  public createAgent(
    userId: string,
    data: Partial<AgentProfile>,
  ): AgentProfile {
    const id = data.id || `agent_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const name = data.name?.trim() || "New Companion";
    const role = data.role?.trim() || "Personal Companion";
    const description = data.description || "";
    const personality = data.personality || "";
    const conversationalStyle = data.conversationalStyle || "";
    const systemInstructions = data.systemInstructions || "";
    const preferredProvider = data.preferredProvider || "gemini";
    const preferredModel = data.preferredModel || "gemini-2.5-flash";
    const status = data.status === "archived" ? "archived" : "active";
    const galaxyLayoutJson = data.galaxyLayout
      ? JSON.stringify(data.galaxyLayout)
      : null;
    const behaviorPreferences = JSON.stringify(
      data.behaviorPreferences || {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard",
      },
    );

    const skillIdsToBind = Array.from(
      new Set([
        ...(data.associatedSkillIds || []),
        ...(data.skillBindings?.map((b) => b.skillId) || []),
      ]),
    );
    const toolIdsToBind = Array.from(
      new Set([
        ...(data.associatedToolIds || []),
        ...(data.toolBindings?.map((b) => b.toolId) || []),
      ]),
    );

    this.assertOwnedSkillIds(userId, skillIdsToBind);
    this.assertOwnedToolIds(userId, toolIdsToBind);

    this.db.exec("BEGIN TRANSACTION;");
    try {
      const countRow = this.db
        .prepare(
          "SELECT COUNT(*) as count FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived'",
        )
        .get(userId) as { count: number };
      const isActive = countRow.count === 0 && status === "active" ? 1 : 0;

      this.db
        .prepare(
          `INSERT INTO agents (
            id, user_id, name, role, description, personality, conversational_style,
            system_instructions, preferred_provider, preferred_model,
            behavior_preferences, is_active, status, galaxy_layout_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          userId,
          name,
          role,
          description,
          personality,
          conversationalStyle,
          systemInstructions,
          preferredProvider,
          preferredModel,
          behaviorPreferences,
          isActive,
          status,
          galaxyLayoutJson,
          now,
          now,
        );

      if (skillIdsToBind.length > 0) {
        const bindingBySkill = new Map(
          (data.skillBindings || []).map((b) => [b.skillId, b]),
        );
        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO agent_skills
           (id, agent_id, skill_id, enabled, priority, position, instruction_override, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        skillIdsToBind.forEach((skillId, idx) => {
          const spec = bindingBySkill.get(skillId);
          stmt.run(
            `asb_${crypto.randomUUID()}`,
            id,
            skillId,
            spec?.enabled === false ? 0 : 1,
            spec?.priority ?? idx + 1,
            spec?.position ?? idx,
            spec?.instructionOverride ?? null,
            now,
            now,
          );
        });
      }

      if (toolIdsToBind.length > 0) {
        const bindingByTool = new Map(
          (data.toolBindings || []).map((b) => [b.toolId, b]),
        );
        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO agent_tools
           (id, agent_id, tool_id, enabled, priority, confirmation_policy, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        toolIdsToBind.forEach((toolId, idx) => {
          const spec = bindingByTool.get(toolId);
          stmt.run(
            `atb_${crypto.randomUUID()}`,
            id,
            toolId,
            spec?.enabled === false ? 0 : 1,
            spec?.priority ?? idx + 1,
            spec?.confirmationPolicy === "always" ? "always" : "inherit",
            now,
            now,
          );
        });
      }

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    if (
      data.behaviorPreferences?.memoryRetention !== undefined &&
      this.hasMigration005Tables()
    ) {
      const enabled = data.behaviorPreferences.memoryRetention !== false;
      this.autonomousMemory.policyService.updateAgentPolicy(userId, id, {
        memoryContextEnabled: enabled,
        memoryLearningEnabled: enabled,
      });
    }

    this.recordAgentAuditEvent(
      userId,
      id,
      "agent_created",
      "success",
      `Created agent "${name}" (${role})`,
      { name, role, preferredProvider, preferredModel },
    );

    return this.getAgentById(userId, id)!;
  }

  public updateAgent(
    userId: string,
    id: string,
    partial: Partial<AgentProfile>,
  ): AgentProfile {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }

    const now = new Date().toISOString();
    const name =
      partial.name !== undefined ? partial.name.trim() : existing.name;
    if (!name) {
      throw new Error("Agent name cannot be empty");
    }
    const role =
      partial.role !== undefined
        ? partial.role.trim() || "Personal Companion"
        : existing.role || "Personal Companion";
    const description =
      partial.description !== undefined
        ? partial.description
        : existing.description;
    const personality =
      partial.personality !== undefined
        ? partial.personality
        : existing.personality;
    const conversationalStyle =
      partial.conversationalStyle !== undefined
        ? partial.conversationalStyle
        : existing.conversationalStyle;
    const systemInstructions =
      partial.systemInstructions !== undefined
        ? partial.systemInstructions
        : existing.systemInstructions;
    const preferredProvider =
      partial.preferredProvider !== undefined
        ? partial.preferredProvider
        : existing.preferredProvider;
    const preferredModel =
      partial.preferredModel !== undefined
        ? partial.preferredModel
        : existing.preferredModel;
    const nextStatus =
      partial.status !== undefined
        ? partial.status
        : existing.status || "active";
    const nextGalaxyLayout =
      partial.galaxyLayout !== undefined
        ? JSON.stringify(partial.galaxyLayout)
        : existing.galaxyLayout
          ? JSON.stringify(existing.galaxyLayout)
          : null;
    const behaviorPreferences = JSON.stringify(
      partial.behaviorPreferences !== undefined
        ? partial.behaviorPreferences
        : existing.behaviorPreferences,
    );

    if (partial.associatedSkillIds !== undefined) {
      this.assertOwnedSkillIds(userId, partial.associatedSkillIds);
    }
    if (partial.associatedToolIds !== undefined) {
      this.assertOwnedToolIds(userId, partial.associatedToolIds);
    }

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          `UPDATE agents SET
            name = ?, role = ?, description = ?, personality = ?, conversational_style = ?,
            system_instructions = ?, preferred_provider = ?, preferred_model = ?,
            behavior_preferences = ?, status = ?, galaxy_layout_json = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(
          name,
          role,
          description,
          personality,
          conversationalStyle,
          systemInstructions,
          preferredProvider,
          preferredModel,
          behaviorPreferences,
          nextStatus,
          nextGalaxyLayout,
          now,
          userId,
          id,
        );

      if (partial.associatedSkillIds !== undefined) {
        const existingBindings = new Map(
          (existing.skillBindings || []).map((b) => [b.skillId, b]),
        );
        this.db.prepare("DELETE FROM agent_skills WHERE agent_id = ?").run(id);
        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO agent_skills
           (id, agent_id, skill_id, enabled, priority, position, instruction_override, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        partial.associatedSkillIds.forEach((skillId, idx) => {
          const prev = existingBindings.get(skillId);
          stmt.run(
            prev?.id || `asb_${crypto.randomUUID()}`,
            id,
            skillId,
            prev ? (prev.enabled ? 1 : 0) : 1,
            prev?.priority ?? idx + 1,
            prev?.position ?? idx,
            prev?.instructionOverride ?? null,
            prev?.createdAt || now,
            now,
          );
        });
      }

      if (partial.associatedToolIds !== undefined) {
        const existingBindings = new Map(
          (existing.toolBindings || []).map((b) => [b.toolId, b]),
        );
        this.db.prepare("DELETE FROM agent_tools WHERE agent_id = ?").run(id);
        const stmt = this.db.prepare(
          `INSERT OR IGNORE INTO agent_tools
           (id, agent_id, tool_id, enabled, priority, confirmation_policy, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        partial.associatedToolIds.forEach((toolId, idx) => {
          const prev = existingBindings.get(toolId);
          stmt.run(
            prev?.id || `atb_${crypto.randomUUID()}`,
            id,
            toolId,
            prev ? (prev.enabled ? 1 : 0) : 1,
            prev?.priority ?? idx + 1,
            prev?.confirmationPolicy ?? "inherit",
            prev?.createdAt || now,
            now,
          );
        });
      }

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    if (
      partial.behaviorPreferences?.memoryRetention !== undefined &&
      this.hasMigration005Tables()
    ) {
      const enabled = partial.behaviorPreferences.memoryRetention !== false;
      this.autonomousMemory.policyService.updateAgentPolicy(userId, id, {
        memoryContextEnabled: enabled,
        memoryLearningEnabled: enabled,
      });
    }

    this.recordAgentAuditEvent(
      userId,
      id,
      "agent_config_updated",
      "success",
      `Updated agent "${name}"`,
      { name, role, preferredProvider, preferredModel },
    );

    return this.getAgentById(userId, id)!;
  }

  public deleteAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }

    const activeCountRow = this.db
      .prepare(
        "SELECT COUNT(*) as cnt FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived'",
      )
      .get(userId) as { cnt: number };
    if (
      (existing.status ?? "active") !== "archived" &&
      Number(activeCountRow?.cnt || 0) <= 1
    ) {
      throw new Error("Cannot delete the last active Agent.");
    }

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare("DELETE FROM agents WHERE user_id = ? AND id = ?")
        .run(userId, id);

      const remaining = this.db
        .prepare(
          "SELECT id FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived' ORDER BY created_at ASC LIMIT 1",
        )
        .get(userId) as { id: string } | undefined;
      if (remaining) {
        this.db
          .prepare(
            "UPDATE agents SET is_active = 1 WHERE user_id = ? AND id = ?",
          )
          .run(userId, remaining.id);
      }

      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAgentAuditEvent(
      userId,
      id,
      "agent_deleted",
      "success",
      `Deleted agent "${existing.name}"`,
      { name: existing.name },
    );
  }

  public archiveAgent(userId: string, id: string): AgentProfile {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }
    const activeCountRow = this.db
      .prepare(
        "SELECT COUNT(*) as cnt FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived'",
      )
      .get(userId) as { cnt: number };
    if (
      (existing.status ?? "active") !== "archived" &&
      Number(activeCountRow?.cnt || 0) <= 1
    ) {
      throw new Error("Cannot archive the last active Agent.");
    }
    const now = new Date().toISOString();
    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          "UPDATE agents SET status = 'archived', is_active = 0, archived_at = ?, updated_at = ? WHERE user_id = ? AND id = ?",
        )
        .run(now, now, userId, id);

      const remaining = this.db
        .prepare(
          "SELECT id FROM agents WHERE user_id = ? AND COALESCE(status, 'active') != 'archived' ORDER BY created_at ASC LIMIT 1",
        )
        .get(userId) as { id: string } | undefined;
      if (remaining) {
        this.db
          .prepare(
            "UPDATE agents SET is_active = 1 WHERE user_id = ? AND id = ?",
          )
          .run(userId, remaining.id);
      }
      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAgentAuditEvent(
      userId,
      id,
      "agent_archived",
      "success",
      `Archived agent "${existing.name}"`,
      { name: existing.name },
    );
    return this.getAgentById(userId, id)!;
  }

  public restoreAgent(userId: string, id: string): AgentProfile {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE agents SET status = 'active', archived_at = NULL, updated_at = ? WHERE user_id = ? AND id = ?",
      )
      .run(now, userId, id);
    this.recordAgentAuditEvent(
      userId,
      id,
      "agent_restored",
      "success",
      `Restored agent "${existing.name}"`,
      { name: existing.name },
    );
    return this.getAgentById(userId, id)!;
  }

  public setActiveAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }
    if (existing.status === "archived") {
      throw new Error(`Cannot activate archived agent: ${id}`);
    }

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare("UPDATE agents SET is_active = 0 WHERE user_id = ?")
        .run(userId);
      this.db
        .prepare("UPDATE agents SET is_active = 1 WHERE user_id = ? AND id = ?")
        .run(userId, id);
      this.db.exec("COMMIT;");
    } catch (err) {
      this.db.exec("ROLLBACK;");
      throw err;
    }

    this.recordAgentAuditEvent(
      userId,
      id,
      "active_agent_changed",
      "success",
      `Set active default agent to "${existing.name}"`,
      { name: existing.name },
    );
  }

  public cloneAgent(
    userId: string,
    sourceAgentId: string,
    options?: { name?: string },
  ): AgentProfile {
    const source = this.getAgentById(userId, sourceAgentId);
    if (!source) {
      throw new Error(`Agent not found: ${sourceAgentId}`);
    }

    const clonedName = options?.name?.trim() || `${source.name} (Copy)`;
    const cloned = this.createAgent(userId, {
      name: clonedName,
      role: source.role,
      description: source.description,
      personality: source.personality,
      conversationalStyle: source.conversationalStyle,
      systemInstructions: source.systemInstructions,
      preferredProvider: source.preferredProvider,
      preferredModel: source.preferredModel,
      behaviorPreferences: { ...source.behaviorPreferences },
      associatedSkillIds: source.associatedSkillIds,
      associatedToolIds: source.associatedToolIds,
      skillBindings: source.skillBindings,
      toolBindings: source.toolBindings,
    });

    // Clone agent-specific rules only (never duplicate global rules)
    const sourceRules = this.listRules(userId, sourceAgentId).filter(
      (r) => r.scope === "agent" && r.applicableAgentId === sourceAgentId,
    );
    for (const rule of sourceRules) {
      this.createRule(userId, {
        name: rule.name,
        content: rule.content,
        scope: "agent",
        applicableAgentId: cloned.id,
        priority: rule.priority,
        enabled: rule.enabled,
      });
    }

    return this.getAgentById(userId, cloned.id)!;
  }

  // ==========================================
  // AGENT RESOURCE BINDINGS (TOOLS & SKILLS)
  // ==========================================

  public listAgentSkillBindings(
    userId: string,
    agentId: string,
  ): AgentSkillBinding[] {
    const agent = this.db
      .prepare("SELECT id FROM agents WHERE user_id = ? AND id = ?")
      .get(userId, agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    const rows = this.db
      .prepare(
        `SELECT s.id AS binding_id, s.agent_id, s.skill_id, s.enabled, s.priority,
                s.position, s.instruction_override, s.created_at, s.updated_at
         FROM agent_skills s
         INNER JOIN skills sk ON sk.id = s.skill_id AND sk.user_id = ?
         WHERE s.agent_id = ?
         ORDER BY s.priority ASC, s.position ASC, s.created_at ASC`,
      )
      .all(userId, agentId) as any[];
    return rows.map((r) => ({
      id: r.binding_id || `asb_${agentId}_${r.skill_id}`,
      agentId: r.agent_id,
      skillId: r.skill_id,
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
      priority: Number(r.priority ?? 1),
      position: Number(r.position ?? 0),
      instructionOverride: r.instruction_override || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at || r.created_at,
    }));
  }

  public bindSkillToAgent(
    userId: string,
    agentId: string,
    input: {
      skillId: string;
      enabled?: boolean;
      priority?: number;
      position?: number;
      instructionOverride?: string;
    },
  ): AgentSkillBinding {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const skill = this.getSkillById(userId, input.skillId);
    if (!skill) throw new Error(`Skill not found: ${input.skillId}`);

    const now = new Date().toISOString();
    const existing = this.db
      .prepare(
        "SELECT id, created_at FROM agent_skills WHERE agent_id = ? AND skill_id = ?",
      )
      .get(agentId, input.skillId) as
      { id?: string; created_at?: string } | undefined;

    const bindingId = existing?.id || `asb_${crypto.randomUUID()}`;
    const enabled = input.enabled === false ? 0 : 1;
    const priority = Number.isFinite(input.priority)
      ? Math.max(1, Math.floor(input.priority!))
      : 1;
    const position = Number.isFinite(input.position)
      ? Math.max(0, Math.floor(input.position!))
      : 0;
    const override = input.instructionOverride?.trim() || null;

    if (existing) {
      this.db
        .prepare(
          `UPDATE agent_skills
           SET id = COALESCE(id, ?), enabled = ?, priority = ?, position = ?,
               instruction_override = ?, updated_at = ?
           WHERE agent_id = ? AND skill_id = ?`,
        )
        .run(
          bindingId,
          enabled,
          priority,
          position,
          override,
          now,
          agentId,
          input.skillId,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO agent_skills
           (id, agent_id, skill_id, enabled, priority, position, instruction_override, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          bindingId,
          agentId,
          input.skillId,
          enabled,
          priority,
          position,
          override,
          now,
          now,
        );
    }

    this.recordAgentAuditEvent(
      userId,
      agentId,
      "skill_assigned",
      "success",
      `Assigned skill "${skill.name}" to "${agent.name}"`,
      { skillId: skill.id, skillName: skill.name, enabled: Boolean(enabled) },
    );

    return this.listAgentSkillBindings(userId, agentId).find(
      (b) => b.skillId === input.skillId,
    )!;
  }

  public updateAgentSkillBinding(
    userId: string,
    agentId: string,
    skillId: string,
    patch: {
      enabled?: boolean;
      priority?: number;
      position?: number;
      instructionOverride?: string | null;
    },
  ): AgentSkillBinding {
    const bindings = this.listAgentSkillBindings(userId, agentId);
    const existing = bindings.find((b) => b.skillId === skillId);
    if (!existing) {
      throw new Error(`Skill binding not found: ${agentId} -> ${skillId}`);
    }

    const now = new Date().toISOString();
    const enabled =
      patch.enabled !== undefined
        ? patch.enabled
          ? 1
          : 0
        : existing.enabled
          ? 1
          : 0;
    const priority =
      patch.priority !== undefined ? patch.priority : existing.priority;
    const position =
      patch.position !== undefined ? patch.position : existing.position;
    const instructionOverride =
      patch.instructionOverride !== undefined
        ? patch.instructionOverride?.trim() || null
        : (existing.instructionOverride ?? null);

    this.db
      .prepare(
        `UPDATE agent_skills
         SET enabled = ?, priority = ?, position = ?, instruction_override = ?, updated_at = ?
         WHERE agent_id = ? AND skill_id = ?`,
      )
      .run(
        enabled,
        priority,
        position,
        instructionOverride,
        now,
        agentId,
        skillId,
      );

    this.recordAgentAuditEvent(
      userId,
      agentId,
      "skill_binding_updated",
      "success",
      `Updated skill binding ${skillId} (enabled=${Boolean(enabled)})`,
      { skillId, enabled: Boolean(enabled), priority, position },
    );

    return this.listAgentSkillBindings(userId, agentId).find(
      (b) => b.skillId === skillId,
    )!;
  }

  public unbindSkillFromAgent(
    userId: string,
    agentId: string,
    skillId: string,
  ): boolean {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const res = this.db
      .prepare("DELETE FROM agent_skills WHERE agent_id = ? AND skill_id = ?")
      .run(agentId, skillId);
    const removed = Number(res.changes || 0) > 0;
    if (removed) {
      this.recordAgentAuditEvent(
        userId,
        agentId,
        "skill_unassigned",
        "success",
        `Unassigned skill ${skillId} from "${agent.name}"`,
        { skillId },
      );
    }
    return removed;
  }

  public listAgentToolBindings(
    userId: string,
    agentId: string,
  ): AgentToolBinding[] {
    const agent = this.db
      .prepare("SELECT id FROM agents WHERE user_id = ? AND id = ?")
      .get(userId, agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    const rows = this.db
      .prepare(
        `SELECT t.id AS binding_id, t.agent_id, t.tool_id, t.enabled, t.priority,
                t.confirmation_policy, t.created_at, t.updated_at
         FROM agent_tools t
         INNER JOIN tools tl ON tl.id = t.tool_id AND tl.user_id = ?
         WHERE t.agent_id = ?
         ORDER BY t.priority ASC, t.created_at ASC`,
      )
      .all(userId, agentId) as any[];
    return rows.map((r) => ({
      id: r.binding_id || `atb_${agentId}_${r.tool_id}`,
      agentId: r.agent_id,
      toolId: r.tool_id,
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
      priority: Number(r.priority ?? 1),
      confirmationPolicy:
        r.confirmation_policy === "always" ? "always" : "inherit",
      createdAt: r.created_at,
      updatedAt: r.updated_at || r.created_at,
    }));
  }

  public bindToolToAgent(
    userId: string,
    agentId: string,
    input: {
      toolId: string;
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): AgentToolBinding {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const tool = this.getToolById(userId, input.toolId);
    if (!tool) throw new Error(`Tool not found: ${input.toolId}`);

    const now = new Date().toISOString();
    const existing = this.db
      .prepare(
        "SELECT id, created_at FROM agent_tools WHERE agent_id = ? AND tool_id = ?",
      )
      .get(agentId, input.toolId) as
      { id?: string; created_at?: string } | undefined;

    const bindingId = existing?.id || `atb_${crypto.randomUUID()}`;
    const enabled = input.enabled === false ? 0 : 1;
    const priority = Number.isFinite(input.priority)
      ? Math.max(1, Math.floor(input.priority!))
      : 1;
    const policy = input.confirmationPolicy === "always" ? "always" : "inherit";

    if (existing) {
      this.db
        .prepare(
          `UPDATE agent_tools
           SET id = COALESCE(id, ?), enabled = ?, priority = ?, confirmation_policy = ?, updated_at = ?
           WHERE agent_id = ? AND tool_id = ?`,
        )
        .run(bindingId, enabled, priority, policy, now, agentId, input.toolId);
    } else {
      this.db
        .prepare(
          `INSERT INTO agent_tools
           (id, agent_id, tool_id, enabled, priority, confirmation_policy, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          bindingId,
          agentId,
          input.toolId,
          enabled,
          priority,
          policy,
          now,
          now,
        );
    }

    this.recordAgentAuditEvent(
      userId,
      agentId,
      "tool_assigned",
      "success",
      `Assigned tool "${tool.name}" to "${agent.name}"`,
      { toolId: tool.id, toolName: tool.name, enabled: Boolean(enabled) },
    );

    return this.listAgentToolBindings(userId, agentId).find(
      (b) => b.toolId === input.toolId,
    )!;
  }

  public updateAgentToolBinding(
    userId: string,
    agentId: string,
    toolId: string,
    patch: {
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): AgentToolBinding {
    const bindings = this.listAgentToolBindings(userId, agentId);
    const existing = bindings.find((b) => b.toolId === toolId);
    if (!existing) {
      throw new Error(`Tool binding not found: ${agentId} -> ${toolId}`);
    }

    const now = new Date().toISOString();
    const enabled =
      patch.enabled !== undefined
        ? patch.enabled
          ? 1
          : 0
        : existing.enabled
          ? 1
          : 0;
    const priority =
      patch.priority !== undefined ? patch.priority : existing.priority;
    const policy =
      patch.confirmationPolicy !== undefined
        ? patch.confirmationPolicy
        : existing.confirmationPolicy;

    this.db
      .prepare(
        `UPDATE agent_tools
         SET enabled = ?, priority = ?, confirmation_policy = ?, updated_at = ?
         WHERE agent_id = ? AND tool_id = ?`,
      )
      .run(enabled, priority, policy, now, agentId, toolId);

    this.recordAgentAuditEvent(
      userId,
      agentId,
      enabled ? "tool_enabled" : "tool_disabled",
      "success",
      `Updated tool binding ${toolId} (enabled=${Boolean(enabled)})`,
      { toolId, enabled: Boolean(enabled), confirmationPolicy: policy },
    );

    return this.listAgentToolBindings(userId, agentId).find(
      (b) => b.toolId === toolId,
    )!;
  }

  public unbindToolFromAgent(
    userId: string,
    agentId: string,
    toolId: string,
  ): boolean {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const res = this.db
      .prepare("DELETE FROM agent_tools WHERE agent_id = ? AND tool_id = ?")
      .run(agentId, toolId);
    const removed = Number(res.changes || 0) > 0;
    if (removed) {
      this.recordAgentAuditEvent(
        userId,
        agentId,
        "tool_unassigned",
        "success",
        `Unassigned tool ${toolId} from "${agent.name}"`,
        { toolId },
      );
    }
    return removed;
  }

  private mapAgentRow(userId: string, row: any): AgentProfile {
    const skillBindings = this.listAgentSkillBindings(userId, row.id);
    const toolBindings = this.listAgentToolBindings(userId, row.id);
    const ruleRows = this.db
      .prepare(
        "SELECT id FROM rules WHERE user_id = ? AND applicable_agent_id = ? AND scope = 'agent'",
      )
      .all(userId, row.id) as { id: string }[];

    let behaviorPreferences: AgentProfile["behaviorPreferences"] = {
      proactiveEngagement: true,
      memoryRetention: true,
      expressiveness: "standard",
    };
    try {
      if (row.behavior_preferences) {
        behaviorPreferences = {
          ...behaviorPreferences,
          ...JSON.parse(row.behavior_preferences),
        };
      }
    } catch {
      // fallback
    }

    let galaxyLayout: AgentGalaxyLayoutMetadata | undefined;
    try {
      if (row.galaxy_layout_json) {
        galaxyLayout = JSON.parse(row.galaxy_layout_json);
      }
    } catch {
      // ignore malformed layout
    }

    return {
      id: row.id,
      name: row.name,
      role: row.role || "Personal Companion",
      description: row.description,
      personality: row.personality,
      conversationalStyle: row.conversational_style,
      systemInstructions: row.system_instructions,
      preferredProvider: row.preferred_provider,
      preferredModel: row.preferred_model,
      associatedSkillIds: skillBindings.map((s) => s.skillId),
      associatedRuleIds: ruleRows.map((r) => r.id),
      associatedToolIds: toolBindings.map((t) => t.toolId),
      skillBindings,
      toolBindings,
      behaviorPreferences,
      status: row.status === "archived" ? "archived" : "active",
      isActive: Boolean(row.is_active),
      archivedAt: row.archived_at ?? null,
      ...(galaxyLayout ? { galaxyLayout } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ==========================================
  // SKILLS
  // ==========================================

  private mapSkillRow(r: any): SkillItem {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      content: r.content,
      enabled: Boolean(r.enabled),
      source: (r.source || "user") as SkillItem["source"],
      version: r.version || "1.0.0",
      pluginId: r.plugin_id || undefined,
      pluginName: r.plugin_name || undefined,
      sourcePath: r.source_path || undefined,
      globalLibraryStatus:
        r.global_status === "archived" ? "archived" : "active",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public listSkills(userId: string): SkillItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, category, content, enabled,
                source, version, plugin_id, plugin_name, source_path,
                global_status, created_at, updated_at
         FROM skills WHERE user_id = ? ORDER BY created_at ASC`,
      )
      .all(userId) as any[];

    return rows.map((r) => this.mapSkillRow(r));
  }

  public getSkillById(userId: string, id: string): SkillItem | null {
    const r = this.db
      .prepare(
        `SELECT id, name, description, category, content, enabled,
                source, version, plugin_id, plugin_name, source_path,
                global_status, created_at, updated_at
         FROM skills WHERE user_id = ? AND id = ?`,
      )
      .get(userId, id) as any;

    if (!r) return null;
    return this.mapSkillRow(r);
  }

  public createSkill(
    userId: string,
    data: Omit<SkillItem, "id"> & { id?: string },
  ): SkillItem {
    const id = data.id || `skill_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const name = data.name.trim();
    if (!name) throw new Error("Skill name cannot be empty");
    if (!data.content) throw new Error("Skill content cannot be empty");

    this.db
      .prepare(
        `INSERT INTO skills (
           id, user_id, name, description, category, content, enabled,
           source, version, plugin_id, plugin_name, source_path,
           global_status, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        data.description || "",
        data.category || "General",
        data.content,
        data.enabled !== false ? 1 : 0,
        data.source || "user",
        data.version || "1.0.0",
        data.pluginId || null,
        data.pluginName || null,
        data.sourcePath || null,
        data.globalLibraryStatus || "active",
        now,
        now,
      );

    return this.getSkillById(userId, id)!;
  }

  public updateSkill(
    userId: string,
    id: string,
    partial: Partial<SkillItem>,
  ): SkillItem {
    const existing = this.getSkillById(userId, id);
    if (!existing) throw new Error(`Skill not found: ${id}`);

    const now = new Date().toISOString();
    const name =
      partial.name !== undefined ? partial.name.trim() : existing.name;
    if (!name) throw new Error("Skill name cannot be empty");
    const description =
      partial.description !== undefined
        ? partial.description
        : existing.description;
    const category =
      partial.category !== undefined ? partial.category : existing.category;
    const content =
      partial.content !== undefined ? partial.content : existing.content;
    if (!content) throw new Error("Skill content cannot be empty");
    const enabled =
      partial.enabled !== undefined
        ? partial.enabled
          ? 1
          : 0
        : existing.enabled
          ? 1
          : 0;
    const source = partial.source ?? existing.source ?? "user";
    const version = partial.version ?? existing.version ?? "1.0.0";
    const pluginId =
      partial.pluginId !== undefined
        ? partial.pluginId || null
        : existing.pluginId || null;
    const pluginName =
      partial.pluginName !== undefined
        ? partial.pluginName || null
        : existing.pluginName || null;
    const sourcePath =
      partial.sourcePath !== undefined
        ? partial.sourcePath || null
        : existing.sourcePath || null;
    const globalStatus =
      partial.globalLibraryStatus ?? existing.globalLibraryStatus ?? "active";

    this.db
      .prepare(
        `UPDATE skills
         SET name = ?, description = ?, category = ?, content = ?, enabled = ?,
             source = ?, version = ?, plugin_id = ?, plugin_name = ?, source_path = ?,
             global_status = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        name,
        description,
        category,
        content,
        enabled,
        source,
        version,
        pluginId,
        pluginName,
        sourcePath,
        globalStatus,
        now,
        userId,
        id,
      );

    return this.getSkillById(userId, id)!;
  }

  public importSkillsBatch(
    userId: string,
    agentId: string,
    items: readonly SkillBatchImportItemInput[],
  ): SkillBatchImportResultDTO {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error("Skill import batch cannot be empty");
    }
    if (items.length > 50) {
      throw new Error("Batch exceeds maximum limit of 50 skills");
    }

    const existingSkills = this.listSkills(userId);
    const touchedSkills = new Map<string, SkillItem>();
    const createdOrUpdatedBindings: AgentSkillBinding[] = [];
    let createdCount = 0;
    let updatedCount = 0;
    let boundCount = 0;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const raw of items) {
        const name = String(raw.name || "")
          .trim()
          .slice(0, 120);
        const content = String(raw.content || "")
          .trim()
          .slice(0, 24_000);
        if (!name) throw new Error("Skill name cannot be empty");
        if (!content)
          throw new Error(`Skill content cannot be empty (${name})`);

        const source = raw.source || (raw.pluginId ? "plugin" : "imported");
        const pluginId = raw.pluginId?.trim() || undefined;
        const pluginName = raw.pluginName?.trim() || undefined;
        const sourcePath = raw.sourcePath?.trim() || undefined;
        const lowerName = name.toLowerCase();

        const existingMatch = existingSkills.find((s) => {
          if (s.name.trim().toLowerCase() !== lowerName) return false;
          if (pluginId) return s.pluginId === pluginId;
          return (
            !s.pluginId && (s.source === source || s.source === "imported")
          );
        });

        let savedSkill: SkillItem;
        if (existingMatch) {
          savedSkill = this.updateSkill(userId, existingMatch.id, {
            description:
              raw.description !== undefined
                ? String(raw.description).slice(0, 240)
                : existingMatch.description,
            category:
              raw.category !== undefined
                ? String(raw.category).slice(0, 64) || "General"
                : existingMatch.category,
            content,
            source,
            version: raw.version || existingMatch.version || "1.0.0",
            pluginId,
            pluginName,
            sourcePath,
          });
          updatedCount += 1;
        } else {
          savedSkill = this.createSkill(userId, {
            name,
            description: String(raw.description || "").slice(0, 240),
            category:
              String(raw.category || "Imported").slice(0, 64) || "Imported",
            content,
            enabled: true,
            source,
            version: String(raw.version || "1.0.0").slice(0, 32),
            pluginId,
            pluginName,
            sourcePath,
          });
          existingSkills.push(savedSkill);
          createdCount += 1;
        }

        touchedSkills.set(savedSkill.id, savedSkill);
        const binding = this.bindSkillToAgent(userId, agentId, {
          skillId: savedSkill.id,
          enabled: raw.enabledForAgent !== false,
        });
        createdOrUpdatedBindings.push(binding);
        boundCount += 1;
      }

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.recordAgentAuditEvent(
      userId,
      agentId,
      "skill_batch_imported",
      "success",
      `Imported/linked ${boundCount} skill(s) to "${agent.name}"`,
      {
        createdCount,
        updatedCount,
        boundCount,
        skillNames: Array.from(touchedSkills.values()).map((s) => s.name),
      },
    );

    return {
      skills: Array.from(touchedSkills.values()),
      bindings: createdOrUpdatedBindings,
      agent: this.getAgentById(userId, agentId)!,
      createdCount,
      updatedCount,
      boundCount,
    };
  }

  public deleteSkill(userId: string, id: string): void {
    const existing = this.getSkillById(userId, id);
    if (!existing) throw new Error(`Skill not found: ${id}`);

    this.db
      .prepare("DELETE FROM skills WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  // ==========================================
  // RULES
  // ==========================================

  public listRules(userId: string, agentId?: string): RuleItem[] {
    let query =
      "SELECT id, name, content, scope, applicable_agent_id, priority, enabled, created_at, updated_at FROM rules WHERE user_id = ?";
    const params: any[] = [userId];

    if (agentId) {
      query += " AND (scope = 'global' OR applicable_agent_id = ?)";
      params.push(agentId);
    }
    query +=
      " ORDER BY priority ASC, CASE WHEN scope = 'global' THEN 0 ELSE 1 END ASC, created_at ASC, id ASC";

    const rows = this.db.prepare(query).all(...params) as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      content: r.content,
      scope: r.scope,
      applicableAgentId: r.applicable_agent_id || undefined,
      priority: r.priority,
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public getRuleById(userId: string, id: string): RuleItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, content, scope, applicable_agent_id, priority, enabled, created_at, updated_at FROM rules WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;

    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      content: r.content,
      scope: r.scope,
      applicableAgentId: r.applicable_agent_id || undefined,
      priority: r.priority,
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public createRule(
    userId: string,
    data: Omit<RuleItem, "id"> & { id?: string },
  ): RuleItem {
    const id = data.id || `rule_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const name = data.name.trim();
    if (!name) throw new Error("Rule name cannot be empty");
    if (!data.content) throw new Error("Rule content cannot be empty");

    const scope = data.scope === "agent" ? "agent" : "global";
    const applicableAgentId =
      scope === "agent" ? data.applicableAgentId || null : null;
    if (scope === "agent" && applicableAgentId) {
      const owner = this.db
        .prepare("SELECT id FROM agents WHERE user_id = ? AND id = ?")
        .get(userId, applicableAgentId);
      if (!owner) {
        throw new Error(
          `Applicable agent not found or unauthorized: ${applicableAgentId}`,
        );
      }
    }

    this.db
      .prepare(
        `INSERT INTO rules (id, user_id, name, content, scope, applicable_agent_id, priority, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        data.content,
        scope,
        applicableAgentId,
        data.priority || 1,
        data.enabled !== false ? 1 : 0,
        now,
        now,
      );

    this.recordAgentAuditEvent(
      userId,
      applicableAgentId,
      "rule_created",
      "success",
      `Created ${scope} rule "${name}"`,
      { ruleId: id, scope, priority: data.priority || 1 },
    );

    return this.getRuleById(userId, id)!;
  }

  public updateRule(
    userId: string,
    id: string,
    partial: Partial<RuleItem>,
  ): RuleItem {
    const existing = this.getRuleById(userId, id);
    if (!existing) throw new Error(`Rule not found: ${id}`);

    const now = new Date().toISOString();
    const name =
      partial.name !== undefined ? partial.name.trim() : existing.name;
    if (!name) throw new Error("Rule name cannot be empty");
    const content =
      partial.content !== undefined ? partial.content : existing.content;
    if (!content) throw new Error("Rule content cannot be empty");
    const scope = partial.scope !== undefined ? partial.scope : existing.scope;
    const rawApplicableAgentId =
      partial.applicableAgentId !== undefined
        ? partial.applicableAgentId || null
        : existing.applicableAgentId || null;
    const applicableAgentId = scope === "global" ? null : rawApplicableAgentId;

    if (scope === "agent" && applicableAgentId) {
      const owner = this.db
        .prepare("SELECT id FROM agents WHERE user_id = ? AND id = ?")
        .get(userId, applicableAgentId);
      if (!owner) {
        throw new Error(
          `Applicable agent not found or unauthorized: ${applicableAgentId}`,
        );
      }
    }

    const priority =
      partial.priority !== undefined ? partial.priority : existing.priority;
    const enabled =
      partial.enabled !== undefined
        ? partial.enabled
          ? 1
          : 0
        : existing.enabled
          ? 1
          : 0;

    this.db
      .prepare(
        `UPDATE rules SET name = ?, content = ?, scope = ?, applicable_agent_id = ?, priority = ?, enabled = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        name,
        content,
        scope,
        applicableAgentId,
        priority,
        enabled,
        now,
        userId,
        id,
      );

    this.recordAgentAuditEvent(
      userId,
      applicableAgentId,
      "rule_updated",
      "success",
      `Updated ${scope} rule "${name}"`,
      { ruleId: id, scope, priority, enabled: Boolean(enabled) },
    );

    return this.getRuleById(userId, id)!;
  }

  public deleteRule(userId: string, id: string): void {
    const existing = this.getRuleById(userId, id);
    if (!existing) throw new Error(`Rule not found: ${id}`);

    this.db
      .prepare("DELETE FROM rules WHERE user_id = ? AND id = ?")
      .run(userId, id);

    this.recordAgentAuditEvent(
      userId,
      existing.applicableAgentId ?? null,
      "rule_deleted",
      "success",
      `Deleted rule "${existing.name}"`,
      { ruleId: id, scope: existing.scope },
    );
  }

  // ==========================================
  // TOOLS
  // ==========================================

  public listTools(userId: string): ToolItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, description, category, permission_level, requires_confirmation,
                enabled, status, execution_source, source_type, created_at, updated_at
         FROM tools WHERE user_id = ? ORDER BY created_at ASC`,
      )
      .all(userId) as any[];

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      permissionLevel: r.permission_level,
      requiresConfirmation: Boolean(r.requires_confirmation),
      enabled: Boolean(r.enabled),
      status: r.status,
      executionSource: r.execution_source || "f08-companion",
      sourceType: r.source_type || "builtin",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public getToolById(userId: string, id: string): ToolItem | null {
    const r = this.db
      .prepare(
        `SELECT id, name, description, category, permission_level, requires_confirmation,
                enabled, status, execution_source, source_type, created_at, updated_at
         FROM tools WHERE user_id = ? AND id = ?`,
      )
      .get(userId, id) as any;

    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      permissionLevel: r.permission_level,
      requiresConfirmation: Boolean(r.requires_confirmation),
      enabled: Boolean(r.enabled),
      status: r.status,
      executionSource: r.execution_source || "f08-companion",
      sourceType: r.source_type || "builtin",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public createTool(
    userId: string,
    data: Omit<ToolItem, "id"> & { id?: string },
  ): ToolItem {
    const id = data.id || `tool_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const name = data.name.trim();
    if (!name) throw new Error("Tool name cannot be empty");

    this.db
      .prepare(
        `INSERT INTO tools (id, user_id, name, description, category, permission_level, requires_confirmation, enabled, status, execution_source, source_type, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        data.description || "",
        data.category || "General",
        data.permissionLevel || "read-only",
        data.requiresConfirmation ? 1 : 0,
        data.enabled !== false ? 1 : 0,
        data.status || "ready",
        data.executionSource || "f08-companion",
        data.sourceType || "builtin",
        now,
        now,
      );

    return this.getToolById(userId, id)!;
  }

  public updateTool(
    userId: string,
    id: string,
    partial: Partial<ToolItem>,
  ): ToolItem {
    const existing = this.getToolById(userId, id);
    if (!existing) throw new Error(`Tool not found: ${id}`);

    const now = new Date().toISOString();
    const name =
      partial.name !== undefined ? partial.name.trim() : existing.name;
    const description =
      partial.description !== undefined
        ? partial.description
        : existing.description;
    const category =
      partial.category !== undefined ? partial.category : existing.category;
    const permissionLevel =
      partial.permissionLevel !== undefined
        ? partial.permissionLevel
        : existing.permissionLevel;
    const requiresConfirmation =
      partial.requiresConfirmation !== undefined
        ? partial.requiresConfirmation
          ? 1
          : 0
        : existing.requiresConfirmation
          ? 1
          : 0;
    const enabled =
      partial.enabled !== undefined
        ? partial.enabled
          ? 1
          : 0
        : existing.enabled
          ? 1
          : 0;
    const status =
      partial.status !== undefined ? partial.status : existing.status;

    this.db
      .prepare(
        `UPDATE tools SET name = ?, description = ?, category = ?, permission_level = ?, requires_confirmation = ?, enabled = ?, status = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        name,
        description,
        category,
        permissionLevel,
        requiresConfirmation,
        enabled,
        status,
        now,
        userId,
        id,
      );

    return this.getToolById(userId, id)!;
  }

  public deleteTool(userId: string, id: string): void {
    const existing = this.getToolById(userId, id);
    if (!existing) throw new Error(`Tool not found: ${id}`);

    this.db
      .prepare("DELETE FROM tools WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  // ==========================================
  // AGENT VERSIONING, TEMPLATES & AUDIT
  // ==========================================

  public listAgentConfigVersions(
    userId: string,
    agentId: string,
  ): AgentConfigVersion[] {
    const rows = this.db
      .prepare(
        `SELECT id, agent_id, version_number, label, snapshot_json, created_by, created_at
         FROM agent_config_versions
         WHERE user_id = ? AND agent_id = ?
         ORDER BY version_number DESC`,
      )
      .all(userId, agentId) as any[];
    return rows.map((r) => ({
      id: r.id,
      agentId: r.agent_id,
      versionNumber: Number(r.version_number),
      label: r.label,
      snapshotJson: r.snapshot_json,
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
  }

  public saveAgentConfigVersion(
    userId: string,
    agentId: string,
    label = "Manual Snapshot",
    createdBy = "user",
  ): AgentConfigVersion {
    const agent = this.getAgentById(userId, agentId);
    if (!agent) throw new Error(`Agent not found: ${agentId}`);
    const rules = this.listRules(userId, agentId).filter(
      (r) => r.scope === "agent" && r.applicableAgentId === agentId,
    );
    const maxRow = this.db
      .prepare(
        "SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM agent_config_versions WHERE user_id = ? AND agent_id = ?",
      )
      .get(userId, agentId) as { max_ver: number };
    const versionNumber = Number(maxRow?.max_ver || 0) + 1;
    const id = `acv_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const snapshot = {
      agent: {
        name: agent.name,
        role: agent.role || "Personal Companion",
        description: agent.description,
        personality: agent.personality,
        conversationalStyle: agent.conversationalStyle,
        systemInstructions: agent.systemInstructions,
        preferredProvider: agent.preferredProvider,
        preferredModel: agent.preferredModel,
        behaviorPreferences: agent.behaviorPreferences,
      },
      skillBindings: agent.skillBindings || [],
      toolBindings: agent.toolBindings || [],
      agentRuleIds: rules.map((r) => r.id),
    };

    this.db
      .prepare(
        `INSERT INTO agent_config_versions (id, user_id, agent_id, version_number, label, snapshot_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        agentId,
        versionNumber,
        label.trim() || `v${versionNumber}`,
        JSON.stringify(snapshot),
        createdBy,
        now,
      );

    return {
      id,
      agentId,
      versionNumber,
      label: label.trim() || `v${versionNumber}`,
      snapshotJson: JSON.stringify(snapshot),
      createdBy,
      createdAt: now,
    };
  }

  public restoreAgentConfigVersion(
    userId: string,
    agentId: string,
    versionId: string,
  ): AgentProfile {
    const row = this.db
      .prepare(
        "SELECT snapshot_json, version_number FROM agent_config_versions WHERE user_id = ? AND agent_id = ? AND id = ?",
      )
      .get(userId, agentId, versionId) as
      { snapshot_json: string; version_number: number } | undefined;
    if (!row) throw new Error(`Configuration version not found: ${versionId}`);

    const parsed = JSON.parse(row.snapshot_json) as {
      agent: Partial<AgentProfile>;
      skillBindings?: AgentSkillBinding[];
      toolBindings?: AgentToolBinding[];
    };

    const existingSkillIds = new Set(this.listSkills(userId).map((s) => s.id));
    const existingToolIds = new Set(this.listTools(userId).map((t) => t.id));

    const validSkills = (parsed.skillBindings || []).filter((b) =>
      existingSkillIds.has(b.skillId),
    );
    const validTools = (parsed.toolBindings || []).filter((b) =>
      existingToolIds.has(b.toolId),
    );

    this.saveAgentConfigVersion(
      userId,
      agentId,
      `Pre-restore backup (before v${row.version_number})`,
      "system",
    );

    const updated = this.updateAgent(userId, agentId, {
      ...parsed.agent,
      associatedSkillIds: validSkills.map((b) => b.skillId),
      associatedToolIds: validTools.map((b) => b.toolId),
    });

    for (const sb of validSkills) {
      this.updateAgentSkillBinding(userId, agentId, sb.skillId, {
        enabled: sb.enabled,
        priority: sb.priority,
        position: sb.position,
        instructionOverride: sb.instructionOverride ?? null,
      });
    }
    for (const tb of validTools) {
      this.updateAgentToolBinding(userId, agentId, tb.toolId, {
        enabled: tb.enabled,
        priority: tb.priority,
        confirmationPolicy: tb.confirmationPolicy,
      });
    }

    this.recordAgentAuditEvent(
      userId,
      agentId,
      "agent_version_restored",
      "success",
      `Restored agent configuration to v${row.version_number}`,
      { versionId, versionNumber: row.version_number },
    );

    return this.getAgentById(userId, updated.id)!;
  }

  public listAgentTemplates(userId: string): AgentTemplate[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, role, description, personality, conversational_style,
                system_instructions, preferred_provider, preferred_model,
                behavior_preferences, skill_ids_json, tool_ids_json, rule_ids_json,
                created_at, updated_at
         FROM agent_templates WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .all(userId) as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      role: r.role,
      description: r.description,
      personality: r.personality,
      conversationalStyle: r.conversational_style,
      systemInstructions: r.system_instructions,
      preferredProvider: r.preferred_provider,
      preferredModel: r.preferred_model,
      behaviorPreferences: JSON.parse(r.behavior_preferences || "{}"),
      skillIds: JSON.parse(r.skill_ids_json || "[]"),
      toolIds: JSON.parse(r.tool_ids_json || "[]"),
      ruleIds: JSON.parse(r.rule_ids_json || "[]"),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public createAgentTemplate(
    userId: string,
    input: Omit<AgentTemplate, "id" | "createdAt" | "updatedAt">,
  ): AgentTemplate {
    const id = `tpl_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const name = input.name.trim();
    if (!name) throw new Error("Template name cannot be empty");

    this.db
      .prepare(
        `INSERT INTO agent_templates (
          id, user_id, name, role, description, personality, conversational_style,
          system_instructions, preferred_provider, preferred_model, behavior_preferences,
          skill_ids_json, tool_ids_json, rule_ids_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        input.role?.trim() || "Personal Companion",
        input.description || "",
        input.personality || "",
        input.conversationalStyle || "",
        input.systemInstructions || "",
        input.preferredProvider || "gemini",
        input.preferredModel || "gemini-2.5-flash",
        JSON.stringify(
          input.behaviorPreferences || {
            proactiveEngagement: true,
            memoryRetention: true,
            expressiveness: "standard",
          },
        ),
        JSON.stringify(input.skillIds || []),
        JSON.stringify(input.toolIds || []),
        JSON.stringify(input.ruleIds || []),
        now,
        now,
      );

    return this.listAgentTemplates(userId).find((t) => t.id === id)!;
  }

  public deleteAgentTemplate(userId: string, templateId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM agent_templates WHERE user_id = ? AND id = ?")
      .run(userId, templateId);
    return Number(res.changes || 0) > 0;
  }

  public recordAgentAuditEvent(
    userId: string | null,
    agentId: string | null | undefined,
    eventType: string,
    status: "success" | "failure" | "warning",
    summary: string,
    metadata: Record<string, unknown> = {},
  ): void {
    try {
      const safeMeta = {
        ...metadata,
        ...(agentId ? { agentId } : {}),
        summary,
      };
      this.db
        .prepare(
          `INSERT INTO audit_logs (id, user_id, event_type, status, ip_subnet, user_agent_summary, metadata, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `aud_${crypto.randomUUID()}`,
          userId,
          eventType,
          status,
          "127.0.0.1/32",
          "agent-galaxy-control-plane",
          JSON.stringify(safeMeta),
          new Date().toISOString(),
        );
    } catch {
      // Do not fail primary persistence if audit_logs is absent in stripped test DBs
    }
  }

  public listAgentAuditEvents(
    userId: string,
    agentId?: string,
    limit = 40,
  ): AgentAuditEvent[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, event_type, status, metadata, created_at
         FROM audit_logs
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(userId, Math.max(1, Math.min(200, limit * 3))) as any[];

    const mapped: AgentAuditEvent[] = [];
    for (const r of rows) {
      let meta: Record<string, unknown> = {};
      try {
        meta = JSON.parse(r.metadata || "{}");
      } catch {
        meta = {};
      }
      const evAgentId =
        typeof meta.agentId === "string" ? meta.agentId : undefined;
      if (agentId && evAgentId !== agentId) continue;
      mapped.push({
        id: r.id,
        userId: r.user_id,
        agentId: evAgentId ?? null,
        eventType: r.event_type,
        status: r.status,
        summary: typeof meta.summary === "string" ? meta.summary : r.event_type,
        metadata: meta,
        createdAt: r.created_at,
      });
      if (mapped.length >= limit) break;
    }
    return mapped;
  }

  // ==========================================
  // MEMORIES
  // ==========================================

  public listMemories(
    userId: string,
    options: {
      agentId?: string;
      category?: string;
      query?: string;
      limit?: number;
    } = {},
  ): MemoryItem[] {
    let sql =
      "SELECT id, category, content, confidence, last_recalled_at, created_at, agent_id FROM memories WHERE user_id = ?";
    const params: any[] = [userId];

    if (options.agentId) {
      sql += " AND (agent_id IS NULL OR agent_id = ?)";
      params.push(options.agentId);
    }
    if (options.category) {
      sql += " AND category = ?";
      params.push(options.category);
    }
    if (options.query) {
      sql += " AND content LIKE ?";
      params.push(`%${options.query}%`);
    }

    sql += " ORDER BY created_at DESC";
    if (options.limit && options.limit > 0) {
      sql += " LIMIT ?";
      params.push(options.limit);
    }

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      content: r.content,
      confidence: r.confidence,
      lastRecalledAt: r.last_recalled_at || undefined,
      createdAt: r.created_at,
      agentId: r.agent_id || undefined,
    }));
  }

  public getMemoryById(userId: string, id: string): MemoryItem | null {
    const r = this.db
      .prepare(
        "SELECT id, category, content, confidence, last_recalled_at, created_at, agent_id FROM memories WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;

    if (!r) return null;
    return {
      id: r.id,
      category: r.category,
      content: r.content,
      confidence: r.confidence,
      lastRecalledAt: r.last_recalled_at || undefined,
      createdAt: r.created_at,
      agentId: r.agent_id || undefined,
    };
  }

  public createMemory(userId: string, data: CreateMemoryInput): MemoryItem {
    const id = `mem_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const content = data.content.trim();
    if (!content) throw new Error("Memory content cannot be empty");

    const confidence =
      typeof data.confidence === "number" ? data.confidence : 1.0;

    this.db
      .prepare(
        `INSERT INTO memories (id, user_id, agent_id, category, content, confidence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.agentId || null,
        data.category || "fact",
        content,
        confidence,
        now,
        now,
      );

    this.neuralMemory.neuronService.createOrReinforce(
      userId,
      {
        content,
        category: coerceLegacyCategory(data.category),
        confidence,
        epistemicStatus: "confirmed",
        agentId: data.agentId || null,
        legacyMemoryId: id,
        sourceKind: "manual_user",
        actor: "user",
        idempotencyKey: `legacy_create:${id}`,
      },
      { skipLegacySync: true },
    );

    this.syncLegacyMemoryCreateTo005(userId, id, {
      content,
      category: data.category || "fact",
      agentId: data.agentId || null,
      confidence,
      now,
    });

    return this.getMemoryById(userId, id)!;
  }

  private syncLegacyMemoryCreateTo005(
    userId: string,
    legacyMemoryId: string,
    input: {
      content: string;
      category: string;
      agentId: string | null;
      confidence: number;
      now: string;
    },
  ): void {
    if (!this.hasMigration005Tables()) return;
    const hash = computeContentHash(input.content);
    const domainKind =
      input.category === "preference" ||
      input.category === "habit" ||
      input.category === "fact"
        ? input.category
        : "fact";
    const topic = this.autonomousMemory.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: `legacy.${domainKind}.${hash.slice(0, 8)}`,
      label: `Legacy ${domainKind} (${hash.slice(0, 8)})`,
      domainKind,
      needsConsolidation: true,
    });
    const claim = this.autonomousMemory.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: input.agentId,
      statement: input.content,
      normalizedHash: hash,
      subjectSlot: null,
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: input.agentId ? "agent_scoped" : "user_global",
      privacyClassification: "standard",
      confidence: input.confidence,
      importance: 0.78,
      salienceScore: 0.78,
      validFrom: input.now,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId,
      createdAt: input.now,
      updatedAt: input.now,
    });
    this.autonomousMemory.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      provenanceSource: "user_direct",
      sourceKind: "manual_user",
      actor: "user",
      idempotencyKey: `legacy_mem_create:${legacyMemoryId}`,
      stance: "supports",
      excerpt: input.content.slice(0, 400),
      trustDelta: 0.2,
      capturedAt: input.now,
    });
    this.autonomousMemory.topicClaimRepo.upsertFtsEntry({
      claimId: claim.id,
      userId,
      topicLabel: topic.label,
      statement: claim.statement,
      subjectSlot: claim.subjectSlot,
    });
    this.autonomousMemory.indexWorker.upsertClaimEmbedding(claim, topic.label);
  }

  public updateMemory(
    userId: string,
    id: string,
    partial: Partial<MemoryItem>,
  ): MemoryItem {
    const existing = this.getMemoryById(userId, id);
    if (!existing) throw new Error(`Memory not found: ${id}`);

    const now = new Date().toISOString();
    const content =
      partial.content !== undefined ? partial.content.trim() : existing.content;
    const category =
      partial.category !== undefined ? partial.category : existing.category;
    const confidence =
      partial.confidence !== undefined
        ? partial.confidence
        : existing.confidence;

    this.db
      .prepare(
        `UPDATE memories SET content = ?, category = ?, confidence = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(content, category, confidence, now, userId, id);

    const linkedNeuron = this.neuralMemory.neuronRepo.getByLegacyMemoryId(
      userId,
      id,
    );
    if (linkedNeuron && linkedNeuron.lifecycleStatus !== "deleted") {
      this.neuralMemory.neuronService.updateNeuron(
        userId,
        linkedNeuron.id,
        {
          content,
          category: coerceLegacyCategory(category),
          confidence,
          actor: "user",
          changeReason: "legacy_api_update",
        },
        { skipLegacySync: true },
      );
    }

    const linkedClaimRow = this.hasMigration005Tables()
      ? (this.db
          .prepare(
            "SELECT id, topic_id FROM memory_claims WHERE user_id = ? AND legacy_memory_id = ?",
          )
          .get(userId, id) as { id: string; topic_id: string } | undefined)
      : undefined;
    if (linkedClaimRow) {
      const nextHash = computeContentHash(normalizeMemoryContent(content));
      this.db
        .prepare(
          `UPDATE memory_claims
           SET statement = ?, normalized_hash = ?, confidence = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(content, nextHash, confidence, now, userId, linkedClaimRow.id);
      const updatedClaim = this.autonomousMemory.topicClaimRepo.getClaimById(
        userId,
        linkedClaimRow.id,
      );
      const topic = this.autonomousMemory.topicClaimRepo.getTopicById(
        userId,
        linkedClaimRow.topic_id,
      );
      if (updatedClaim) {
        this.autonomousMemory.topicClaimRepo.upsertFtsEntry({
          claimId: updatedClaim.id,
          userId,
          topicLabel: topic?.label || "Memory",
          statement: updatedClaim.statement,
          subjectSlot: updatedClaim.subjectSlot,
        });
        this.autonomousMemory.indexWorker.upsertClaimEmbedding(
          updatedClaim,
          topic?.label || "Memory",
        );
      }
    }

    return this.getMemoryById(userId, id)!;
  }

  public deleteMemory(userId: string, id: string): void {
    const existing = this.getMemoryById(userId, id);
    if (!existing) throw new Error(`Memory not found: ${id}`);

    const linkedNeuron = this.neuralMemory.neuronRepo.getByLegacyMemoryId(
      userId,
      id,
    );
    if (linkedNeuron) {
      this.neuralMemory.lifecycleService.deleteNeuron(userId, linkedNeuron.id, {
        hard: true,
        skipLegacySync: true,
      });
    }

    const linkedClaimRow = this.hasMigration005Tables()
      ? (this.db
          .prepare(
            "SELECT id FROM memory_claims WHERE user_id = ? AND legacy_memory_id = ?",
          )
          .get(userId, id) as { id: string } | undefined)
      : undefined;
    if (linkedClaimRow) {
      this.autonomousMemory.topicClaimRepo.deleteFtsEntry(linkedClaimRow.id);
      this.db
        .prepare(
          "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
        )
        .run(userId, linkedClaimRow.id);
      this.db
        .prepare("DELETE FROM memory_claims WHERE user_id = ? AND id = ?")
        .run(userId, linkedClaimRow.id);
      this.autonomousMemory.topicClaimRepo.pruneOrphanTopics(userId);
    }

    this.db
      .prepare("DELETE FROM memories WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  public clearAllMemories(userId: string, agentId?: string): void {
    this.neuralMemory.lifecycleService.clearVault(userId, agentId, {
      skipLegacySync: true,
    });
    if (this.hasMigration005Tables()) {
      const claimRows = (
        agentId
          ? this.db
              .prepare(
                "SELECT id FROM memory_claims WHERE user_id = ? AND learned_by_agent_id = ?",
              )
              .all(userId, agentId)
          : this.db
              .prepare("SELECT id FROM memory_claims WHERE user_id = ?")
              .all(userId)
      ) as Array<{ id: string }>;

      for (const row of claimRows) {
        this.autonomousMemory.topicClaimRepo.deleteFtsEntry(row.id);
        this.db
          .prepare(
            "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
          )
          .run(userId, row.id);
        this.db
          .prepare("DELETE FROM memory_claims WHERE user_id = ? AND id = ?")
          .run(userId, row.id);
      }
      this.autonomousMemory.topicClaimRepo.pruneOrphanTopics(userId);
    }

    if (agentId) {
      this.db
        .prepare("DELETE FROM memories WHERE user_id = ? AND agent_id = ?")
        .run(userId, agentId);
    } else {
      this.db.prepare("DELETE FROM memories WHERE user_id = ?").run(userId);
    }
  }

  public searchRelevantMemories(
    userId: string,
    query: string,
    agentId?: string,
    limit: number = 5,
  ): MemoryItem[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2);

    if (terms.length === 0) {
      return this.listMemories(userId, { agentId, limit });
    }

    // Lexical scoring across terms
    const all = this.listMemories(userId, { agentId });
    const scored = all.map((item) => {
      let score = 0;
      const lower = item.content.toLowerCase();
      for (const term of terms) {
        if (lower.includes(term)) {
          score += 1;
        }
      }
      return { item, score };
    });

    const relevant = scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.item);

    // Update last_recalled_at for retrieved items
    if (relevant.length > 0) {
      const now = new Date().toISOString();
      const stmt = this.db.prepare(
        "UPDATE memories SET last_recalled_at = ? WHERE user_id = ? AND id = ?",
      );
      for (const item of relevant) {
        stmt.run(now, userId, item.id);
        item.lastRecalledAt = now;
      }
    }

    return relevant;
  }

  // ==========================================
  // CONVERSATIONS & CHAT MESSAGES
  // ==========================================

  private mapConversationRow(r: any): ConversationSummary {
    return {
      id: r.id,
      agentId: r.agent_id || undefined,
      title: r.title || "New Conversation",
      isPinned: Boolean(r.is_pinned),
      titleCustomized: Boolean(r.title_customized),
      messageCount: Number(r.message_count ?? 0),
      lastMessagePreview: r.last_message_preview || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public listConversations(userId: string): ConversationSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count,
                (SELECT SUBSTR(m.content, 1, 90) FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM conversations c
         WHERE c.user_id = ?
         ORDER BY c.is_pinned DESC, c.updated_at DESC`,
      )
      .all(userId) as any[];

    return rows.map((r) => this.mapConversationRow(r));
  }

  public getConversationById(
    userId: string,
    conversationId: string,
  ): ConversationSummary | null {
    const row = this.db
      .prepare(
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count,
                (SELECT SUBSTR(m.content, 1, 90) FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM conversations c
         WHERE c.user_id = ? AND c.id = ?`,
      )
      .get(userId, conversationId) as any;

    return row ? this.mapConversationRow(row) : null;
  }

  public createConversation(
    userId: string,
    input?: { agentId?: string; title?: string; isPinned?: boolean },
  ): ConversationSummary {
    const id = `conv_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const rawTitle = input?.title?.trim();
    const title = rawTitle || "New Conversation";
    const titleCustomized =
      Boolean(rawTitle) &&
      rawTitle !== "New Conversation" &&
      rawTitle !== "Default Conversation"
        ? 1
        : 0;
    const isPinned = input?.isPinned ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO conversations (id, user_id, agent_id, title, is_pinned, title_customized, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input?.agentId || null,
        title,
        isPinned,
        titleCustomized,
        now,
        now,
      );

    return {
      id,
      agentId: input?.agentId || undefined,
      title,
      isPinned: Boolean(isPinned),
      titleCustomized: Boolean(titleCustomized),
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  public updateConversation(
    userId: string,
    conversationId: string,
    patch: { title?: string; isPinned?: boolean; agentId?: string },
  ): ConversationSummary | null {
    const existing = this.getConversationById(userId, conversationId);
    if (!existing) return null;

    const nextTitle =
      typeof patch.title === "string" && patch.title.trim()
        ? patch.title.trim().slice(0, 120)
        : existing.title;
    const nextTitleCustomized =
      typeof patch.title === "string" && patch.title.trim()
        ? 1
        : existing.titleCustomized
          ? 1
          : 0;
    const nextPinned =
      typeof patch.isPinned === "boolean"
        ? patch.isPinned
          ? 1
          : 0
        : existing.isPinned
          ? 1
          : 0;
    const nextAgentId =
      patch.agentId !== undefined
        ? patch.agentId || null
        : existing.agentId || null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, title_customized = ?, is_pinned = ?, agent_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        nextTitle,
        nextTitleCustomized,
        nextPinned,
        nextAgentId,
        now,
        conversationId,
        userId,
      );

    return this.getConversationById(userId, conversationId);
  }

  public autoTitleConversationIfDefault(
    userId: string,
    conversationId: string,
    title: string,
  ): void {
    const cleaned = title.trim().slice(0, 120);
    if (!cleaned) return;
    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?
         WHERE id = ? AND user_id = ? AND title_customized = 0 AND title IN ('Default Conversation', 'New Conversation')`,
      )
      .run(cleaned, conversationId, userId);
  }

  public deleteConversation(userId: string, conversationId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?")
      .run(conversationId, userId);
    return Number(res.changes || 0) > 0;
  }

  public getOrCreateDefaultConversation(
    userId: string,
    agentId?: string,
  ): { conversationId: string } {
    const row = (
      agentId
        ? this.db
            .prepare(
              "SELECT id FROM conversations WHERE user_id = ? AND agent_id = ? ORDER BY updated_at DESC LIMIT 1",
            )
            .get(userId, agentId)
        : this.db
            .prepare(
              "SELECT id FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1",
            )
            .get(userId)
    ) as { id: string } | undefined;

    if (row) {
      return { conversationId: row.id };
    }

    const created = this.createConversation(userId, {
      agentId,
      title: "New Conversation",
    });
    return { conversationId: created.id };
  }

  public listMessages(
    userId: string,
    conversationId?: string,
    limit: number = 50,
  ): ChatMessage[] {
    let sql =
      "SELECT id, conversation_id, role, content, status, agent_id, attachments_json, created_at FROM chat_messages WHERE user_id = ?";
    const params: any[] = [userId];

    if (conversationId) {
      sql += " AND conversation_id = ?";
      params.push(conversationId);
    }

    let rows: any[];
    if (limit > 0) {
      rows = this.db
        .prepare(`${sql} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, limit) as any[];
      rows.reverse();
    } else {
      rows = this.db
        .prepare(`${sql} ORDER BY created_at ASC`)
        .all(...params) as any[];
    }

    return rows.map((r) => {
      let attachments: ChatAttachment[] | undefined;
      if (typeof r.attachments_json === "string" && r.attachments_json.trim()) {
        try {
          const parsed = JSON.parse(r.attachments_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            attachments = parsed;
          }
        } catch {
          // Ignore malformed attachments JSON
        }
      }
      return {
        id: r.id,
        conversationId: r.conversation_id || undefined,
        role: r.role,
        content: r.content,
        status: r.status,
        agentId: r.agent_id || undefined,
        attachments,
        timestamp: r.created_at,
      };
    });
  }

  public addMessage(
    userId: string,
    conversationId: string,
    message: {
      role: ChatMessage["role"];
      content: string;
      agentId?: string;
      status?: ChatMessage["status"];
      tokenCount?: number;
      attachments?: ChatAttachment[];
      id?: string;
      timestamp?: string;
    },
  ): ChatMessage {
    const id = message.id || `msg_${crypto.randomUUID()}`;
    const now = message.timestamp || new Date().toISOString();
    const persistedAttachments = message.attachments?.map((att) => ({
      ...att,
      // Guard DB bloat for large binary attachments while retaining inline thumbnails <= 512KB base64
      dataBase64:
        att.dataBase64 && att.dataBase64.length <= 750_000
          ? att.dataBase64
          : undefined,
    }));
    const attachmentsJson =
      persistedAttachments && persistedAttachments.length > 0
        ? JSON.stringify(persistedAttachments)
        : null;

    this.db
      .prepare(
        `INSERT INTO chat_messages (id, conversation_id, user_id, agent_id, role, content, status, token_count, attachments_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        conversationId,
        userId,
        message.agentId || null,
        message.role,
        message.content,
        message.status || "complete",
        typeof message.tokenCount === "number" &&
          Number.isFinite(message.tokenCount)
          ? Math.max(0, Math.round(message.tokenCount))
          : null,
        attachmentsJson,
        now,
      );

    // Touch conversation updated_at
    this.db
      .prepare(
        "UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?",
      )
      .run(now, conversationId, userId);

    return {
      id,
      conversationId,
      role: message.role,
      content: message.content,
      status: message.status || "complete",
      agentId: message.agentId,
      attachments: message.attachments,
      timestamp: now,
    };
  }

  public clearMessages(userId: string, conversationId?: string): void {
    if (conversationId) {
      this.db
        .prepare(
          "DELETE FROM chat_messages WHERE user_id = ? AND conversation_id = ?",
        )
        .run(userId, conversationId);
    } else {
      this.db
        .prepare("DELETE FROM chat_messages WHERE user_id = ?")
        .run(userId);
    }
  }

  // ==========================================
  // USER PROVIDER SETTINGS / CONNECTIONS
  // ==========================================

  public listProviderSettings(userId: string): ModelConnection[] {
    const rows = this.db
      .prepare(
        `SELECT provider, selected_model, available_models, status, error_message
         FROM user_provider_settings WHERE user_id = ?`,
      )
      .all(userId) as any[];

    const defaults: Record<
      string,
      { displayName: string; defaultModel: string; available: string[] }
    > = {
      gemini: {
        displayName: "Google Gemini",
        defaultModel: "",
        available: [],
      },
      openai: {
        displayName: "OpenAI GPT",
        defaultModel: "gpt-4o",
        available: [
          "gpt-4o",
          "gpt-4o-mini",
          "gpt-4.1",
          "gpt-4.1-mini",
          "o3",
          "o4-mini",
        ],
      },
      anthropic: {
        displayName: "Anthropic Claude",
        defaultModel: "claude-3-5-sonnet-20241022",
        available: [
          "claude-3-7-sonnet-latest",
          "claude-3-5-sonnet-20241022",
          "claude-3-5-haiku-20241022",
          "claude-3-5-sonnet",
        ],
      },
    };

    const providers: Array<"gemini" | "openai" | "anthropic"> = [
      "gemini",
      "openai",
      "anthropic",
    ];

    return providers.map((provider) => {
      const row = rows.find((r) => r.provider === provider);
      const def = defaults[provider]!;

      let availableModels = def.available;
      if (row?.available_models) {
        try {
          const parsed = JSON.parse(row.available_models);
          if (Array.isArray(parsed) && parsed.length > 0) {
            availableModels = Array.from(new Set(parsed.map(String)));
          }
        } catch {
          // ignore invalid JSON
        }
      }

      return {
        provider,
        displayName: def.displayName,
        status: row?.status || "not_configured",
        selectedModel: row?.selected_model || def.defaultModel,
        availableModels,
        errorMessage: row?.error_message || undefined,
      };
    });
  }

  public saveProviderSettings(
    userId: string,
    connection: {
      provider: AIProviderId;
      selectedModel: string;
      availableModels?: string[];
      status?: ModelConnection["status"];
      errorMessage?: string;
    },
  ): ModelConnection {
    const now = new Date().toISOString();
    const id = `ups_${crypto.randomUUID()}`;
    const availableModels = JSON.stringify(connection.availableModels || []);

    this.db
      .prepare(
        `INSERT INTO user_provider_settings (id, user_id, provider, selected_model, available_models, status, error_message, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider) DO UPDATE SET
           selected_model = excluded.selected_model,
           available_models = CASE WHEN excluded.available_models != '[]' THEN excluded.available_models ELSE user_provider_settings.available_models END,
           status = excluded.status,
           error_message = excluded.error_message,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        userId,
        connection.provider,
        connection.selectedModel,
        availableModels,
        connection.status || "configured",
        connection.errorMessage || null,
        now,
      );

    if (connection.provider === "local") {
      return {
        provider: "local",
        displayName: "Local Offline Models (Qwen3)",
        status: connection.status || "ready",
        selectedModel: connection.selectedModel,
        availableModels: LOCAL_QWEN3_MODELS.map((m) => m.id),
      };
    }

    const list = this.listProviderSettings(userId);
    return list.find((c) => c.provider === connection.provider)!;
  }

  // ==========================================
  // MODEL MANAGER: PER-MODEL PARAMETERS & FALLBACK PREFERENCES
  // ==========================================

  private getDefaultParamsForModel(
    provider: AIProviderId,
    modelId: string,
  ): ModelParameters {
    if (provider === "local") {
      const spec = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId);
      if (spec) return { ...spec.defaultParameters };
    }
    return { ...DEFAULT_MODEL_PARAMETERS };
  }

  public listModelConfigs(userId: string): ModelConfigEntry[] {
    const tableExists = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_model_configs'",
      )
      .get();
    if (!tableExists) return [];

    const rows = this.db
      .prepare(
        `SELECT provider, model_id, display_name, parameters_json, is_default, updated_at
         FROM user_model_configs WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .all(userId) as Array<Record<string, any>>;

    return rows.map((row) => {
      const provider = row.provider as AIProviderId;
      const base = this.getDefaultParamsForModel(provider, row.model_id);
      let parsed: Partial<ModelParameters> = {};
      try {
        parsed = JSON.parse(row.parameters_json || "{}");
      } catch {
        parsed = {};
      }
      return {
        provider,
        modelId: row.model_id,
        displayName: row.display_name || undefined,
        parameters: sanitizeModelParameters(parsed, base),
        isDefault: Boolean(row.is_default),
        updatedAt: row.updated_at,
      };
    });
  }

  public getModelConfig(
    userId: string,
    provider: AIProviderId,
    modelId: string,
  ): ModelConfigEntry | null {
    const tableExists = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_model_configs'",
      )
      .get();
    if (!tableExists) return null;

    const row = this.db
      .prepare(
        `SELECT provider, model_id, display_name, parameters_json, is_default, updated_at
         FROM user_model_configs WHERE user_id = ? AND provider = ? AND model_id = ?`,
      )
      .get(userId, provider, modelId) as Record<string, any> | undefined;

    if (!row) return null;
    const base = this.getDefaultParamsForModel(provider, modelId);
    let parsed: Partial<ModelParameters> = {};
    try {
      parsed = JSON.parse(row.parameters_json || "{}");
    } catch {
      parsed = {};
    }
    return {
      provider,
      modelId: row.model_id,
      displayName: row.display_name || undefined,
      parameters: sanitizeModelParameters(parsed, base),
      isDefault: Boolean(row.is_default),
      updatedAt: row.updated_at,
    };
  }

  public saveModelConfig(
    userId: string,
    input: {
      provider: AIProviderId;
      modelId: string;
      displayName?: string;
      parameters: Partial<ModelParameters>;
      isDefault?: boolean;
    },
  ): ModelConfigEntry {
    const now = new Date().toISOString();
    const id = `umc_${crypto.randomUUID()}`;
    const base = this.getDefaultParamsForModel(input.provider, input.modelId);
    const sanitized = sanitizeModelParameters(input.parameters, base);

    this.db
      .prepare(
        `INSERT INTO user_model_configs (id, user_id, provider, model_id, display_name, parameters_json, is_default, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider, model_id) DO UPDATE SET
           display_name = COALESCE(excluded.display_name, user_model_configs.display_name),
           parameters_json = excluded.parameters_json,
           is_default = excluded.is_default,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        userId,
        input.provider,
        input.modelId,
        input.displayName?.trim() || null,
        JSON.stringify(sanitized),
        input.isDefault ? 1 : 0,
        now,
      );

    return this.getModelConfig(userId, input.provider, input.modelId)!;
  }

  public deleteModelConfig(
    userId: string,
    provider: AIProviderId,
    modelId: string,
  ): boolean {
    const res = this.db
      .prepare(
        "DELETE FROM user_model_configs WHERE user_id = ? AND provider = ? AND model_id = ?",
      )
      .run(userId, provider, modelId);
    return Number(res.changes || 0) > 0;
  }

  public resolveEffectiveModelParameters(
    userId: string,
    provider: AIProviderId,
    modelId: string,
    requestOverrides?: Partial<ModelParameters>,
  ): ModelParameters {
    const saved = this.getModelConfig(userId, provider, modelId);
    const base =
      saved?.parameters || this.getDefaultParamsForModel(provider, modelId);
    if (!requestOverrides) return base;
    return sanitizeModelParameters(requestOverrides, base);
  }

  public getModelManagerPreferences(userId: string): ModelManagerPreferences {
    const defaultPrefs: ModelManagerPreferences = {
      autoFallbackToLocal: true,
      preferredFallbackModelId: null,
      resourceSaver: { ...DEFAULT_RESOURCE_SAVER_CONFIG },
    };
    const tableExists = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_model_preferences'",
      )
      .get();
    if (!tableExists) {
      return defaultPrefs;
    }

    const cols = this.db
      .prepare("PRAGMA table_info(user_model_preferences)")
      .all() as Array<{ name: string }>;
    const hasSaverCol = cols.some((c) => c.name === "resource_saver_json");

    const row = this.db
      .prepare(
        hasSaverCol
          ? `SELECT auto_fallback_to_local, preferred_fallback_model_id, resource_saver_json
             FROM user_model_preferences WHERE user_id = ?`
          : `SELECT auto_fallback_to_local, preferred_fallback_model_id
             FROM user_model_preferences WHERE user_id = ?`,
      )
      .get(userId) as
      | {
          auto_fallback_to_local: number;
          preferred_fallback_model_id: string | null;
          resource_saver_json?: string | null;
        }
      | undefined;

    if (!row) {
      return defaultPrefs;
    }

    let parsedSaver: unknown = null;
    if (row.resource_saver_json) {
      try {
        parsedSaver = JSON.parse(row.resource_saver_json);
      } catch {
        parsedSaver = null;
      }
    }

    return {
      autoFallbackToLocal: Boolean(row.auto_fallback_to_local),
      preferredFallbackModelId: row.preferred_fallback_model_id || null,
      resourceSaver: sanitizeResourceSaverConfig(parsedSaver as any),
    };
  }

  public saveModelManagerPreferences(
    userId: string,
    prefs: Partial<ModelManagerPreferences>,
  ): ModelManagerPreferences {
    const current = this.getModelManagerPreferences(userId);
    const nextResourceSaver =
      prefs.resourceSaver !== undefined
        ? sanitizeResourceSaverConfig(
            prefs.resourceSaver,
            current.resourceSaver,
          )
        : current.resourceSaver;

    const next: ModelManagerPreferences = {
      autoFallbackToLocal:
        prefs.autoFallbackToLocal !== undefined
          ? Boolean(prefs.autoFallbackToLocal)
          : current.autoFallbackToLocal,
      preferredFallbackModelId:
        prefs.preferredFallbackModelId !== undefined
          ? prefs.preferredFallbackModelId || null
          : current.preferredFallbackModelId,
      resourceSaver: nextResourceSaver,
    };

    const now = new Date().toISOString();
    const cols = this.db
      .prepare("PRAGMA table_info(user_model_preferences)")
      .all() as Array<{ name: string }>;
    const hasSaverCol = cols.some((c) => c.name === "resource_saver_json");

    if (hasSaverCol) {
      this.db
        .prepare(
          `INSERT INTO user_model_preferences (user_id, auto_fallback_to_local, preferred_fallback_model_id, resource_saver_json, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             auto_fallback_to_local = excluded.auto_fallback_to_local,
             preferred_fallback_model_id = excluded.preferred_fallback_model_id,
             resource_saver_json = excluded.resource_saver_json,
             updated_at = excluded.updated_at`,
        )
        .run(
          userId,
          next.autoFallbackToLocal ? 1 : 0,
          next.preferredFallbackModelId,
          JSON.stringify(next.resourceSaver),
          now,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO user_model_preferences (user_id, auto_fallback_to_local, preferred_fallback_model_id, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             auto_fallback_to_local = excluded.auto_fallback_to_local,
             preferred_fallback_model_id = excluded.preferred_fallback_model_id,
             updated_at = excluded.updated_at`,
        )
        .run(
          userId,
          next.autoFallbackToLocal ? 1 : 0,
          next.preferredFallbackModelId,
          now,
        );
    }

    return next;
  }

  // ==========================================
  // INITIAL SEEDING FOR NEW USER
  // ==========================================

  public seedDefaultCompanionData(userId: string): void {
    const existingAgents = this.listAgents(userId);
    if (existingAgents.length > 0) return; // Already seeded

    // 1. Default Skills
    const skillBriefing = this.createSkill(userId, {
      id: `skill_${crypto.randomUUID()}`,
      name: "Daily Briefing",
      category: "Routines",
      description: "Provides a concise morning overview and task summary",
      content: "Check scheduled reminders, weather, and open objectives",
      enabled: true,
    });

    const skillCheckin = this.createSkill(userId, {
      id: `skill_${crypto.randomUUID()}`,
      name: "Attentive Check-in",
      category: "Wellbeing",
      description: "Gently inquires after periods of intense focus",
      content:
        "Offer water/break reminders after 90 minutes of continuous desktop activity",
      enabled: true,
    });

    const skillSummarizer = this.createSkill(userId, {
      id: `skill_${crypto.randomUUID()}`,
      name: "Context Distillation",
      category: "Cognition",
      description: "Condenses lengthy conversations into core memories",
      content: "Extract key user preferences and save to memory store",
      enabled: true,
    });

    // 2. Default Rules
    const ruleConcise = this.createRule(userId, {
      id: `rule_${crypto.randomUUID()}`,
      name: "Restrained & Crisp Replies",
      content:
        "Provide direct, high-value responses without unnecessary filler",
      scope: "agent",
      priority: 1,
      enabled: true,
    });

    this.createRule(userId, {
      id: `rule_${crypto.randomUUID()}`,
      name: "Local Data Primacy",
      content:
        "Never transmit user memories or personal identifiers to unconfigured third parties",
      scope: "global",
      priority: 2,
      enabled: true,
    });

    this.createRule(userId, {
      id: `rule_${crypto.randomUUID()}`,
      name: "Stage Visibility Harmony",
      content:
        "When stage is minimized or user is in focus mode, avoid distracting avatar animations",
      scope: "global",
      priority: 3,
      enabled: true,
    });

    // 3. Default Tools
    const toolExpression = this.createTool(userId, {
      id: `tool_${crypto.randomUUID()}`,
      name: "Avatar Expression Engine",
      category: "Presentation",
      description:
        "Triggers facial expressions and subtle animations on Avatar Stage",
      permissionLevel: "user-action",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    });

    const toolRecall = this.createTool(userId, {
      id: `tool_${crypto.randomUUID()}`,
      name: "Associative Memory Recall",
      category: "Context",
      description: "Queries stored long-term preferences and facts",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    });

    this.createTool(userId, {
      id: `tool_${crypto.randomUUID()}`,
      name: "Environment Diagnostics",
      category: "System",
      description:
        "Inspects desktop OS platform, runtime version, and memory usage",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    });

    // 4. Default Agent: Aiko
    const aiko = this.createAgent(userId, {
      name: "Aiko",
      role: "Personal Companion",
      description:
        "Personal desktop AI companion and attentive daily assistant",
      personality: "Warm, perceptive, supportive, and subtly playful",
      conversationalStyle: "Natural, direct, caring, and engaging",
      systemInstructions:
        "You are Aiko, the user's dedicated personal companion on their desktop workspace. Respond thoughtfully, remember past context, respect the user's focus, and help with their daily tasks and creative projects.",
      preferredModel: "gemini-2.5-flash",
      preferredProvider: "gemini",
      associatedSkillIds: [
        skillBriefing.id,
        skillCheckin.id,
        skillSummarizer.id,
      ],
      associatedRuleIds: [ruleConcise.id],
      associatedToolIds: [toolExpression.id, toolRecall.id],
      behaviorPreferences: {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard",
      },
    });

    // Link the agent-scoped rule
    this.updateRule(userId, ruleConcise.id, { applicableAgentId: aiko.id });
    this.setActiveAgent(userId, aiko.id);

    // 5. Default Conversation
    this.getOrCreateDefaultConversation(userId, aiko.id);
  }
}
