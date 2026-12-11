import crypto from "node:crypto";
import type { HttpRequestContext } from "../../http/http-helpers.js";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import type { AgentSolarisBridgeService } from "../application/agent-solaris-bridge.service.js";
import type { ToolCatalogService } from "../application/tool-catalog.service.js";
import type { ToolConfigurationService } from "../application/tool-configuration.service.js";
import type { ToolTestService } from "../application/tool-test.service.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";
import type { ScreenCaptureService } from "../screen/screen-capture.service.js";
import type { F12VisionAdapterService } from "../vision/f12-vision-adapter.service.js";
import type { OcrService } from "../vision/ocr.service.js";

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
  agentBridge?: AgentSolarisBridgeService;
  screenCaptureService?: ScreenCaptureService;
  ocrService?: OcrService;
  f12Vision?: F12VisionAdapterService;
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

    if (pathname === "/api/v1/tool-library/screen-grants") {
      if (!deps.screenCaptureService) {
        sendJson(200, { grants: [] }, rateHeaders);
        return true;
      }
      if (method === "GET") {
        sendJson(
          200,
          { grants: deps.screenCaptureService.listGrants(userId) },
          rateHeaders,
        );
        return true;
      }
      if (method === "POST") {
        const sourceId =
          typeof body.sourceId === "string" ? body.sourceId.trim() : "";
        const sourceName =
          typeof body.sourceName === "string" ? body.sourceName.trim() : "";
        const sourceKind =
          body.sourceKind === "window"
            ? "window"
            : body.sourceKind === "screen"
              ? "screen"
              : null;
        if (!sourceId || !sourceName || !sourceKind) {
          sendError(
            400,
            "invalid_screen_grant",
            "Fields 'sourceId', 'sourceName', and 'sourceKind' ('screen'|'window') are required.",
            rateHeaders,
          );
          return true;
        }
        const grant = deps.screenCaptureService.registerGrant({
          userId,
          sourceId,
          sourceName,
          sourceKind,
        });
        sendJson(201, { grant }, rateHeaders);
        return true;
      }
    }

    const screenGrantMatch = pathname.match(
      /^\/api\/v1\/tool-library\/screen-grants\/([^/]+)$/,
    );
    if (method === "DELETE" && screenGrantMatch && screenGrantMatch[1]) {
      const grantId = decodeURIComponent(screenGrantMatch[1]);
      const revoked = deps.screenCaptureService
        ? deps.screenCaptureService.revokeGrant(userId, grantId)
        : false;
      sendJson(200, { revoked, grantId }, rateHeaders);
      return true;
    }

    if (
      method === "GET" &&
      pathname === "/api/v1/tool-library/vision-ocr-status"
    ) {
      const ocr = deps.ocrService
        ? await deps.ocrService.getStatus()
        : { available: false, engine: null, status: "needs-config" as const };
      const [detection, segmentation, pose] = deps.f12Vision
        ? await Promise.all([
            deps.f12Vision.getTaskReadiness(userId, "detection"),
            deps.f12Vision.getTaskReadiness(userId, "segmentation"),
            deps.f12Vision.getTaskReadiness(userId, "pose"),
          ])
        : [null, null, null];
      sendJson(
        200,
        {
          ocr,
          vision: { detection, segmentation, pose },
        },
        rateHeaders,
      );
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

    if (
      pathname === "/api/v1/tool-library/agent-bindings" &&
      method === "GET"
    ) {
      if (!deps.agentBridge) {
        sendJson(200, { bindings: [] }, rateHeaders);
        return true;
      }
      const agentId = ctx.url.searchParams.get("agentId")?.trim() || undefined;
      const bindings = deps.agentBridge.listBindings(userId, agentId);
      sendJson(200, { bindings }, rateHeaders);
      return true;
    }

    const agentExecMatch = pathname.match(
      /^\/api\/v1\/tool-library\/agents\/([^/]+)\/execute$/,
    );
    if (agentExecMatch && method === "POST") {
      if (!deps.agentBridge) {
        sendError(
          503,
          "bridge_unavailable",
          "Agent Solaris bridge is not configured.",
          rateHeaders,
        );
        return true;
      }
      const agentId = decodeURIComponent(agentExecMatch[1] || "");
      const toolId = typeof body.toolId === "string" ? body.toolId.trim() : "";
      if (!toolId) {
        sendError(
          400,
          "missing_tool_id",
          "Field 'toolId' is required.",
          rateHeaders,
        );
        return true;
      }
      const args =
        body.args && typeof body.args === "object" && !Array.isArray(body.args)
          ? (body.args as Record<string, unknown>)
          : {};
      const execution = await deps.agentBridge.executeForAgent(
        userId,
        agentId,
        toolId,
        args,
        {
          conversationId:
            typeof body.conversationId === "string"
              ? body.conversationId
              : undefined,
          confirmed: Boolean(body.confirmed),
        },
      );
      sendJson(execution.success ? 200 : 403, execution, rateHeaders);
      return true;
    }

    const agentBindingsListMatch = pathname.match(
      /^\/api\/v1\/tool-library\/agents\/([^/]+)\/bindings$/,
    );
    if (agentBindingsListMatch) {
      if (!deps.agentBridge) {
        sendError(
          503,
          "bridge_unavailable",
          "Agent Solaris bridge is not configured.",
          rateHeaders,
        );
        return true;
      }
      const agentId = decodeURIComponent(agentBindingsListMatch[1] || "");
      if (method === "GET") {
        const bindings = deps.agentBridge.listBindings(userId, agentId);
        sendJson(200, { bindings }, rateHeaders);
        return true;
      }
      if (method === "POST") {
        const toolId =
          typeof body.toolId === "string" ? body.toolId.trim() : "";
        if (!toolId) {
          sendError(
            400,
            "missing_tool_id",
            "Field 'toolId' is required.",
            rateHeaders,
          );
          return true;
        }
        const binding = deps.agentBridge.bindTool(userId, agentId, {
          toolId,
          enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
          priority:
            typeof body.priority === "number" ? body.priority : undefined,
          confirmationPolicy:
            body.confirmationPolicy === "always" ? "always" : "inherit",
        });
        sendJson(200, { binding }, rateHeaders);
        return true;
      }
    }

    const agentBindingItemMatch = pathname.match(
      /^\/api\/v1\/tool-library\/agents\/([^/]+)\/bindings\/([^/]+)$/,
    );
    if (agentBindingItemMatch) {
      if (!deps.agentBridge) {
        sendError(
          503,
          "bridge_unavailable",
          "Agent Solaris bridge is not configured.",
          rateHeaders,
        );
        return true;
      }
      const agentId = decodeURIComponent(agentBindingItemMatch[1] || "");
      const toolId = decodeURIComponent(agentBindingItemMatch[2] || "");
      if (method === "PATCH") {
        const binding = deps.agentBridge.updateBinding(
          userId,
          agentId,
          toolId,
          {
            enabled:
              typeof body.enabled === "boolean" ? body.enabled : undefined,
            priority:
              typeof body.priority === "number" ? body.priority : undefined,
            confirmationPolicy:
              body.confirmationPolicy === "always"
                ? "always"
                : body.confirmationPolicy === "inherit"
                  ? "inherit"
                  : undefined,
          },
        );
        sendJson(200, { binding }, rateHeaders);
        return true;
      }
      if (method === "DELETE") {
        const removed = deps.agentBridge.unbindTool(userId, agentId, toolId);
        sendJson(200, { deleted: removed, toolId }, rateHeaders);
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
