import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentMemoryPolicyDTO,
  ClaimSynapseRelType,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemoryGraphPreferencesDTO,
  SensitiveMemoryPolicy,
  UserMemoryProfileDTO,
  VisibilityScope,
} from "@vrm/platform-contracts";

export const DEFAULT_GRAPH_PREFERENCES: MemoryGraphPreferencesDTO = {
  partitionBy: "topic",
  labelDensity: "focused",
  showSynapses: true,
  showRegionHalos: true,
  showDocumentRoots: false,
  maxVisibleNodes: 600,
  hiddenSynapseTypes: [],
};

const VALID_PARTITION_MODES = new Set<MemoryGraphPartitionMode>([
  "topic",
  "type",
  "content",
  "trust",
  "visibility",
  "agent",
]);
const VALID_LABEL_DENSITIES = new Set<MemoryGraphLabelDensity>([
  "focused",
  "balanced",
  "all",
]);
const VALID_SYNAPSE_REL_TYPES = new Set<ClaimSynapseRelType>([
  "supports",
  "contradicts",
  "refines",
  "temporal_next",
  "co_occurs",
  "depends_on",
]);

function normalizeGraphPreferences(raw: unknown): MemoryGraphPreferencesDTO {
  let obj: Record<string, unknown> = {};
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      // Fallback cleanly on corrupt JSON
    }
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }

  const rawMaxNodes = Number(obj.maxVisibleNodes);
  const maxVisibleNodes = Number.isFinite(rawMaxNodes)
    ? Math.max(100, Math.min(2000, Math.round(rawMaxNodes)))
    : DEFAULT_GRAPH_PREFERENCES.maxVisibleNodes;

  const hiddenSynapseTypes = Array.isArray(obj.hiddenSynapseTypes)
    ? Array.from(
        new Set(
          obj.hiddenSynapseTypes.filter((t): t is ClaimSynapseRelType =>
            VALID_SYNAPSE_REL_TYPES.has(t as ClaimSynapseRelType),
          ),
        ),
      )
    : [];

  return {
    partitionBy: VALID_PARTITION_MODES.has(
      obj.partitionBy as MemoryGraphPartitionMode,
    )
      ? (obj.partitionBy as MemoryGraphPartitionMode)
      : DEFAULT_GRAPH_PREFERENCES.partitionBy,
    labelDensity: VALID_LABEL_DENSITIES.has(
      obj.labelDensity as MemoryGraphLabelDensity,
    )
      ? (obj.labelDensity as MemoryGraphLabelDensity)
      : DEFAULT_GRAPH_PREFERENCES.labelDensity,
    showSynapses:
      typeof obj.showSynapses === "boolean"
        ? obj.showSynapses
        : DEFAULT_GRAPH_PREFERENCES.showSynapses,
    showRegionHalos:
      typeof obj.showRegionHalos === "boolean"
        ? obj.showRegionHalos
        : DEFAULT_GRAPH_PREFERENCES.showRegionHalos,
    showDocumentRoots:
      typeof obj.showDocumentRoots === "boolean"
        ? obj.showDocumentRoots
        : DEFAULT_GRAPH_PREFERENCES.showDocumentRoots,
    maxVisibleNodes,
    hiddenSynapseTypes,
  };
}

function mapProfileRow(r: any): UserMemoryProfileDTO {
  return {
    userId: r.user_id,
    globalLearningEnabled: Boolean(r.global_learning_enabled),
    globalMemoryUsageEnabled: Boolean(r.global_memory_usage_enabled),
    sensitiveMemoryPolicy: r.sensitive_memory_policy as SensitiveMemoryPolicy,
    softForgetRetentionDays: Number(r.soft_forget_retention_days),
    graphPreferences: normalizeGraphPreferences(r.graph_preferences_json),
    updatedAt: r.updated_at,
  };
}

function mapAgentPolicyRow(r: any): AgentMemoryPolicyDTO {
  return {
    id: r.id,
    userId: r.user_id,
    agentId: r.agent_id,
    memoryContextEnabled: Boolean(r.memory_context_enabled),
    memoryLearningEnabled: Boolean(r.memory_learning_enabled),
    defaultVisibilityScope: r.default_visibility_scope as Exclude<
      VisibilityScope,
      "user_private"
    >,
    updatedAt: r.updated_at,
  };
}

export class MemoryPolicyRepository {
  constructor(private readonly db: DatabaseSync) {}

