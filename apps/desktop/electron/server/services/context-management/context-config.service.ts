import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AIProviderId,
  ContextCompressionStrategy,
  ContextManagementConfig,
  ContextManagementPartialConfig,
  ContextManagementScope,
  ContextManagementScopedRecord,
  ResolvedContextManagementConfig,
} from "@vrm/platform-contracts";
import {
  DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
  sanitizeContextManagementConfig,
  sanitizeContextManagementOverride,
} from "@vrm/shared";

interface ConfigRow {
  id: string;
  user_id: string;
  scope: ContextManagementScope;
  target_key: string;
  enabled: number | null;
  conversation_steps: number | null;
  token_budget: number | null;
  compression_strategy: ContextCompressionStrategy | null;
  incremental_compression: number | null;
  preserve_goals: number | null;
  preserve_decisions: number | null;
  preserve_constraints: number | null;
  preserve_facts: number | null;
  created_at: string;
  updated_at: string;
}

export function buildModelTargetKey(
  provider: AIProviderId | string,
  modelId: string,
): string {
  return `${String(provider).trim()}:${modelId.trim()}`;
}

function rowToPartialConfig(row: ConfigRow): ContextManagementPartialConfig {
  const out: ContextManagementPartialConfig = {};
  if (row.enabled !== null && row.enabled !== undefined) {
    out.enabled = Boolean(row.enabled);
  }
  if (row.conversation_steps !== null && row.conversation_steps !== undefined) {
    out.conversationSteps = row.conversation_steps;
  }
  if (row.token_budget !== null && row.token_budget !== undefined) {
    out.tokenBudget = row.token_budget;
  }
  if (row.compression_strategy) {
    out.compressionStrategy = row.compression_strategy;
  }
  if (
    row.incremental_compression !== null &&
    row.incremental_compression !== undefined
  ) {
    out.incrementalCompression = Boolean(row.incremental_compression);
  }
  if (row.preserve_goals !== null && row.preserve_goals !== undefined) {
    out.preserveGoals = Boolean(row.preserve_goals);
  }
  if (row.preserve_decisions !== null && row.preserve_decisions !== undefined) {
    out.preserveDecisions = Boolean(row.preserve_decisions);
  }
  if (
    row.preserve_constraints !== null &&
    row.preserve_constraints !== undefined
  ) {
    out.preserveConstraints = Boolean(row.preserve_constraints);
  }
  if (row.preserve_facts !== null && row.preserve_facts !== undefined) {
    out.preserveFacts = Boolean(row.preserve_facts);
  }
  return out;
}

