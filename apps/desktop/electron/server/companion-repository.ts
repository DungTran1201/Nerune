import type { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import type {
  AgentProfile,
  AIProviderId,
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

  private normalizeAgentCategory(raw: unknown): string {
    if (typeof raw !== "string") return "General";
    const trimmed = raw.trim().slice(0, 40);
    return trimmed || "General";
  }

  private normalizeAgentTags(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const tags: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string") continue;
      const cleaned = item.trim().slice(0, 30);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(cleaned);
      if (tags.length >= 12) break;
    }
    return tags;
  }

  private readonly agentSelectColumns = `
    a.id, a.name, a.description, a.category, a.tags_json, a.is_favorite,
    a.personality, a.conversational_style, a.system_instructions,
    a.preferred_provider, a.preferred_model, a.behavior_preferences,
    a.is_active, a.created_at, a.updated_at,
    (SELECT MAX(c.updated_at) FROM conversations c WHERE c.user_id = a.user_id AND c.agent_id = a.id) AS last_used_at
  `;

  public listAgents(userId: string): AgentProfile[] {
    const rows = this.db
      .prepare(
        `SELECT ${this.agentSelectColumns}
         FROM agents a WHERE a.user_id = ? ORDER BY a.created_at ASC`,
      )
      .all(userId) as any[];

    return rows.map((r) => this.mapAgentRow(userId, r));
  }

  public getAgentById(userId: string, id: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT ${this.agentSelectColumns}
         FROM agents a WHERE a.user_id = ? AND a.id = ?`,
      )
      .get(userId, id) as any;

    if (!row) return null;
    return this.mapAgentRow(userId, row);
  }

  public getActiveAgent(userId: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT ${this.agentSelectColumns}
         FROM agents a WHERE a.user_id = ? AND a.is_active = 1 LIMIT 1`,
      )
      .get(userId) as any;

    if (!row) {
      // Fallback to first agent if none marked active
      const first = this.db
        .prepare(
          `SELECT ${this.agentSelectColumns}
           FROM agents a WHERE a.user_id = ? ORDER BY a.created_at ASC LIMIT 1`,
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
    if (data.name !== undefined && !data.name.trim()) {
      throw new Error("Agent name cannot be empty");
    }
    const name = data.name?.trim() || "New Companion";
    const description = data.description || "";
    const category = this.normalizeAgentCategory(data.category);
    const tagsJson = JSON.stringify(this.normalizeAgentTags(data.tags));
    const isFavorite = data.isFavorite ? 1 : 0;
    const personality = data.personality || "";
    const conversationalStyle = data.conversationalStyle || "";
    const systemInstructions = data.systemInstructions || "";
    const preferredProvider = data.preferredProvider || "gemini";
    const preferredModel = data.preferredModel || "gemini-2.5-flash";
    const behaviorPreferences = JSON.stringify(
      data.behaviorPreferences || {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard",
      },
    );

    this.db.exec("BEGIN TRANSACTION;");
    try {
      // Check if this is the first agent for this user
      const countRow = this.db
        .prepare("SELECT COUNT(*) as count FROM agents WHERE user_id = ?")
        .get(userId) as { count: number };
      const isActive = countRow.count === 0 ? 1 : 0;

      this.db
        .prepare(
          `INSERT INTO agents (
            id, user_id, name, description, category, tags_json, is_favorite,
            personality, conversational_style, system_instructions,
            preferred_provider, preferred_model, behavior_preferences,
            is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          userId,
          name,
          description,
          category,
          tagsJson,
          isFavorite,
          personality,
          conversationalStyle,
          systemInstructions,
          preferredProvider,
          preferredModel,
          behaviorPreferences,
          isActive,
          now,
          now,
        );

      // Associated skills
      if (data.associatedSkillIds && data.associatedSkillIds.length > 0) {
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_skills (agent_id, skill_id, created_at) VALUES (?, ?, ?)",
        );
        for (const skillId of data.associatedSkillIds) {
          stmt.run(id, skillId, now);
        }
      }

      // Associated tools
      if (data.associatedToolIds && data.associatedToolIds.length > 0) {
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_tools (agent_id, tool_id, created_at) VALUES (?, ?, ?)",
        );
        for (const toolId of data.associatedToolIds) {
          stmt.run(id, toolId, now);
        }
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
    if (partial.name !== undefined && !partial.name.trim()) {
      throw new Error("Agent name cannot be empty");
    }

    const now = new Date().toISOString();
    const name =
      partial.name !== undefined ? partial.name.trim() : existing.name;
    const description =
      partial.description !== undefined
        ? partial.description
        : existing.description;
    const category =
      partial.category !== undefined
        ? this.normalizeAgentCategory(partial.category)
        : existing.category || "General";
    const tagsJson = JSON.stringify(
      partial.tags !== undefined
        ? this.normalizeAgentTags(partial.tags)
        : existing.tags || [],
    );
    const isFavorite =
      partial.isFavorite !== undefined
        ? partial.isFavorite
          ? 1
          : 0
        : existing.isFavorite
          ? 1
          : 0;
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
    const behaviorPreferences = JSON.stringify(
      partial.behaviorPreferences !== undefined
        ? partial.behaviorPreferences
        : existing.behaviorPreferences,
    );

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare(
          `UPDATE agents SET
            name = ?, description = ?, category = ?, tags_json = ?, is_favorite = ?,
            personality = ?, conversational_style = ?, system_instructions = ?,
            preferred_provider = ?, preferred_model = ?, behavior_preferences = ?,
            updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(
          name,
          description,
          category,
          tagsJson,
          isFavorite,
          personality,
          conversationalStyle,
          systemInstructions,
          preferredProvider,
          preferredModel,
          behaviorPreferences,
          now,
          userId,
          id,
        );

      if (partial.associatedSkillIds !== undefined) {
        this.db.prepare("DELETE FROM agent_skills WHERE agent_id = ?").run(id);
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_skills (agent_id, skill_id, created_at) VALUES (?, ?, ?)",
        );
        for (const skillId of partial.associatedSkillIds) {
          stmt.run(id, skillId, now);
        }
      }

      if (partial.associatedToolIds !== undefined) {
        this.db.prepare("DELETE FROM agent_tools WHERE agent_id = ?").run(id);
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_tools (agent_id, tool_id, created_at) VALUES (?, ?, ?)",
        );
        for (const toolId of partial.associatedToolIds) {
          stmt.run(id, toolId, now);
        }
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

    return this.getAgentById(userId, id)!;
  }

  public deleteAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }

    const countRow = this.db
      .prepare("SELECT COUNT(*) as count FROM agents WHERE user_id = ?")
      .get(userId) as { count: number };
    if (countRow.count <= 1) {
      throw new Error("Cannot delete the last remaining agent profile");
    }

    this.db.exec("BEGIN TRANSACTION;");
    try {
      this.db
        .prepare("DELETE FROM agents WHERE user_id = ? AND id = ?")
        .run(userId, id);

      // If active agent was deleted, set next available agent as active
      const remaining = this.db
        .prepare(
          "SELECT id FROM agents WHERE user_id = ? ORDER BY created_at ASC LIMIT 1",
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
  }

  public setActiveAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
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
  }

  private mapAgentRow(userId: string, row: any): AgentProfile {
    const skillRows = this.db
      .prepare("SELECT skill_id FROM agent_skills WHERE agent_id = ?")
      .all(row.id) as { skill_id: string }[];
    const toolRows = this.db
      .prepare("SELECT tool_id FROM agent_tools WHERE agent_id = ?")
      .all(row.id) as { tool_id: string }[];
    const ruleRows = this.db
      .prepare(
        "SELECT id FROM rules WHERE user_id = ? AND applicable_agent_id = ?",
      )
      .all(userId, row.id) as { id: string }[];

    let behaviorPreferences: any = {
      proactiveEngagement: true,
      memoryRetention: true,
      expressiveness: "standard",
    };
    try {
      if (row.behavior_preferences) {
        behaviorPreferences = JSON.parse(row.behavior_preferences);
      }
    } catch {
      // fallback
    }

    let tags: string[] = [];
    try {
      if (row.tags_json) {
        tags = this.normalizeAgentTags(JSON.parse(row.tags_json));
      }
    } catch {
      tags = [];
    }

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      category: row.category || "General",
      tags,
      isFavorite: Boolean(row.is_favorite),
      lastUsedAt: row.last_used_at || undefined,
      createdAt: row.created_at || undefined,
      updatedAt: row.updated_at || undefined,
      personality: row.personality,
      conversationalStyle: row.conversational_style,
      systemInstructions: row.system_instructions,
      preferredProvider: row.preferred_provider,
      preferredModel: row.preferred_model,
      associatedSkillIds: skillRows.map((s) => s.skill_id),
      associatedRuleIds: ruleRows.map((r) => r.id),
      associatedToolIds: toolRows.map((t) => t.tool_id),
      behaviorPreferences,
    };
  }

  // ==========================================
  // SKILLS
  // ==========================================

  public listSkills(userId: string): SkillItem[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, description, category, content, enabled FROM skills WHERE user_id = ? ORDER BY created_at ASC",
      )
      .all(userId) as any[];

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      content: r.content,
      enabled: Boolean(r.enabled),
    }));
  }

  public getSkillById(userId: string, id: string): SkillItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, description, category, content, enabled FROM skills WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;

    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      content: r.content,
      enabled: Boolean(r.enabled),
    };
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
        `INSERT INTO skills (id, user_id, name, description, category, content, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        data.description || "",
        data.category || "General",
        data.content,
        data.enabled ? 1 : 0,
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
    const description =
      partial.description !== undefined
        ? partial.description
        : existing.description;
    const category =
      partial.category !== undefined ? partial.category : existing.category;
    const content =
      partial.content !== undefined ? partial.content : existing.content;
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
        `UPDATE skills SET name = ?, description = ?, category = ?, content = ?, enabled = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(name, description, category, content, enabled, now, userId, id);

    return this.getSkillById(userId, id)!;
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
      "SELECT id, name, content, scope, applicable_agent_id, priority, enabled FROM rules WHERE user_id = ?";
    const params: any[] = [userId];

    if (agentId) {
      query += " AND (scope = 'global' OR applicable_agent_id = ?)";
      params.push(agentId);
    }
    query += " ORDER BY priority ASC, created_at ASC";

    const rows = this.db.prepare(query).all(...params) as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      content: r.content,
      scope: r.scope,
      applicableAgentId: r.applicable_agent_id || undefined,
      priority: r.priority,
      enabled: Boolean(r.enabled),
    }));
  }

  public getRuleById(userId: string, id: string): RuleItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, content, scope, applicable_agent_id, priority, enabled FROM rules WHERE user_id = ? AND id = ?",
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
        data.scope || "global",
        data.applicableAgentId || null,
        data.priority || 1,
        data.enabled ? 1 : 0,
        now,
        now,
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
    const content =
      partial.content !== undefined ? partial.content : existing.content;
    const scope = partial.scope !== undefined ? partial.scope : existing.scope;
    const applicableAgentId =
      partial.applicableAgentId !== undefined
        ? partial.applicableAgentId || null
        : existing.applicableAgentId || null;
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

    return this.getRuleById(userId, id)!;
  }

  public deleteRule(userId: string, id: string): void {
    const existing = this.getRuleById(userId, id);
    if (!existing) throw new Error(`Rule not found: ${id}`);

    this.db
      .prepare("DELETE FROM rules WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  // ==========================================
  // TOOLS
  // ==========================================

  public listTools(userId: string): ToolItem[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, description, category, permission_level, requires_confirmation, enabled, status FROM tools WHERE user_id = ? ORDER BY created_at ASC",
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
    }));
  }

  public getToolById(userId: string, id: string): ToolItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, description, category, permission_level, requires_confirmation, enabled, status FROM tools WHERE user_id = ? AND id = ?",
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
        `INSERT INTO tools (id, user_id, name, description, category, permission_level, requires_confirmation, enabled, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        name,
        data.description || "",
        data.category || "General",
        data.permissionLevel || "read-only",
        data.requiresConfirmation ? 1 : 0,
        data.enabled ? 1 : 0,
        data.status || "ready",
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
      providerOverride: r.provider_override || undefined,
      modelOverride: r.model_override || undefined,
      messageCount: Number(r.message_count ?? 0),
      lastMessagePreview: r.last_message_preview || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public listConversations(userId: string): ConversationSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized,
                c.provider_override, c.model_override, c.created_at, c.updated_at,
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
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized,
                c.provider_override, c.model_override, c.created_at, c.updated_at,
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
    input?: {
      agentId?: string;
      title?: string;
      isPinned?: boolean;
      providerOverride?: string;
      modelOverride?: string;
    },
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
    const providerOverride = input?.providerOverride || null;
    const modelOverride = input?.modelOverride || null;

    this.db
      .prepare(
        `INSERT INTO conversations (id, user_id, agent_id, title, is_pinned, title_customized, provider_override, model_override, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input?.agentId || null,
        title,
        isPinned,
        titleCustomized,
        providerOverride,
        modelOverride,
        now,
        now,
      );

    return {
      id,
      agentId: input?.agentId || undefined,
      title,
      isPinned: Boolean(isPinned),
      titleCustomized: Boolean(titleCustomized),
      providerOverride: (providerOverride || undefined) as any,
      modelOverride: modelOverride || undefined,
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  public updateConversation(
    userId: string,
    conversationId: string,
    patch: {
      title?: string;
      isPinned?: boolean;
      agentId?: string;
      providerOverride?: string | null;
      modelOverride?: string | null;
    },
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
    const nextProviderOverride =
      patch.providerOverride !== undefined
        ? patch.providerOverride || null
        : existing.providerOverride || null;
    const nextModelOverride =
      patch.modelOverride !== undefined
        ? patch.modelOverride || null
        : existing.modelOverride || null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, title_customized = ?, is_pinned = ?, agent_id = ?, provider_override = ?, model_override = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        nextTitle,
        nextTitleCustomized,
        nextPinned,
        nextAgentId,
        nextProviderOverride,
        nextModelOverride,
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
    const row = this.db
      .prepare(
        "SELECT id FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1",
      )
      .get(userId) as { id: string } | undefined;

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
      description:
        "Personal desktop AI companion and attentive daily assistant",
      category: "Companion",
      tags: ["daily", "assistant"],
      isFavorite: true,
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
