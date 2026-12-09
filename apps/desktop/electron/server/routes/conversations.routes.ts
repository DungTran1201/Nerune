import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";

/**
 * Handles conversation list, create, rename, pin toggle, and delete endpoints.
 */
export async function handleConversationsRoutes(
  ctx: HttpRequestContext,
  companionRepo: CompanionRepository,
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

  if (method === "GET" && pathname === "/api/v1/conversations") {
    const conversations = companionRepo.listConversations(userId);
    sendJson(200, { conversations }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/conversations") {
    // Bounded flush so just-finished turn learning commits before user asks in new thread
    try {
      await Promise.race([
        companionRepo.autonomousMemory.scheduler.drainOnce(5),
        new Promise<void>((resolve) => setTimeout(resolve, 250)),
      ]);
    } catch {
      // Non-blocking flush safeguard
    }
    const conversation = companionRepo.createConversation(userId, {
      agentId: typeof body.agentId === "string" ? body.agentId : undefined,
      title: typeof body.title === "string" ? body.title : undefined,
      isPinned: Boolean(body.isPinned),
      providerOverride:
        typeof body.providerOverride === "string"
          ? body.providerOverride
          : undefined,
      modelOverride:
        typeof body.modelOverride === "string" ? body.modelOverride : undefined,
    });
    sendJson(201, { conversation }, rateHeaders);
    return true;
  }

  const convMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)$/);
  if (convMatch) {
    const conversationId = decodeURIComponent(convMatch[1]!);

    if (method === "PATCH") {
      const updated = companionRepo.updateConversation(userId, conversationId, {
        title: typeof body.title === "string" ? body.title : undefined,
        isPinned:
          typeof body.isPinned === "boolean" ? body.isPinned : undefined,
        agentId: typeof body.agentId === "string" ? body.agentId : undefined,
        providerOverride:
          body.providerOverride === null
            ? null
            : typeof body.providerOverride === "string"
              ? body.providerOverride
              : undefined,
        modelOverride:
          body.modelOverride === null
            ? null
            : typeof body.modelOverride === "string"
              ? body.modelOverride
              : undefined,
      });
      if (!updated) {
        sendError(404, "conversation_not_found", "Conversation not found");
        return true;
      }
      sendJson(200, { conversation: updated }, rateHeaders);
      return true;
    }

    if (method === "DELETE") {
      const deleted = companionRepo.deleteConversation(userId, conversationId);
      if (!deleted) {
        sendError(404, "conversation_not_found", "Conversation not found");
        return true;
      }
      sendJson(200, { deleted: true, id: conversationId }, rateHeaders);
      return true;
    }
  }

  return false;
}
