import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Legacy `/api/v1/memory-graph/*` routes — permanently frozen in `AMEM-09` cutover (`410 Gone`).
 * Read-Only Graph & Governance actions now live under `/api/v1/memory/*`.
 */
export async function handleMemoryGraphRoutes(
  ctx: HttpRequestContext,
): Promise<boolean> {
  const { pathname, rateHeaders, sessionUser, sendError } = ctx;

  if (!sessionUser || !pathname.startsWith("/api/v1/memory-graph")) {
    return false;
  }

  sendError(
    410,
    "MEM_DIRECT_CRUD_DISABLED",
    "Legacy /api/v1/memory-graph endpoints are permanently frozen. Use /api/v1/memory/* Observatory & Governance APIs.",
    rateHeaders,
  );
  return true;
}