function rowToScopedRecord(row: ConfigRow): ContextManagementScopedRecord {
  return {
    id: row.id,
    userId: row.user_id,
    scope: row.scope,
    targetKey: row.target_key,
    config: rowToPartialConfig(row),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Manages Global, Model, and Conversation Context Management configurations
 * in SQLite and resolves effective settings via precedence:
 * Conversation Override -> Model Configuration -> Global Default.
 */
export class ContextConfigService {
  constructor(private readonly db: DatabaseSync) {}

  private hasTable(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'context_management_configs'",
      )
      .get();
    return Boolean(row);
  }

  public getScopedRecord(
    userId: string,
    scope: ContextManagementScope,
    targetKey: string,
  ): ContextManagementScopedRecord | null {
    if (!this.hasTable()) return null;
    const row = this.db
      .prepare(
        `SELECT * FROM context_management_configs
         WHERE user_id = ? AND scope = ? AND target_key = ?`,
      )
      .get(userId, scope, targetKey) as ConfigRow | undefined;
    return row ? rowToScopedRecord(row) : null;
  }

  public getGlobalConfig(userId: string): ContextManagementConfig {
    const rec = this.getScopedRecord(userId, "global", "default");
    if (!rec) return { ...DEFAULT_CONTEXT_MANAGEMENT_CONFIG };
    return sanitizeContextManagementConfig(
      rec.config,
      DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
    );
  }

  public listScopedOverrides(
    userId: string,
    scope: "model" | "conversation",
  ): ContextManagementScopedRecord[] {
    if (!this.hasTable()) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM context_management_configs
         WHERE user_id = ? AND scope = ?
         ORDER BY updated_at DESC`,
      )
      .all(userId, scope) as unknown as ConfigRow[];
    return rows.map(rowToScopedRecord);
  }

  public upsertConfig(
    userId: string,
    scope: ContextManagementScope,
    targetKey: string,
    rawConfig: ContextManagementPartialConfig,
  ): ContextManagementScopedRecord {
    const cleanTargetKey =
      scope === "global" ? "default" : targetKey.trim().slice(0, 200);
    if (!cleanTargetKey) {
      throw new Error("targetKey is required for non-global context config");
    }

    const now = new Date().toISOString();
    const existing = this.getScopedRecord(userId, scope, cleanTargetKey);

    const sanitizedPartial =
      scope === "global"
        ? sanitizeContextManagementConfig(
            rawConfig,
            existing
              ? sanitizeContextManagementConfig(existing.config)
              : DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
          )
        : sanitizeContextManagementOverride({
            ...(existing?.config || {}),
            ...rawConfig,
          });

    const id = existing?.id || `ctx_cfg_${crypto.randomUUID()}`;
    const createdAt = existing?.createdAt || now;

    const toIntOrNull = (val: boolean | undefined): number | null =>
      val === undefined ? null : val ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO context_management_configs (
          id, user_id, scope, target_key,
          enabled, conversation_steps, token_budget, compression_strategy,
          incremental_compression, preserve_goals, preserve_decisions,
          preserve_constraints, preserve_facts, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, scope, target_key) DO UPDATE SET
          enabled = excluded.enabled,
          conversation_steps = excluded.conversation_steps,
          token_budget = excluded.token_budget,
          compression_strategy = excluded.compression_strategy,
          incremental_compression = excluded.incremental_compression,
          preserve_goals = excluded.preserve_goals,
          preserve_decisions = excluded.preserve_decisions,
          preserve_constraints = excluded.preserve_constraints,
          preserve_facts = excluded.preserve_facts,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        userId,
        scope,
        cleanTargetKey,
        toIntOrNull(sanitizedPartial.enabled),
        sanitizedPartial.conversationSteps ?? null,
        sanitizedPartial.tokenBudget ?? null,
        sanitizedPartial.compressionStrategy ?? null,
        toIntOrNull(sanitizedPartial.incrementalCompression),
        toIntOrNull(sanitizedPartial.preserveGoals),
        toIntOrNull(sanitizedPartial.preserveDecisions),
        toIntOrNull(sanitizedPartial.preserveConstraints),
        toIntOrNull(sanitizedPartial.preserveFacts),
        createdAt,
        now,
      );

    return this.getScopedRecord(userId, scope, cleanTargetKey)!;
  }

  public deleteOverride(
    userId: string,
    scope: "model" | "conversation",
    targetKey: string,
  ): boolean {
    if (!this.hasTable()) return false;
    const res = this.db
      .prepare(
        `DELETE FROM context_management_configs
         WHERE user_id = ? AND scope = ? AND target_key = ?`,
      )
      .run(userId, scope, targetKey.trim());
    return Number(res.changes || 0) > 0;
  }

  public resolveEffectiveConfig(
    userId: string,
    provider?: AIProviderId | string,
    modelId?: string,
    conversationId?: string,
  ): ResolvedContextManagementConfig {
    const globalConfig = this.getGlobalConfig(userId);
    const modelTargetKey =
      provider && modelId ? buildModelTargetKey(provider, modelId) : undefined;
    const modelRec = modelTargetKey
      ? this.getScopedRecord(userId, "model", modelTargetKey)
      : null;
    const convRec = conversationId
      ? this.getScopedRecord(userId, "conversation", conversationId)
      : null;

    const merged: ContextManagementPartialConfig = {
      ...globalConfig,
      ...(modelRec?.config || {}),
      ...(convRec?.config || {}),
    };

    const effective = sanitizeContextManagementConfig(merged, globalConfig);

    let activeSource: ContextManagementScope = "global";
    if (convRec && Object.keys(convRec.config).length > 0) {
      activeSource = "conversation";
    } else if (modelRec && Object.keys(modelRec.config).length > 0) {
      activeSource = "model";
    }

    return {
      effective,
      activeSource,
      hasModelOverride: Boolean(modelRec),
      hasConversationOverride: Boolean(convRec),
      ...(modelTargetKey ? { modelTargetKey } : {}),
      ...(conversationId ? { conversationId } : {}),
    };
  }
}
