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
    let targetAgentId =
      typeof body.agentId === "string" && body.agentId.trim()
        ? body.agentId.trim()
        : undefined;
    if (targetAgentId) {
      const agent = companionRepo.getAgentById(userId, targetAgentId);
      if (!agent) {
        sendError(404, "agent_not_found", "Selected Agent not found");
        return true;
      }
      if (agent.status === "archived") {
        sendError(
          400,
          "agent_archived",
          "Cannot start a conversation with an archived Agent",
        );
        return true;
      }
    } else {
      targetAgentId = companionRepo.getActiveAgent(userId)?.id;
    }

    const conversation = companionRepo.createConversation(userId, {
      agentId: targetAgentId,
      title: typeof body.title === "string" ? body.title : undefined,
      isPinned: Boolean(body.isPinned),
    });
    if (targetAgentId) {
      companionRepo.recordAgentAuditEvent(
        userId,
        targetAgentId,
        "conversation_started",
        "success",
        `Started conversation "${conversation.title}"`,
        { conversationId: conversation.id },
      );
    }
    sendJson(201, { conversation }, rateHeaders);
    return true;
  }

  const convMatch = pathname.match(/^\/api\/v1\/conversations\/([^/]+)$/);
  if (convMatch) {
    const conversationId = decodeURIComponent(convMatch[1]!);

    if (method === "PATCH") {
      const existingConv = companionRepo.getConversationById(
        userId,
        conversationId,
      );
      if (!existingConv) {
        sendError(404, "conversation_not_found", "Conversation not found");
        return true;
      }
      const requestedPatchAgentId =
        typeof body.agentId === "string" && body.agentId.trim()
          ? body.agentId.trim()
          : undefined;
      if (
        requestedPatchAgentId &&
        existingConv.agentId &&
        requestedPatchAgentId !== existingConv.agentId
      ) {
        sendError(
          409,
          "conversation_agent_locked",
          "Cannot reassign an existing conversation to a different Agent.",
          rateHeaders,
        );
        return true;
      }
      const updated = companionRepo.updateConversation(userId, conversationId, {
        title: typeof body.title === "string" ? body.title : undefined,
        isPinned:
          typeof body.isPinned === "boolean" ? body.isPinned : undefined,
        agentId: requestedPatchAgentId,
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
