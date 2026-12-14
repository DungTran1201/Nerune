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
import type { LocalResourceMonitorService } from "../services/local-resource-monitor.service.js";
import type { ModelUsageService } from "../services/model-usage.service.js";
import type { ResourceSaverService } from "../services/resource-saver.service.js";
import {
  buildModelTargetKey,
  type ContextManagementEngine,
} from "../services/context-management/index.js";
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
    localResourceMonitor?: LocalResourceMonitorService;
    modelUsageService?: ModelUsageService;
    resourceSaverService?: ResourceSaverService;
    contextManagementEngine?: ContextManagementEngine;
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
    const prefs = companionRepo.getModelManagerPreferences(userId);
    const dashboard = modelServices.modelUsageService.getUsageDashboard(
      userId,
      windowParam,
      Date.now(),
      prefs.resourceSaver,
    );
    sendJson(200, dashboard, rateHeaders);
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/api/v1/models/resource-saver/unload-local"
  ) {
    const res = runtime.gateway.unloadLocalModels
      ? await runtime.gateway.unloadLocalModels("manual_resource_saver")
      : { unloadedCount: 0, rssMb: 0 };
    if (res.unloadedCount > 0) {
      // Conservative estimate of ~480 MB per resident Qwen3 GGUF instance reclaimed
      modelServices?.resourceSaverService?.recordLocalModelUnload(
        userId,
        res.unloadedCount,
        res.unloadedCount * 480,
      );
    }
    sendJson(200, res, rateHeaders);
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
      resourceSaver:
        body.resourceSaver && typeof body.resourceSaver === "object"
          ? body.resourceSaver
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

  if (method === "GET" && pathname === "/api/v1/models/local/telemetry") {
    if (!modelServices?.localResourceMonitor) {
      sendError(
        503,
        "local_resource_monitor_unavailable",
        "Local resource monitor is not initialized",
      );
      return true;
    }
    const telemetry =
      await modelServices.localResourceMonitor.collectSnapshot(runtime);
    sendJson(200, telemetry, rateHeaders);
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

  if (method === "POST" && pathname === "/api/v1/models/local/huggingface/lookup") {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const repoId = String(body.repoId || "").trim();
    if (!repoId) {
      sendError(400, "missing_repo_id", "repoId is required");
      return true;
    }
    try {
      const result =
        await modelServices.localModelManager.lookupHuggingFaceRepo(repoId);
      sendJson(200, result, rateHeaders);
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendError(err.httpStatus, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }
    return true;
  }

  if (
    method === "POST" &&
    pathname === "/api/v1/models/local/huggingface/download"
  ) {
    if (!modelServices) {
      sendError(
        503,
        "local_model_manager_unavailable",
        "Local model manager is not initialized",
      );
      return true;
    }
    const repoId = String(body.repoId || "").trim();
    const filename = String(body.filename || "").trim();
    if (!repoId || !filename) {
      sendError(
        400,
        "invalid_payload",
        "repoId and filename are required",
      );
      return true;
    }
    try {
      const model =
        await modelServices.localModelManager.registerAndDownloadHuggingFaceModel(
          {
            repoId,
            filename,
            displayName:
              typeof body.displayName === "string"
                ? body.displayName
                : undefined,
            sizeBytes:
              typeof body.sizeBytes === "number" ? body.sizeBytes : undefined,
            shardFiles: Array.isArray(body.shardFiles)
              ? body.shardFiles.map((s: unknown) => String(s))
              : undefined,
            configFiles: Array.isArray(body.configFiles)
              ? body.configFiles.map((c: unknown) => String(c))
              : undefined,
          },
        );
      sendJson(202, { model }, rateHeaders);
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendError(err.httpStatus, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }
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

  if (method === "POST" && pathname === "/api/v1/models/local/deactivate") {
    const unloadRes = runtime.gateway.unloadLocalModels
      ? await runtime.gateway.unloadLocalModels("model_deactivated")
      : { unloadedCount: 0, rssMb: 0 };
    sendJson(
      200,
      {
        deactivated: true,
        unloadedCount: unloadRes.unloadedCount,
        rssMb: unloadRes.rssMb,
      },
      rateHeaders,
    );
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
      const unloadRes = runtime.gateway.unloadLocalModels
        ? await runtime.gateway.unloadLocalModels("model_deleted")
        : { unloadedCount: 0, rssMb: 0 };
      await modelServices.localModelManager.deleteModel(modelId);
      sendJson(
        200,
        {
          deleted: true,
          modelId,
          unloadedCount: unloadRes.unloadedCount,
          rssMb: unloadRes.rssMb,
        },
        rateHeaders,
      );
    } catch (err: any) {
      if (err instanceof LocalModelGateError) {
        sendError(err.httpStatus, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }
    return true;
  }

  if (pathname === "/api/v1/models/context-config") {
    const engine = modelServices?.contextManagementEngine;
    if (!engine) {
      sendError(
        503,
        "context_management_unavailable",
        "Context Management engine is not initialized",
      );
      return true;
    }

    if (method === "GET") {
      const provider = url.searchParams.get("provider") || undefined;
      const modelId = url.searchParams.get("modelId") || undefined;
      const conversationId =
        url.searchParams.get("conversationId") || undefined;
      if (provider && !VALID_PROVIDERS.has(provider as AIProviderId)) {
        sendError(400, "invalid_provider", "Unsupported provider identifier");
        return true;
      }
      const global = engine.configs.getGlobalConfig(userId);
      const modelKey =
        provider && modelId
          ? buildModelTargetKey(provider, modelId)
          : undefined;
      const modelRec = modelKey
        ? engine.configs.getScopedRecord(userId, "model", modelKey)
        : null;
      const convRec = conversationId
        ? engine.configs.getScopedRecord(userId, "conversation", conversationId)
        : null;
      const resolved = engine.configs.resolveEffectiveConfig(
        userId,
        provider,
        modelId,
        conversationId,
      );
      const modelOverrides = engine.configs.listScopedOverrides(
        userId,
        "model",
      );
      const conversationOverrides = engine.configs.listScopedOverrides(
        userId,
        "conversation",
      );
      sendJson(
        200,
        {
          global,
          modelOverride: modelRec?.config ?? null,
          conversationOverride: convRec?.config ?? null,
          resolved,
          modelOverrides,
          conversationOverrides,
        },
        rateHeaders,
      );
      return true;
    }

    if (method === "PUT") {
      const scope = body.scope;
      if (scope !== "global" && scope !== "model" && scope !== "conversation") {
        sendError(
          400,
          "invalid_scope",
          "scope must be one of: global, model, conversation",
        );
        return true;
      }
      if (!body.config || typeof body.config !== "object") {
        sendError(400, "invalid_payload", "config object is required");
        return true;
      }

      let targetKey = "default";
      if (scope === "model") {
        if (
          typeof body.targetKey === "string" &&
          body.targetKey.includes(":")
        ) {
          targetKey = body.targetKey.trim();
        } else if (
          VALID_PROVIDERS.has(body.provider as AIProviderId) &&
          typeof body.modelId === "string" &&
          body.modelId.trim()
        ) {
          targetKey = buildModelTargetKey(body.provider, body.modelId);
        } else {
          sendError(
            400,
            "invalid_target",
            "provider and modelId (or targetKey) are required for model scope",
          );
          return true;
        }
      } else if (scope === "conversation") {
        const convId =
          typeof body.conversationId === "string" && body.conversationId.trim()
            ? body.conversationId.trim()
            : typeof body.targetKey === "string"
              ? body.targetKey.trim()
              : "";
        if (!convId) {
          sendError(
            400,
            "invalid_target",
            "conversationId is required for conversation scope",
          );
          return true;
        }
        targetKey = convId;
      }

      const saved = engine.configs.upsertConfig(
        userId,
        scope,
        targetKey,
        body.config,
      );
      const resolved = engine.configs.resolveEffectiveConfig(
        userId,
        body.provider,
        body.modelId,
        scope === "conversation" ? targetKey : body.conversationId,
      );
      sendJson(200, { saved, resolved }, rateHeaders);
      return true;
    }

    if (method === "DELETE") {
      const scope = url.searchParams.get("scope") || body.scope;
      const targetKey =
        url.searchParams.get("targetKey") || body.targetKey || "";
      if (scope !== "model" && scope !== "conversation") {
        sendError(
          400,
          "invalid_scope",
          "Only model or conversation overrides can be deleted",
        );
        return true;
      }
      if (!String(targetKey).trim()) {
        sendError(400, "invalid_target", "targetKey is required");
        return true;
      }
      const deleted = engine.configs.deleteOverride(
        userId,
        scope,
        String(targetKey),
      );
      sendJson(200, { deleted }, rateHeaders);
      return true;
    }
  }

  if (pathname === "/api/v1/models/context-snapshots") {
    const engine = modelServices?.contextManagementEngine;
    if (!engine) {
      sendError(
        503,
        "context_management_unavailable",
        "Context Management engine is not initialized",
      );
      return true;
    }
    if (method === "GET") {
      const conversationId = url.searchParams.get("conversationId") || "";
      if (!conversationId.trim()) {
        sendError(400, "invalid_payload", "conversationId is required");
        return true;
      }
      const versions = engine.snapshots.listSnapshots(
        userId,
        conversationId.trim(),
        10,
      );
      sendJson(200, { latest: versions[0] || null, versions }, rateHeaders);
      return true;
    }
  }

  if (
    method === "POST" &&
    pathname === "/api/v1/models/context-snapshots/rebuild"
  ) {
    const engine = modelServices?.contextManagementEngine;
    if (!engine) {
      sendError(
        503,
        "context_management_unavailable",
        "Context Management engine is not initialized",
      );
      return true;
    }
    const conversationId =
      typeof body.conversationId === "string" ? body.conversationId.trim() : "";
    if (!conversationId) {
      sendError(400, "invalid_payload", "conversationId is required");
      return true;
    }
    const resolved = engine.configs.resolveEffectiveConfig(
      userId,
      body.provider,
      body.modelId,
      conversationId,
    );
    const result = engine.snapshots.getOrUpdateSnapshot(
      userId,
      conversationId,
      resolved.effective,
      engine.extractor,
      engine.compressor,
      true,
    );
    sendJson(
      200,
      { snapshot: result.snapshot, rebuilt: result.rebuilt },
      rateHeaders,
    );
    return true;
  }

  return false;
}
