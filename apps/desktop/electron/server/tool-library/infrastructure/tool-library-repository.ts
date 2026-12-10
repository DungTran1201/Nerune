import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  SolarisToolConfiguration,
  SolarisToolTestRun,
} from "@vrm/platform-contracts";

const MAX_HISTORY_PER_TOOL = 25;

export class ToolLibraryRepository {
  constructor(private readonly db: DatabaseSync) {}

  public getConfiguration(
    userId: string,
    toolId: string,
  ): SolarisToolConfiguration | null {
    const row = this.db
      .prepare(
        `SELECT user_id, tool_id, config_json, schema_version, updated_at
         FROM solaris_tool_configs
         WHERE user_id = ? AND tool_id = ?`,
      )
      .get(userId, toolId) as
      | {
          user_id: string;
          tool_id: string;
          config_json: string;
          schema_version: number;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;

    let values: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.config_json);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        values = parsed as Record<string, unknown>;
      }
    } catch {
      values = {};
    }

    return {
      toolId: row.tool_id,
      userId: row.user_id,
      values,
      schemaVersion: row.schema_version,
      updatedAt: row.updated_at,
    };
  }

  public listConfigurations(userId: string): SolarisToolConfiguration[] {
    const rows = this.db
      .prepare(
        `SELECT user_id, tool_id, config_json, schema_version, updated_at
         FROM solaris_tool_configs
         WHERE user_id = ?`,
      )
      .all(userId) as Array<{
      user_id: string;
      tool_id: string;
      config_json: string;
      schema_version: number;
      updated_at: string;
    }>;

    return rows.map((row) => {
      let values: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(row.config_json);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          values = parsed as Record<string, unknown>;
        }
      } catch {
        values = {};
      }
      return {
        toolId: row.tool_id,
        userId: row.user_id,
        values,
        schemaVersion: row.schema_version,
        updatedAt: row.updated_at,
      };
    });
  }

  public upsertConfiguration(
    userId: string,
    toolId: string,
    values: Record<string, unknown>,
    schemaVersion = 1,
  ): SolarisToolConfiguration {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO solaris_tool_configs (user_id, tool_id, config_json, schema_version, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, tool_id) DO UPDATE SET
           config_json = excluded.config_json,
           schema_version = excluded.schema_version,
           updated_at = excluded.updated_at`,
      )
      .run(userId, toolId, JSON.stringify(values), schemaVersion, now);

    return {
      toolId,
      userId,
      values: { ...values },
      schemaVersion,
      updatedAt: now,
    };
  }

  public deleteConfiguration(userId: string, toolId: string): boolean {
    const res = this.db
      .prepare(
        "DELETE FROM solaris_tool_configs WHERE user_id = ? AND tool_id = ?",
      )
      .run(userId, toolId);
    return Number(res.changes ?? 0) > 0;
  }

  public recordTestRun(params: {
    userId: string;
    toolId: string;
    status: "success" | "error";
    durationMs: number;
    inputSummary: Record<string, unknown>;
    resultSummary: Record<string, unknown>;
    errorCode?: string | null;
    errorMessage?: string | null;
  }): SolarisToolTestRun {
    const id = `solrun_${crypto.randomUUID()}`;
    const executedAt = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO solaris_tool_test_runs (
           id, user_id, tool_id, status, duration_ms,
           input_summary_json, result_summary_json,
           error_code, error_message, executed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.userId,
        params.toolId,
        params.status,
        Math.max(0, Math.round(params.durationMs)),
        JSON.stringify(params.inputSummary),
        JSON.stringify(params.resultSummary),
        params.errorCode ?? null,
        params.errorMessage ?? null,
        executedAt,
      );

    // Prune older test runs beyond MAX_HISTORY_PER_TOOL
    this.db
      .prepare(
        `DELETE FROM solaris_tool_test_runs
         WHERE user_id = ? AND tool_id = ?
           AND id NOT IN (
             SELECT id FROM solaris_tool_test_runs
             WHERE user_id = ? AND tool_id = ?
             ORDER BY executed_at DESC
             LIMIT ?
           )`,
      )
      .run(
        params.userId,
        params.toolId,
        params.userId,
        params.toolId,
        MAX_HISTORY_PER_TOOL,
      );

    return {
      id,
      toolId: params.toolId,
      status: params.status,
      durationMs: Math.max(0, Math.round(params.durationMs)),
      inputSummary: params.inputSummary,
      resultSummary: params.resultSummary,
      errorCode: params.errorCode ?? null,
      errorMessage: params.errorMessage ?? null,
      executedAt,
    };
  }

  public listTestRuns(
    userId: string,
    toolId: string,
    limit = 12,
  ): SolarisToolTestRun[] {
    const capped = Math.max(
      1,
      Math.min(MAX_HISTORY_PER_TOOL, Math.floor(limit)),
    );
    const rows = this.db
      .prepare(
        `SELECT id, tool_id, status, duration_ms,
                input_summary_json, result_summary_json,
                error_code, error_message, executed_at
         FROM solaris_tool_test_runs
         WHERE user_id = ? AND tool_id = ?
         ORDER BY executed_at DESC
         LIMIT ?`,
      )
      .all(userId, toolId, capped) as Array<{
      id: string;
      tool_id: string;
      status: "success" | "error";
      duration_ms: number;
      input_summary_json: string;
      result_summary_json: string;
      error_code: string | null;
      error_message: string | null;
      executed_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      toolId: row.tool_id,
      status: row.status,
      durationMs: row.duration_ms,
      inputSummary: safeJsonObject(row.input_summary_json),
      resultSummary: safeJsonObject(row.result_summary_json),
      errorCode: row.error_code,
      errorMessage: row.error_message,
      executedAt: row.executed_at,
    }));
  }
}

function safeJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return {};
}
