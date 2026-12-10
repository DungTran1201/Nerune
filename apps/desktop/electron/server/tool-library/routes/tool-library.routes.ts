import crypto from "node:crypto";
import type { HttpRequestContext } from "../../http/http-helpers.js";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import type { ToolCatalogService } from "../application/tool-catalog.service.js";
import type { ToolConfigurationService } from "../application/tool-configuration.service.js";
import type { ToolTestService } from "../application/tool-test.service.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";

function constantTimeTokenMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}

function validateCsrf(ctx: HttpRequestContext): boolean {
  const headerVal = ctx.req.headers["x-csrf-token"];
  const supplied = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!constantTimeTokenMatch(supplied, ctx.sessionUser?.csrfToken)) {
    ctx.sendError(
      403,
      "csrf_token_invalid",
      "Valid X-CSRF-Token header is required for Solaris Tool Library mutations.",
      ctx.rateHeaders,
    );
    return false;
  }
  return true;
}

export interface ToolLibraryRouteDeps {
  catalogService: ToolCatalogService;
  configService: ToolConfigurationService;
  testService: ToolTestService;
  repository: ToolLibraryRepository;
  grantReader: DirectoryGrantReader;
}

export async function handleToolLibraryRoutes(
  ctx: HttpRequestContext,
  deps: ToolLibraryRouteDeps,
): Promise<boolean> {
  const {
    method,
    pathname,
    body,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;

  if (!sessionUser) return false;
  if (!pathname.startsWith("/api/v1/tool-library")) return false;

  const userId = sessionUser.user.id;

  if (method !== "GET" && method !== "HEAD" && !validateCsrf(ctx)) {
    return true;
  }

  try {
    if (method === "GET" && pathname === "/api/v1/tool-library/catalog") {
      sendJson(
        200,
        deps.catalogService.getCatalogSnapshot(userId),
        rateHeaders,
      );
      return true;
    }

    if (method === "GET" && pathname === "/api/v1/tool-library/grants") {
      sendJson(200, { grants: deps.grantReader.listGrants() }, rateHeaders);
      return true;
    }

    const grantMatch = pathname.match(
      /^\/api\/v1\/tool-library\/grants\/([^/]+)$/,
    );
    if (method === "DELETE" && grantMatch && grantMatch[1]) {
      const grantId = decodeURIComponent(grantMatch[1]);
      const revoked = deps.grantReader.revokeGrant(grantId);
      sendJson(200, { revoked, grantId }, rateHeaders);
      return true;
    }

    const testMatch = pathname.match(
      /^\/api\/v1\/tool-library\/tools\/([^/]+)\/test$/,
    );
    if (method === "POST" && testMatch && testMatch[1]) {
      const toolId = decodeURIComponent(testMatch[1]);
      const args =
        body && typeof body.args === "object" && body.args !== null
          ? (body.args as Record<string, unknown>)
          : {};
      const result = await deps.testService.executeTest(userId, toolId, args);
      sendJson(200, result, rateHeaders);
      return true;
    }

    const historyMatch = pathname.match(
      /^\/api\/v1\/tool-library\/tools\/([^/]+)\/history$/,
    );
    if (method === "GET" && historyMatch && historyMatch[1]) {
      const toolId = decodeURIComponent(historyMatch[1]);
      const runs = deps.repository.listTestRuns(userId, toolId, 12);
      sendJson(200, { runs }, rateHeaders);
      return true;
    }

    const detailMatch = pathname.match(
      /^\/api\/v1\/tool-library\/tools\/([^/]+)$/,
    );
    if (method === "GET" && detailMatch && detailMatch[1]) {
      const toolId = decodeURIComponent(detailMatch[1]);
      const detail = deps.catalogService.getToolDetail(userId, toolId);
      if (!detail) {
        sendError(
          404,
          "unknown_tool",
          `Solaris tool '${toolId}' was not found.`,
          rateHeaders,
        );
        return true;
      }
      sendJson(200, detail, rateHeaders);
      return true;
    }

    const configMatch = pathname.match(
      /^\/api\/v1\/tool-library\/configurations\/([^/]+)$/,
    );
    if (configMatch && configMatch[1]) {
      const toolId = decodeURIComponent(configMatch[1]);
      if (method === "PUT") {
        const values =
          body && typeof body.values === "object" && body.values !== null
            ? (body.values as Record<string, unknown>)
            : {};
        const configuration = deps.configService.updateConfiguration(
          userId,
          toolId,
          values,
        );
        sendJson(200, { configuration }, rateHeaders);
        return true;
      }
      if (method === "DELETE") {
        const configuration = deps.configService.resetConfiguration(
          userId,
          toolId,
        );
        sendJson(200, { configuration }, rateHeaders);
        return true;
      }
    }

    sendError(
      404,
      "not_found",
      `Solaris route ${method} ${pathname} not found`,
      rateHeaders,
    );
    return true;
  } catch (err) {
    if (err instanceof ToolLibrarySecurityError) {
      sendError(err.httpStatus, err.code, err.message, rateHeaders);
      return true;
    }
    throw err;
  }
}
