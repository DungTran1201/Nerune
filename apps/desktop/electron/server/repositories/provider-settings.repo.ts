import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AIProviderId,
  ModelConfigEntry,
  ModelConnection,
  ModelManagerPreferences,
  ModelParameters,
} from "@vrm/platform-contracts";
import {
  DEFAULT_MODEL_PARAMETERS,
  LOCAL_QWEN3_MODELS,
  sanitizeModelParameters,
} from "@vrm/shared";

const PROVIDER_DEFAULTS: Record<
  "gemini" | "openai" | "anthropic",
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

export class ProviderSettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  public listProviderSettings(userId: string): ModelConnection[] {
    const rows = this.db
      .prepare(
        `SELECT provider, selected_model, available_models, status, error_message
         FROM user_provider_settings WHERE user_id = ?`,
      )
      .all(userId) as any[];

    const providers: Array<"gemini" | "openai" | "anthropic"> = [
      "gemini",
      "openai",
      "anthropic",
    ];

    return providers.map((provider) => {
      const row = rows.find((r) => r.provider === provider);
      const def = PROVIDER_DEFAULTS[provider];

      let availableModels = def.available;
      if (row?.available_models) {
        try {
          const parsed = JSON.parse(row.available_models);
          if (Array.isArray(parsed) && parsed.length > 0) {
            availableModels = Array.from(new Set(parsed.map(String)));
          }
        } catch {
          // Preserve provider default models if JSON is malformed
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

  private hasTable(name: string): boolean {
    return Boolean(
      this.db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .get(name),
    );
  }

  public listModelConfigs(userId: string): ModelConfigEntry[] {
    if (!this.hasTable("user_model_configs")) return [];

    const rows = this.db
      .prepare(
        `SELECT provider, model_id, display_name, parameters_json, is_default, updated_at
         FROM user_model_configs WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .all(userId) as Array<Record<string, any>>;

    return rows.map((row) => this.mapModelConfigRow(row));
  }

  public getModelConfig(
    userId: string,
    provider: AIProviderId,
    modelId: string,
  ): ModelConfigEntry | null {
    if (!this.hasTable("user_model_configs")) return null;

    const row = this.db
      .prepare(
        `SELECT provider, model_id, display_name, parameters_json, is_default, updated_at
         FROM user_model_configs WHERE user_id = ? AND provider = ? AND model_id = ?`,
      )
      .get(userId, provider, modelId) as Record<string, any> | undefined;

    return row ? this.mapModelConfigRow(row) : null;
  }

  private mapModelConfigRow(row: Record<string, any>): ModelConfigEntry {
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
    if (!this.hasTable("user_model_preferences")) {
      return { autoFallbackToLocal: true, preferredFallbackModelId: null };
    }

    const row = this.db
      .prepare(
        `SELECT auto_fallback_to_local, preferred_fallback_model_id
         FROM user_model_preferences WHERE user_id = ?`,
      )
      .get(userId) as
      | {
          auto_fallback_to_local: number;
          preferred_fallback_model_id: string | null;
        }
      | undefined;

    if (!row) {
      return { autoFallbackToLocal: true, preferredFallbackModelId: null };
    }
    return {
      autoFallbackToLocal: Boolean(row.auto_fallback_to_local),
      preferredFallbackModelId: row.preferred_fallback_model_id || null,
    };
  }

  public saveModelManagerPreferences(
    userId: string,
    prefs: Partial<ModelManagerPreferences>,
  ): ModelManagerPreferences {
    const current = this.getModelManagerPreferences(userId);
    const next: ModelManagerPreferences = {
      autoFallbackToLocal:
        prefs.autoFallbackToLocal !== undefined
          ? Boolean(prefs.autoFallbackToLocal)
          : current.autoFallbackToLocal,
      preferredFallbackModelId:
        prefs.preferredFallbackModelId !== undefined
          ? prefs.preferredFallbackModelId || null
          : current.preferredFallbackModelId,
    };

    const now = new Date().toISOString();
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

    return next;
  }
}
