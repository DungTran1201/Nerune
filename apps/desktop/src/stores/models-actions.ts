import type {
  AIProviderId,
  HardwareEvaluationReport,
  LocalModelId,
  ModelConfigEntry,
  ModelManagerPreferences,
  ModelParameters,
} from "@vrm/platform-contracts";
import {
  DEFAULT_MODEL_PARAMETERS,
  LOCAL_QWEN3_MODELS,
  sanitizeModelParameters,
} from "@vrm/shared";
import type { StoreActionContext } from "./store-types.js";

/** Creates Model Manager, per-model config, hardware gate, and local Qwen3 actions. */
export function createModelManagerActions(ctx: StoreActionContext) {
  const { state, apiRequest } = ctx;
  let localDownloadPollTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleLocalDownloadPoll() {
    if (localDownloadPollTimer) {
      clearTimeout(localDownloadPollTimer);
      localDownloadPollTimer = null;
    }
    const hasActive = state.localModels.some(
      (m) => m.status === "downloading" || m.status === "verifying",
    );
    if (!hasActive) return;
    localDownloadPollTimer = setTimeout(async () => {
      try {
        const res = await apiRequest("/api/v1/models/local");
        if (Array.isArray(res?.models)) {
          state.localModels = res.models;
        }
        if (res?.hardwareReport) {
          state.hardwareReport = res.hardwareReport;
        }
      } catch {
        // Stop polling silently on network error
        return;
      }
      scheduleLocalDownloadPoll();
    }, 650);
  }

  async function fetchModelManagerState(refreshHardware = false) {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.modelManagerLoading = true;
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/manager");
      if (Array.isArray(res?.connections) && res.connections.length > 0) {
        state.modelConnections = res.connections;
      }
      if (Array.isArray(res?.modelConfigs)) {
        state.modelConfigs = res.modelConfigs;
      }
      if (res?.preferences) {
        state.modelPreferences = res.preferences;
      }
      if (Array.isArray(res?.localModels)) {
        state.localModels = res.localModels;
      }
      if (res?.hardwareReport) {
        state.hardwareReport = res.hardwareReport;
      }
      if (refreshHardware) {
        await evaluateHardware();
      }
      scheduleLocalDownloadPoll();
      return res;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Failed to load Model Manager state";
      return null;
    } finally {
      state.modelManagerLoading = false;
    }
  }

  async function evaluateHardware(): Promise<HardwareEvaluationReport | null> {
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/local?refresh=1");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
      if (res?.hardwareReport) {
        state.hardwareReport = res.hardwareReport;
        return res.hardwareReport as HardwareEvaluationReport;
      }
      return null;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Hardware compatibility check failed";
      return null;
    }
  }

  function getModelParameters(
    provider: AIProviderId,
    modelId: string,
  ): ModelParameters {
    const saved = state.modelConfigs.find(
      (c) => c.provider === provider && c.modelId === modelId,
    );
    if (saved) return { ...saved.parameters };
    if (provider === "local") {
      const spec = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId);
      if (spec) return { ...spec.defaultParameters };
    }
    return { ...DEFAULT_MODEL_PARAMETERS };
  }

  async function saveModelConfig(
    provider: AIProviderId,
    modelId: string,
    parameters: Partial<ModelParameters>,
    displayName?: string,
    isDefault = false,
  ): Promise<ModelConfigEntry | null> {
    const base = getModelParameters(provider, modelId);
    const sanitized = sanitizeModelParameters(parameters, base);
    state.modelManagerError = null;
    const optimistic: ModelConfigEntry = {
      provider,
      modelId,
      displayName,
      parameters: sanitized,
      isDefault,
      updatedAt: new Date().toISOString(),
    };
    const prevConfigs = JSON.parse(JSON.stringify(state.modelConfigs));
    const idx = state.modelConfigs.findIndex(
      (c) => c.provider === provider && c.modelId === modelId,
    );
    if (idx !== -1) {
      state.modelConfigs[idx] = optimistic;
    } else {
      state.modelConfigs.push(optimistic);
    }

    if (!state.isAuthenticated || state.isGuest) {
      return optimistic;
    }

    try {
      const res = await apiRequest("/api/v1/models/config", {
        method: "PUT",
        body: JSON.stringify({
          provider,
          modelId,
          displayName,
          parameters: sanitized,
          isDefault,
        }),
      });
      if (res?.config) {
        const targetIdx = state.modelConfigs.findIndex(
          (c) => c.provider === provider && c.modelId === modelId,
        );
        if (targetIdx !== -1) {
          state.modelConfigs[targetIdx] = res.config;
        }
        return res.config as ModelConfigEntry;
      }
      return optimistic;
    } catch (err: any) {
      state.modelConfigs = prevConfigs;
      state.modelManagerError =
        err?.message || "Failed to save model parameters";
      throw err;
    }
  }

  async function resetModelConfig(provider: AIProviderId, modelId: string) {
    state.modelManagerError = null;
    const prevConfigs = JSON.parse(JSON.stringify(state.modelConfigs));
    state.modelConfigs = state.modelConfigs.filter(
      (c) => !(c.provider === provider && c.modelId === modelId),
    );
    if (!state.isAuthenticated || state.isGuest) return;
    try {
      await apiRequest(
        `/api/v1/models/config?provider=${encodeURIComponent(provider)}&modelId=${encodeURIComponent(modelId)}`,
        { method: "DELETE" },
      );
    } catch (err: any) {
      state.modelConfigs = prevConfigs;
      state.modelManagerError =
        err?.message || "Failed to reset model parameters";
      throw err;
    }
  }

  async function updateModelManagerPreferences(
    patch: Partial<ModelManagerPreferences>,
  ): Promise<ModelManagerPreferences> {
    const prev = { ...state.modelPreferences };
    state.modelPreferences = { ...state.modelPreferences, ...patch };
    if (!state.isAuthenticated || state.isGuest) {
      return state.modelPreferences;
    }
    try {
      const res = await apiRequest("/api/v1/models/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (res?.preferences) {
        state.modelPreferences = res.preferences;
      }
      return state.modelPreferences;
    } catch (err: any) {
      state.modelPreferences = prev;
      state.modelManagerError =
        err?.message || "Failed to update fallback preferences";
      throw err;
    }
  }

  async function downloadLocalModel(modelId: LocalModelId) {
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/local/download", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      if (res?.model) {
        const idx = state.localModels.findIndex((m) => m.id === modelId);
        if (idx !== -1) {
          state.localModels[idx] = res.model;
        }
      }
      scheduleLocalDownloadPoll();
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to start download for ${modelId}`;
      throw err;
    }
  }

  async function cancelLocalModelDownload(modelId: LocalModelId) {
    state.modelManagerError = null;
    try {
      await apiRequest("/api/v1/models/local/cancel", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      const res = await apiRequest("/api/v1/models/local");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to cancel download for ${modelId}`;
      throw err;
    }
  }

  async function deleteLocalModel(modelId: LocalModelId) {
    state.modelManagerError = null;
    try {
      await apiRequest(`/api/v1/models/local/${encodeURIComponent(modelId)}`, {
        method: "DELETE",
      });
      const res = await apiRequest("/api/v1/models/local");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to delete local model ${modelId}`;
      throw err;
    }
  }

  async function testConnection(provider: "gemini" | "openai" | "anthropic") {
    const conn = state.modelConnections.find((c) => c.provider === provider);
    if (!conn) return;

    const secret = state.secrets.find((s) => s.provider === provider);
    if (!secret) {
      conn.status = "not_configured";
      conn.errorMessage =
        "No API key found in Hardware Key Vault. Add key in AI Keys.";
      return;
    }

    conn.status = "authenticated";
    conn.errorMessage = undefined;

    try {
      const res = await apiRequest("/api/v1/providers/test", {
        method: "POST",
        body: JSON.stringify({
          provider,
          selectedModel: conn.selectedModel,
        }),
      });

      if (res.success) {
        conn.status = "ready";
        if (res.availableModels && res.availableModels.length > 0) {
          conn.availableModels = res.availableModels;
        }
      } else {
        conn.status = "error";
        conn.errorMessage = res.errorMessage || "Provider verification failed";
      }
    } catch (err: any) {
      conn.status = "error";
      conn.errorMessage = err.message || "Failed to verify provider connection";
    }
  }

  return {
    testConnection,
    fetchModelManagerState,
    evaluateHardware,
    getModelParameters,
    saveModelConfig,
    resetModelConfig,
    updateModelManagerPreferences,
    downloadLocalModel,
    cancelLocalModelDownload,
    deleteLocalModel,
  };
}
