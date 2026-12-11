import type { CompanionRepository } from "../companion-repository.js";
import type { ToolExecutor } from "../tool-executor.js";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles Tool Registry CRUD and authorized TypeScript-enforced tool execution.
 */
export async function handleToolsRoutes(
  ctx: HttpRequestContext,
  companionRepo: CompanionRepository,
  toolExecutor: ToolExecutor,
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
  const userId = sessionUser.user.id;

  if (method === "GET" && pathname === "/api/v1/tools") {
    const tools = companionRepo
      .listTools(userId)
      .map((t) => toolExecutor.enrichToolItem(t));
    sendJson(200, { tools }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/tools") {
    try {
      const hasHandler =
        toolExecutor.hasHandler(String(body?.id || "")) ||
        toolExecutor.hasHandler(String(body?.name || ""));
      const created = companionRepo.createTool(userId, {
        ...(body || {}),
        executionSource: hasHandler ? "f08-companion" : "metadata-only",
        sourceType: hasHandler ? "builtin" : "user-custom",
        status: hasHandler ? body?.status || "ready" : "not_executable",
      });
      sendJson(201, toolExecutor.enrichToolItem(created), rateHeaders);
    } catch (err: any) {
      sendError(
        400,
        "validation_error",
        err?.message || "Failed to create tool",
        rateHeaders,
      );
    }
    return true;
  }

  const toolExecMatch = pathname.match(/^\/api\/v1\/tools\/([^/]+)\/execute$/);
  if (method === "POST" && toolExecMatch && toolExecMatch[1]) {
    const toolId = decodeURIComponent(toolExecMatch[1]);
    const agentId =
      typeof body?.agentId === "string" && body.agentId.trim()
        ? body.agentId.trim()
        : undefined;
    const conversationId =
      typeof body?.conversationId === "string" && body.conversationId.trim()
        ? body.conversationId.trim()
        : undefined;

    const execResponse = await toolExecutor.execute(
      userId,
      toolId,
      {
        toolId,
        agentId,
        conversationId,
        args: body?.args || {},
        confirmed: Boolean(body?.confirmed),
      },
      {
        requireAgentBinding: Boolean(agentId || conversationId),
      },
    );
    sendJson(200, execResponse, rateHeaders);
    return true;
  }

  const toolMatch = pathname.match(/^\/api\/v1\/tools\/([^/]+)$/);
  if (toolMatch && toolMatch[1]) {
    const toolId = decodeURIComponent(toolMatch[1]);
    try {
      if (method === "PATCH") {
        const updated = companionRepo.updateTool(userId, toolId, body || {});
        sendJson(200, toolExecutor.enrichToolItem(updated), rateHeaders);
        return true;
      }
      if (method === "DELETE") {
        companionRepo.deleteTool(userId, toolId);
        sendJson(200, { message: "Tool deleted" }, rateHeaders);
        return true;
      }
    } catch (err: any) {
      sendError(
        404,
        "not_found",
        err?.message || "Tool not found",
        rateHeaders,
      );
      return true;
    }
  }

  return false;
}
