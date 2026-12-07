import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AgentProfile } from "@vrm/platform-contracts";
import { withImmediateTx, type SqliteRow } from "../db-tx.js";
import type { AutonomousMemoryEngine } from "../memory/engine/index.js";

const AGENT_COLUMNS = `
  id, name, description, personality, conversational_style,
  system_instructions, preferred_provider, preferred_model,
  behavior_preferences, is_active
`;

export class AgentRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly autonomousMemory: AutonomousMemoryEngine,
    private readonly hasMigration005Tables: () => boolean,
  ) {}

  public listAgents(userId: string): AgentProfile[] {
    const rows = this.db
      .prepare(
        `SELECT ${AGENT_COLUMNS} FROM agents WHERE user_id = ? ORDER BY created_at ASC`,
      )
      .all(userId) as SqliteRow[];
    return rows.map((r) => this.mapAgentRow(userId, r));
  }

  public getAgentById(userId: string, id: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT ${AGENT_COLUMNS} FROM agents WHERE user_id = ? AND id = ?`,
      )
      .get(userId, id) as SqliteRow | undefined;
    return row ? this.mapAgentRow(userId, row) : null;
  }

  public getActiveAgent(userId: string): AgentProfile | null {
    const row = this.db
      .prepare(
        `SELECT ${AGENT_COLUMNS} FROM agents WHERE user_id = ? AND is_active = 1 LIMIT 1`,
      )
      .get(userId) as SqliteRow | undefined;

    if (!row) {
      const first = this.db
        .prepare(
          `SELECT ${AGENT_COLUMNS} FROM agents WHERE user_id = ? ORDER BY created_at ASC LIMIT 1`,
        )
        .get(userId) as SqliteRow | undefined;
      return first ? this.mapAgentRow(userId, first) : null;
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
    const behaviorPreferences = JSON.stringify(
      data.behaviorPreferences || {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard",
      },
    );

    withImmediateTx(this.db, () => {
      const countRow = this.db
        .prepare("SELECT COUNT(*) as count FROM agents WHERE user_id = ?")
        .get(userId) as { count: number };
      const isActive = countRow.count === 0 ? 1 : 0;

      this.db
        .prepare(
          `INSERT INTO agents (
            id, user_id, name, description, personality, conversational_style,
            system_instructions, preferred_provider, preferred_model,
            behavior_preferences, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          userId,
          name,
          data.description || "",
          data.personality || "",
          data.conversationalStyle || "",
          data.systemInstructions || "",
          data.preferredProvider || "gemini",
          data.preferredModel || "gemini-2.5-flash",
          behaviorPreferences,
          isActive,
          now,
          now,
        );

      this.replaceAgentAssociations(
        id,
        now,
        data.associatedSkillIds,
        data.associatedToolIds,
        false,
      );
    });

    this.syncAgentMemoryPolicy(
      userId,
      id,
      data.behaviorPreferences?.memoryRetention,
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
    const behaviorPreferences = JSON.stringify(
      partial.behaviorPreferences !== undefined
        ? partial.behaviorPreferences
        : existing.behaviorPreferences,
    );

    withImmediateTx(this.db, () => {
      this.db
        .prepare(
          `UPDATE agents SET
            name = ?, description = ?, personality = ?, conversational_style = ?,
            system_instructions = ?, preferred_provider = ?, preferred_model = ?,
            behavior_preferences = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(
          partial.name !== undefined ? partial.name.trim() : existing.name,
          partial.description !== undefined
            ? partial.description
            : existing.description,
          partial.personality !== undefined
            ? partial.personality
            : existing.personality,
          partial.conversationalStyle !== undefined
            ? partial.conversationalStyle
            : existing.conversationalStyle,
          partial.systemInstructions !== undefined
            ? partial.systemInstructions
            : existing.systemInstructions,
          partial.preferredProvider !== undefined
            ? partial.preferredProvider
            : existing.preferredProvider,
          partial.preferredModel !== undefined
            ? partial.preferredModel
            : existing.preferredModel,
          behaviorPreferences,
          now,
          userId,
          id,
        );

      this.replaceAgentAssociations(
        id,
        now,
        partial.associatedSkillIds,
        partial.associatedToolIds,
        true,
      );
    });

    this.syncAgentMemoryPolicy(
      userId,
      id,
      partial.behaviorPreferences?.memoryRetention,
    );
    return this.getAgentById(userId, id)!;
  }

  public deleteAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }

    withImmediateTx(this.db, () => {
      this.db
        .prepare("DELETE FROM agents WHERE user_id = ? AND id = ?")
        .run(userId, id);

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
    });
  }

  public setActiveAgent(userId: string, id: string): void {
    const existing = this.getAgentById(userId, id);
    if (!existing) {
      throw new Error(`Agent not found: ${id}`);
    }

    withImmediateTx(this.db, () => {
      this.db
        .prepare("UPDATE agents SET is_active = 0 WHERE user_id = ?")
        .run(userId);
      this.db
        .prepare("UPDATE agents SET is_active = 1 WHERE user_id = ? AND id = ?")
        .run(userId, id);
    });
  }

  private replaceAgentAssociations(
    agentId: string,
    now: string,
    skillIds: string[] | undefined,
    toolIds: string[] | undefined,
    clearExisting: boolean,
  ): void {
    if (skillIds !== undefined) {
      if (clearExisting) {
        this.db
          .prepare("DELETE FROM agent_skills WHERE agent_id = ?")
          .run(agentId);
      }
      if (skillIds.length > 0) {
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_skills (agent_id, skill_id, created_at) VALUES (?, ?, ?)",
        );
        for (const skillId of skillIds) {
          stmt.run(agentId, skillId, now);
        }
      }
    }

    if (toolIds !== undefined) {
      if (clearExisting) {
        this.db
          .prepare("DELETE FROM agent_tools WHERE agent_id = ?")
          .run(agentId);
      }
      if (toolIds.length > 0) {
        const stmt = this.db.prepare(
          "INSERT OR IGNORE INTO agent_tools (agent_id, tool_id, created_at) VALUES (?, ?, ?)",
        );
        for (const toolId of toolIds) {
          stmt.run(agentId, toolId, now);
        }
      }
    }
  }

  private syncAgentMemoryPolicy(
    userId: string,
    agentId: string,
    memoryRetention: boolean | undefined,
  ): void {
    if (memoryRetention !== undefined && this.hasMigration005Tables()) {
      const enabled = memoryRetention !== false;
      this.autonomousMemory.policyService.updateAgentPolicy(userId, agentId, {
        memoryContextEnabled: enabled,
        memoryLearningEnabled: enabled,
      });
    }
  }

  private mapAgentRow(userId: string, row: SqliteRow): AgentProfile {
    const agentId = String(row.id);
    const skillRows = this.db
      .prepare("SELECT skill_id FROM agent_skills WHERE agent_id = ?")
      .all(agentId) as { skill_id: string }[];
    const toolRows = this.db
      .prepare("SELECT tool_id FROM agent_tools WHERE agent_id = ?")
      .all(agentId) as { tool_id: string }[];
    const ruleRows = this.db
      .prepare(
        "SELECT id FROM rules WHERE user_id = ? AND applicable_agent_id = ?",
      )
      .all(userId, agentId) as { id: string }[];

    let behaviorPreferences: AgentProfile["behaviorPreferences"] = {
      proactiveEngagement: true,
      memoryRetention: true,
      expressiveness: "standard",
    };
    try {
      if (
        typeof row.behavior_preferences === "string" &&
        row.behavior_preferences
      ) {
        behaviorPreferences = JSON.parse(
          row.behavior_preferences,
        ) as AgentProfile["behaviorPreferences"];
      }
    } catch {
      // Preserve default preferences if stored JSON is malformed
    }

    return {
      id: agentId,
      name: String(row.name || ""),
      description: String(row.description || ""),
      personality: String(row.personality || ""),
      conversationalStyle: String(row.conversational_style || ""),
      systemInstructions: String(row.system_instructions || ""),
      preferredProvider:
        row.preferred_provider as AgentProfile["preferredProvider"],
      preferredModel: String(row.preferred_model || ""),
      associatedSkillIds: skillRows.map((s) => s.skill_id),
      associatedRuleIds: ruleRows.map((r) => r.id),
      associatedToolIds: toolRows.map((t) => t.tool_id),
      behaviorPreferences,
    };
  }
}
