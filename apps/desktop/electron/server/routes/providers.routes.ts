import type { AuthService } from "../auth-service.js";
import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("ProvidersRoutes");

/**
 * Handles provider model configuration and API key connectivity verification.
 */
export async function handleProvidersRoutes(
  ctx: HttpRequestContext,
  authService: AuthService,
  companionRepo: CompanionRepository,
  runtime: RuntimeLifecycleManager,
): Promise<boolean> {
  const {
    method,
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
        "No API key found in Hardware Key Vault. Add key in AI Keys.",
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

  return false;
}
