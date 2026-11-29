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
  const { method, pathname, body, rateHeaders, sessionUser, sendJson } = ctx;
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
    sendJson(201, companionRepo.createTool(userId, body), rateHeaders);
    return true;
  }

  const toolExecMatch = pathname.match(/^\/api\/v1\/tools\/([^/]+)\/execute$/);
  if (method === "POST" && toolExecMatch && toolExecMatch[1]) {
    const toolId = toolExecMatch[1];
    const execResponse = await toolExecutor.execute(userId, toolId, {
      toolId,
      args: body.args || {},
      confirmed: Boolean(body.confirmed),
    });
    sendJson(200, execResponse, rateHeaders);
    return true;
  }

  const toolMatch = pathname.match(/^\/api\/v1\/tools\/([^/]+)$/);
  if (toolMatch && toolMatch[1]) {
    const toolId = toolMatch[1];
    if (method === "PATCH") {
      sendJson(
        200,
        companionRepo.updateTool(userId, toolId, body),
        rateHeaders,
      );
      return true;
    }
    if (method === "DELETE") {
      companionRepo.deleteTool(userId, toolId);
      sendJson(200, { message: "Tool deleted" }, rateHeaders);
      return true;
    }
  }

  return false;
}
