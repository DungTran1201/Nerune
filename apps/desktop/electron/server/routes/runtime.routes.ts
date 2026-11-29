import type { HttpRequestContext } from "../http/http-helpers.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";

/**
 * Exposes authenticated runtime health and concurrency metrics (zero secrets).
 */
export async function handleRuntimeRoutes(
  ctx: HttpRequestContext,
  runtime: RuntimeLifecycleManager,
): Promise<boolean> {
  const { method, pathname, rateHeaders, sessionUser, sendJson } = ctx;
  if (!sessionUser) return false;

  if (method === "GET" && pathname === "/api/v1/runtime/health") {
    const health = await runtime.gateway.getHealth();
    sendJson(
      200,
      {
        gateway: runtime.gateway.name,
        disposed: runtime.isDisposed(),
        ...health,
      },
      rateHeaders,
    );
    return true;
  }

  return false;
}