  public getOrCreateProfile(userId: string): UserMemoryProfileDTO {
    const existing = this.db
      .prepare("SELECT * FROM user_memory_profiles WHERE user_id = ?")
      .get(userId) as any;
    if (existing) return mapProfileRow(existing);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_memory_profiles (
          user_id, global_learning_enabled, global_memory_usage_enabled,
          sensitive_memory_policy, soft_forget_retention_days, graph_preferences_json, updated_at
        ) VALUES (?, 1, 1, 'redact', 30, '{}', ?)`,
      )
      .run(userId, now);

    const row = this.db
      .prepare("SELECT * FROM user_memory_profiles WHERE user_id = ?")
      .get(userId) as any;
    return mapProfileRow(row);
  }

  public updateProfile(
    userId: string,
    patch: Partial<{
      globalLearningEnabled: boolean;
      globalMemoryUsageEnabled: boolean;
      sensitiveMemoryPolicy: SensitiveMemoryPolicy;
      softForgetRetentionDays: number;
      graphPreferences: Partial<MemoryGraphPreferencesDTO>;
    }>,
  ): UserMemoryProfileDTO {
    const cur = this.getOrCreateProfile(userId);
    const now = new Date().toISOString();
    const nextLearning =
      patch.globalLearningEnabled !== undefined
        ? patch.globalLearningEnabled
        : cur.globalLearningEnabled;
    const nextUsage =
      patch.globalMemoryUsageEnabled !== undefined
        ? patch.globalMemoryUsageEnabled
        : cur.globalMemoryUsageEnabled;
    const nextSensitive =
      patch.sensitiveMemoryPolicy ?? cur.sensitiveMemoryPolicy;
    const nextDays =
      patch.softForgetRetentionDays !== undefined
        ? Math.max(1, Math.min(365, Math.floor(patch.softForgetRetentionDays)))
        : cur.softForgetRetentionDays;
    const nextGraphPrefs = normalizeGraphPreferences({
      ...(cur.graphPreferences ?? DEFAULT_GRAPH_PREFERENCES),
      ...(patch.graphPreferences ?? {}),
    });

    this.db
      .prepare(
        `UPDATE user_memory_profiles
         SET global_learning_enabled = ?,
             global_memory_usage_enabled = ?,
             sensitive_memory_policy = ?,
             soft_forget_retention_days = ?,
             graph_preferences_json = ?,
             updated_at = ?
         WHERE user_id = ?`,
      )
      .run(
        nextLearning ? 1 : 0,
        nextUsage ? 1 : 0,
        nextSensitive,
        nextDays,
        JSON.stringify(nextGraphPrefs),
        now,
        userId,
      );

    return this.getOrCreateProfile(userId);
  }

  public getOrCreateAgentPolicy(
    userId: string,
    agentId: string,
  ): AgentMemoryPolicyDTO {
    const existing = this.db
      .prepare(
        "SELECT * FROM agent_memory_policies WHERE user_id = ? AND agent_id = ?",
      )
      .get(userId, agentId) as any;
    if (existing) return mapAgentPolicyRow(existing);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO agent_memory_policies (
          id, user_id, agent_id, memory_context_enabled,
          memory_learning_enabled, default_visibility_scope, updated_at
        ) VALUES (?, ?, ?, 1, 1, 'user_global', ?)`,
      )
      .run(`amp_${crypto.randomUUID()}`, userId, agentId, now);

    const row = this.db
      .prepare(
        "SELECT * FROM agent_memory_policies WHERE user_id = ? AND agent_id = ?",
      )
      .get(userId, agentId) as any;
    return mapAgentPolicyRow(row);
  }

  public updateAgentPolicy(
    userId: string,
    agentId: string,
    patch: Partial<{
      memoryContextEnabled: boolean;
      memoryLearningEnabled: boolean;
      defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
    }>,
  ): AgentMemoryPolicyDTO {
    const cur = this.getOrCreateAgentPolicy(userId, agentId);
    const now = new Date().toISOString();
    const nextContext =
      patch.memoryContextEnabled !== undefined
        ? patch.memoryContextEnabled
        : cur.memoryContextEnabled;
    const nextLearning =
      patch.memoryLearningEnabled !== undefined
        ? patch.memoryLearningEnabled
        : cur.memoryLearningEnabled;
    const nextScope =
      patch.defaultVisibilityScope ?? cur.defaultVisibilityScope;

    this.db
      .prepare(
        `UPDATE agent_memory_policies
         SET memory_context_enabled = ?,
             memory_learning_enabled = ?,
             default_visibility_scope = ?,
             updated_at = ?
         WHERE user_id = ? AND agent_id = ?`,
      )
      .run(
        nextContext ? 1 : 0,
        nextLearning ? 1 : 0,
        nextScope,
        now,
        userId,
        agentId,
      );

    return this.getOrCreateAgentPolicy(userId, agentId);
  }

  public listAgentPolicies(userId: string): AgentMemoryPolicyDTO[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM agent_memory_policies WHERE user_id = ? ORDER BY updated_at DESC",
      )
      .all(userId) as any[];
    return rows.map(mapAgentPolicyRow);
  }

  public getEffectivePolicy(
    userId: string,
    agentId?: string | null,
    options: { incognito?: boolean } = {},
  ): {
    effectiveUsage: boolean;
    effectiveLearning: boolean;
    sensitiveMemoryPolicy: SensitiveMemoryPolicy;
    defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
  } {
    const profile = this.getOrCreateProfile(userId);
    const agentPolicy = agentId
      ? this.getOrCreateAgentPolicy(userId, agentId)
      : null;
    const notIncognito = !options.incognito;

    return {
      effectiveUsage:
        profile.globalMemoryUsageEnabled &&
        (agentPolicy ? agentPolicy.memoryContextEnabled : true) &&
        notIncognito,
      effectiveLearning:
        profile.globalLearningEnabled &&
        (agentPolicy ? agentPolicy.memoryLearningEnabled : true) &&
        notIncognito,
      sensitiveMemoryPolicy: profile.sensitiveMemoryPolicy,
      defaultVisibilityScope:
        agentPolicy?.defaultVisibilityScope ?? "user_global",
    };
  }
}
