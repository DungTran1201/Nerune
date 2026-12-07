import type { AIProviderId } from "@vrm/platform-contracts";
import type { AuthService } from "../auth-service.js";
import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import type { HardwareEvaluatorService } from "../services/hardware-evaluator.service.js";
import {
  LocalModelGateError,
  type LocalModelManagerService,
} from "../services/local-model-manager.service.js";
import type { ModelUsageService } from "../services/model-usage.service.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("ProvidersRoutes");

const VALID_PROVIDERS = new Set<AIProviderId>([
  "gemini",
  "openai",
  "anthropic",
  "local",
]);

/**
 * Handles provider model configuration, API key connectivity verification,
 * per-model parameter tuning, hardware compatibility evaluation, and local Qwen3 management.
 */
export async function handleProvidersRoutes(
  ctx: HttpRequestContext,
  authService: AuthService,
  companionRepo: CompanionRepository,
  runtime: RuntimeLifecycleManager,
  modelServices?: {
    hardwareEvaluator: HardwareEvaluatorService;
    localModelManager: LocalModelManagerService;
    modelUsageService?: ModelUsageService;
  },
): Promise<boolean> {
  const {
    method,
    url,
    pathname,
    body,
    correlationId,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;
  if (!sessionUser) return false;
  const userId = sessionUser.user.id;

  if (method === "GET" && pathname === "/api/v1/providers/settings") {
    const connections = companionRepo.listProviderSettings(userId);
    sendJson(200, { connections }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/providers/settings") {
    if (!body.provider || !body.selectedModel) {
      sendError(
        400,
        "invalid_payload",
        "provider and selectedModel are required",
      );
      return true;
    }
    const updated = companionRepo.saveProviderSettings(userId, body);
    sendJson(200, updated, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/providers/test") {
    const provider = body.provider;
    if (!provider) {
      sendError(400, "missing_provider", "Provider identifier is required");
      return true;
    }
    const decryptedKey = authService.getDecryptedSecret(userId, provider);
    if (!decryptedKey) {
      sendError(
        400,
        "no_secret",
        "No API key found in Hardware Key Vault. Add key in Model Manager.",
      );
      return true;
    }

    const requestId = `prov_test_${Date.now()}`;
    const tracked = runtime.requestRegistry.beginRequest({
      requestId,
      userId,
      correlationId,
      kind: "provider_test",
      timeoutMs: 15000,
    });

    try {
      logger.info("provider_test_started", {
        system: "TS-ControlPlane",
        service: `AIRuntimeGateway(${runtime.gateway.name}).testProviderConnection`,
        correlationId,
        requestId,
        input: {
          provider,
          selectedModel: body.selectedModel || "default",
        },
      });

      const testRes = await runtime.gateway.testProviderConnection({
        requestId,
        correlationId,
        provider,
        apiKey: decryptedKey,
        signal: tracked.controller.signal,
      });

      tracked.cleanup(!testRes.success);
      companionRepo.saveProviderSettings(userId, {
        provider,
        selectedModel: body.selectedModel || "default",
        availableModels: testRes.availableModels,
        status: testRes.success ? "ready" : "error",
        errorMessage: testRes.errorMessage,
      });

      logger.info("provider_test_completed", {
        system: "TS-ControlPlane",
        service: `AIRuntimeGateway(${runtime.gateway.name}).testProviderConnection`,
        correlationId,
        requestId,
        durationMs: testRes.latencyMs,
        output: {
          provider,
          success: testRes.success,
          modelCount: testRes.availableModels?.length ?? 0,
          errorMessage: testRes.errorMessage,
        },
      });

      sendJson(200, testRes, rateHeaders);
    } catch (err: any) {
      tracked.cleanup(true);
      companionRepo.saveProviderSettings(userId, {
        provider,
        selectedModel: body.selectedModel || "default",
        status: "error",
        errorMessage: err?.message,
      });
      logger.error("provider_test_failed", {
        system: "TS-ControlPlane",
        service: `AIRuntimeGateway(${runtime.gateway.name}).testProviderConnection`,
        correlationId,
        requestId,
        input: { provider },
        output: { errorMessage: err?.message },
      });
      sendError(
        500,
        "provider_test_failed",
        err?.message || "Failed to test provider connection",
      );
    }
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/models/manager") {
    const connections = companionRepo.listProviderSettings(userId);
    const modelConfigs = companionRepo.listModelConfigs(userId);
    const preferences = companionRepo.getModelManagerPreferences(userId);
    const secrets = authService.getSecrets(userId);
    const localSnapshot = modelServices
      ? await modelServices.localModelManager.listModels()
      : { models: [], hardwareReport: null };

    sendJson(
      200,
      {
        connections,
        secrets,
        modelConfigs,
        preferences,
        localModels: localSnapshot.models,
        hardwareReport: localSnapshot.hardwareReport,
      },
      rateHeaders,
    );
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/models/usage") {
    const windowRaw = url.searchParams.get("window") || "24h";
    const windowParam =
      windowRaw === "1h" ||
      windowRaw === "24h" ||
      windowRaw === "7d" ||
      windowRaw === "30d"
        ? windowRaw
        : "24h";
    if (!modelServices?.modelUsageService) {
      sendError(
        503,
        "model_usage_unavailable",
        "Model usage telemetry service is not initialized",
      );
      return true;
    }
    const dashboard = modelServices.modelUsageService.getUsageDashboard(
      userId,
      windowParam,
    );
    sendJson(200, dashboard, rateHeaders);
    return true;
  }

  if (method === "PUT" && pathname === "/api/v1/models/quotas") {
    if (!modelServices?.modelUsageService) {
      sendError(
        503,
        "model_usage_unavailable",
        "Model usage telemetry service is not initialized",
      );
      return true;
    }
    const provider = String(body.provider || "") as AIProviderId;
    if (!VALID_PROVIDERS.has(provider)) {
      sendError(400, "invalid_payload", "Valid provider is required");
      return true;
    }
    const modelId =
      typeof body.modelId === "string" && body.modelId.trim()
        ? body.modelId.trim().slice(0, 120)
        : "*";
    const quota = modelServices.modelUsageService.upsertQuotaConfig(userId, {
      provider,
      modelId,
      dailyTokenLimit:
        body.dailyTokenLimit === null ||
        typeof body.dailyTokenLimit === "number"
          ? body.dailyTokenLimit
          : undefined,
      monthlyTokenLimit:
        body.monthlyTokenLimit === null ||
        typeof body.monthlyTokenLimit === "number"
          ? body.monthlyTokenLimit
          : undefined,
      dailyRequestLimit:
        body.dailyRequestLimit === null ||
        typeof body.dailyRequestLimit === "number"
          ? body.dailyRequestLimit
          : undefined,
      warningThresholdPct:
        typeof body.warningThresholdPct === "number"
          ? body.warningThresholdPct
          : undefined,
      clearCooldown: Boolean(body.clearCooldown),
    });
    const quotas = modelServices.modelUsageService.listQuotaConfigs(userId);
    sendJson(200, { quota, quotas }, rateHeaders);
    return true;
  }

  if (method === "DELETE" && pathname === "/api/v1/models/quotas") {
    if (!modelServices?.modelUsageService) {
      sendError(
        503,
        "model_usage_unavailable",
        "Model usage telemetry service is not initialized",
      );
      return true;
    }
    const provider = String(
      url.searchParams.get("provider") || body.provider || "",
    ) as AIProviderId;
    const modelId = String(
      url.searchParams.get("modelId") || body.modelId || "*",
    ).trim();
    if (!VALID_PROVIDERS.has(provider)) {
      sendError(400, "invalid_payload", "Valid provider is required");
      return true;
    }
    const deleted = modelServices.modelUsageService.deleteQuotaConfig(
      userId,
      provider,
      modelId || "*",
    );
    const quotas = modelServices.modelUsageService.listQuotaConfigs(userId);
    sendJson(200, { deleted, quotas }, rateHeaders);
    return true;
  }

  if (method === "PUT" && pathname === "/api/v1/models/config") {
    const provider = String(body.provider || "") as AIProviderId;
    const modelId = String(body.modelId || "").trim();
    if (!VALID_PROVIDERS.has(provider) || !modelId) {
      sendError(
        400,
        "invalid_payload",
        "Valid provider and modelId are required",
      );
      return true;
    }
    if (!body.parameters || typeof body.parameters !== "object") {
      sendError(400, "invalid_payload", "parameters object is required");
      return true;
    }
    const saved = companionRepo.saveModelConfig(userId, {
      provider,
      modelId,
      displayName:
        typeof body.displayName === "string" ? body.displayName : undefined,
      parameters: body.parameters,
      isDefault: Boolean(body.isDefault),
    });
    sendJson(200, { config: saved }, rateHeaders);
    return true;
  }

  if (method === "DELETE" && pathname === "/api/v1/models/config") {
    const provider = String(
      url.searchParams.get("provider") || body.provider || "",
    ) as AIProviderId;
    const modelId = String(
      url.searchParams.get("modelId") || body.modelId || "",
    ).trim();
    if (!VALID_PROVIDERS.has(provider) || !modelId) {
      sendError(
        400,
        "invalid_payload",
        "Valid provider and modelId query parameters are required",
      );
      return true;
    }
    const deleted = companionRepo.deleteModelConfig(userId, provider, modelId);
    sendJson(200, { deleted }, rateHeaders);
    return true;
  }

  if (method === "PATCH" && pathname === "/api/v1/models/preferences") {
    const updated = companionRepo.saveModelManagerPreferences(userId, {
      autoFallbackToLocal:
        typeof body.autoFallbackToLocal === "boolean"
          ? body.autoFallbackToLocal
          : undefined,
      preferredFallbackModelId:
        body.preferredFallbackModelId === null ||
        typeof body.preferredFallbackModelId === "string"
          ? body.preferredFallbackModelId
          : undefined,
    });
    sendJson(200, { preferences: updated }, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/models/hardware") {
    if (!modelServices) {
      sendError(
        503,
        "hardware_evaluator_unavailable",
        "Hardware evaluator is not initialized",
      );
      return true;
    }
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const hardwareReport = await modelServices.hardwareEvaluator.evaluate({
      forceRefresh,
    });
    sendJson(200, { hardwareReport }, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/models/local") {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const refreshHardware = url.searchParams.get("refresh") === "1";
    const result = await modelServices.localModelManager.listModels({
      refreshHardware,
    });
    sendJson(200, result, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/models/local/download") {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const modelId = String(body.modelId || "").trim();
    if (!modelId) {
      sendError(400, "missing_model_id", "modelId is required");
      return true;
    }
    try {
      const model = await modelServices.localModelManager.startDownload(
        modelId,
        {
          expectedSha256:
            typeof body.expectedSha256 === "string"
              ? body.expectedSha256
              : undefined,
        },
      );
      sendJson(202, { model }, rateHeaders);
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendJson(
          err.httpStatus,
          {
            error: err.code,
            message: err.message,
            blockingReasons: err.blockingReasons,
            correlationId,
          },
          rateHeaders,
        );
        return true;
      }
      throw err;
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/models/local/cancel") {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const modelId = String(body.modelId || "").trim();
    if (!modelId) {
      sendError(400, "missing_model_id", "modelId is required");
      return true;
    }
    try {
      const cancelled =
        await modelServices.localModelManager.cancelDownload(modelId);
      sendJson(200, { cancelled, modelId }, rateHeaders);
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendError(err.httpStatus, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }
    return true;
  }

  const localDeleteMatch = pathname.match(
    /^\/api\/v1\/models\/local\/([^/]+)$/,
  );
  if (method === "DELETE" && localDeleteMatch && localDeleteMatch[1]) {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const modelId = decodeURIComponent(localDeleteMatch[1]);
    try {
      await modelServices.localModelManager.deleteModel(modelId);
      sendJson(200, { deleted: true, modelId }, rateHeaders);
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendError(err.httpStatus, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }
    return true;
  }

  return false;
}
