import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { RuleItem, SkillItem, ToolItem } from "@vrm/platform-contracts";

export class CompanionAssetsRepository {
  constructor(private readonly db: DatabaseSync) {}

  // --- SKILLS ---

  public listSkills(userId: string): SkillItem[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, description, category, content, enabled FROM skills WHERE user_id = ? ORDER BY created_at ASC",
      )
      .all(userId) as any[];
    return rows.map((r) => this.mapSkill(r));
  }

  public getSkillById(userId: string, id: string): SkillItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, description, category, content, enabled FROM skills WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;
    return r ? this.mapSkill(r) : null;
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
    this.db
      .prepare(
        `UPDATE skills SET name = ?, description = ?, category = ?, content = ?, enabled = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        partial.name !== undefined ? partial.name.trim() : existing.name,
        partial.description !== undefined
          ? partial.description
          : existing.description,
        partial.category !== undefined ? partial.category : existing.category,
        partial.content !== undefined ? partial.content : existing.content,
        (partial.enabled !== undefined ? partial.enabled : existing.enabled)
          ? 1
          : 0,
        now,
        userId,
        id,
      );

    return this.getSkillById(userId, id)!;
  }

  public deleteSkill(userId: string, id: string): void {
    const existing = this.getSkillById(userId, id);
    if (!existing) throw new Error(`Skill not found: ${id}`);
    this.db
      .prepare("DELETE FROM skills WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  // --- RULES ---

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
    return rows.map((r) => this.mapRule(r));
  }

  public getRuleById(userId: string, id: string): RuleItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, content, scope, applicable_agent_id, priority, enabled FROM rules WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;
    return r ? this.mapRule(r) : null;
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
    this.db
      .prepare(
        `UPDATE rules SET name = ?, content = ?, scope = ?, applicable_agent_id = ?, priority = ?, enabled = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        partial.name !== undefined ? partial.name.trim() : existing.name,
        partial.content !== undefined ? partial.content : existing.content,
        partial.scope !== undefined ? partial.scope : existing.scope,
        partial.applicableAgentId !== undefined
          ? partial.applicableAgentId || null
          : existing.applicableAgentId || null,
        partial.priority !== undefined ? partial.priority : existing.priority,
        (partial.enabled !== undefined ? partial.enabled : existing.enabled)
          ? 1
          : 0,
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

  // --- TOOLS ---

  public listTools(userId: string): ToolItem[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, description, category, permission_level, requires_confirmation, enabled, status FROM tools WHERE user_id = ? ORDER BY created_at ASC",
      )
      .all(userId) as any[];
    return rows.map((r) => this.mapTool(r));
  }

  public getToolById(userId: string, id: string): ToolItem | null {
    const r = this.db
      .prepare(
        "SELECT id, name, description, category, permission_level, requires_confirmation, enabled, status FROM tools WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;
    return r ? this.mapTool(r) : null;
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
    this.db
      .prepare(
        `UPDATE tools SET name = ?, description = ?, category = ?, permission_level = ?, requires_confirmation = ?, enabled = ?, status = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        partial.name !== undefined ? partial.name.trim() : existing.name,
        partial.description !== undefined
          ? partial.description
          : existing.description,
        partial.category !== undefined ? partial.category : existing.category,
        partial.permissionLevel !== undefined
          ? partial.permissionLevel
          : existing.permissionLevel,
        (
          partial.requiresConfirmation !== undefined
            ? partial.requiresConfirmation
            : existing.requiresConfirmation
        )
          ? 1
          : 0,
        (partial.enabled !== undefined ? partial.enabled : existing.enabled)
          ? 1
          : 0,
        partial.status !== undefined ? partial.status : existing.status,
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

  private mapSkill(r: any): SkillItem {
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      category: r.category,
      content: r.content,
      enabled: Boolean(r.enabled),
    };
  }

  private mapRule(r: any): RuleItem {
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

  private mapTool(r: any): ToolItem {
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
}
