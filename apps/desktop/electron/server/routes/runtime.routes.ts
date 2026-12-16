import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";

/**
 * Exposes authenticated runtime health, concurrency, and Neural Memory Graph telemetry (zero secrets).
 */
export async function handleRuntimeRoutes(
  ctx: HttpRequestContext,
  runtime: RuntimeLifecycleManager,
  companionRepo?: CompanionRepository,
): Promise<boolean> {
  const { method, pathname, rateHeaders, sessionUser, sendJson } = ctx;
  if (!sessionUser) return false;

  if (method === "GET" && pathname === "/api/v1/runtime/health") {
    try {
      const health = await runtime.gateway.getHealth();
      sendJson(
        200,
        {
          gateway: runtime.gateway.name,
          disposed: runtime.isDisposed(),
          ...health,
          ...(companionRepo
            ? {
                memoryMetrics: companionRepo.neuralMemory.getMetrics(
                  sessionUser.user.id,
                ),
              }
            : {}),
        },
        rateHeaders,
      );
    } catch (err: any) {
      sendJson(
        503,
        {
          gateway: runtime.gateway.name,
          disposed: runtime.isDisposed(),
          status: "degraded",
          uptimeSeconds: 0,
          activeRequests: 0,
          queuedRequests: 0,
          maxConcurrentRequests: 0,
          errorCode: err?.code || "runtime_unavailable",
          errorMessage: String(
            err?.message || "AI runtime health probe failed",
          ),
          degradedReasons: [
            String(err?.message || "AI runtime health probe failed"),
          ],
          ...(companionRepo
            ? {
                memoryMetrics: companionRepo.neuralMemory.getMetrics(
                  sessionUser.user.id,
                ),
              }
            : {}),
        },
        rateHeaders,
      );
    }
    return true;
  }

  return false;
}
