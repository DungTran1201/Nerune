import crypto from "node:crypto";
import type { AuthService } from "../auth-service.js";
import type { CompanionRepository } from "../companion-repository.js";
import type { ToolExecutor } from "../tool-executor.js";
import {
  writeSseEvent,
  type HttpRequestContext,
} from "../http/http-helpers.js";
import { RequestOverloadedError } from "../runtime/request-registry.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import type { ContextComposerService } from "../services/context-composer.service.js";
import type { ConversationService } from "../services/conversation.service.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("ChatRoutes");

function mapProviderFailure(
  err: any,
  timedOut: boolean,
): { status: number; code: string; message: string } {
  if (err?.code === "runtime_overloaded") {
    return {
      status: 503,
      code: "runtime_overloaded",
      message: err?.message || "AI runtime concurrency capacity reached",
    };
  }
  if (err?.code === "runtime_crashed" || err?.code === "runtime_unavailable") {
    return {
      status: 503,
      code: err.code,
      message: err?.message || "AI runtime temporarily unavailable",
    };
  }
  if (err?.code === "invalid_request") {
    return {
      status: 400,
      code: "invalid_request",
      message: err?.message || "Invalid AI runtime request",
    };
  }
  if (
    timedOut ||
    err?.code === "provider_timeout" ||
    err?.message === "PROVIDER_REQUEST_TIMEOUT" ||
    (err?.name === "AbortError" && timedOut)
  ) {
    return {
      status: 504,
      code: "provider_timeout",
      message: "The AI model provider request timed out after 30 seconds",
    };
  }

  if (
    err?.code === "request_cancelled" ||
    err?.message === "USER_CANCELLED" ||
    err?.name === "AbortError" ||
    err?.message === "CLIENT_DISCONNECTED"
  ) {
    return {
      status: 499,
      code: "request_cancelled",
      message: "Chat generation was cancelled",
    };
  }

  const errMsg = String(err?.message || "");
  if (
    errMsg.includes("429") ||
    errMsg.toLowerCase().includes("quota") ||
    errMsg.toLowerCase().includes("rate limit")
  ) {
    return { status: 429, code: "rate_limit_exceeded", message: errMsg };
  }

  if (
    errMsg.includes("401") ||
    errMsg.includes("403") ||
    errMsg.toLowerCase().includes("authentication") ||
    errMsg.toLowerCase().includes("invalid api key")
  ) {
    return { status: 401, code: "provider_auth_error", message: errMsg };
  }

  return {
    status: 502,
    code: "model_generation_failed",
    message: errMsg || "Failed to generate completion from provider",
  };
}

/**
 * Handles synchronous chat completion, SSE streaming chat, explicit cancellation, history, and clear.
 */
export async function handleChatRoutes(
  ctx: HttpRequestContext,
  deps: {
    authService: AuthService;
    companionRepo: CompanionRepository;
    toolExecutor: ToolExecutor;
    contextComposer: ContextComposerService;
    conversationService: ConversationService;
    runtime: RuntimeLifecycleManager;
  },
): Promise<boolean> {
  const {
    res,
    method,
    url,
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
  const {
    authService,
    companionRepo,
    toolExecutor,
    contextComposer,
    conversationService,
    runtime,
  } = deps;

  if (
    method === "POST" &&
    (pathname === "/api/v1/chat/completions" ||
      pathname === "/api/v1/chat/stream")
  ) {
    const isStream = pathname === "/api/v1/chat/stream";
    const rawContent = String(body.message || "").trim();
    if (!rawContent) {
      sendError(400, "empty_message", "Message content cannot be empty");
      return true;
    }

    const agent = body.agentId
      ? companionRepo.getAgentById(userId, body.agentId)
      : companionRepo.getActiveAgent(userId);
    if (!agent) {
      sendError(404, "agent_not_found", "No active Agent profile found");
      return true;
    }

    const conversationId = conversationService.resolveConversationId(
      userId,
      agent.id,
      body.conversationId,
    );
    const userMsg = conversationService.recordUserMessage(
      userId,
      conversationId,
      agent.id,
      rawContent,
    );

    const prepared = contextComposer.prepareContext(userId, agent, rawContent, {
      requestedModel: body.model,
      requestedProvider: body.provider,
    });

    const decryptedKey = authService.getDecryptedSecret(
      userId,
      prepared.provider,
    );
    if (!decryptedKey) {
      sendError(
        400,
        "missing_provider_key",
        `No API key configured for ${prepared.provider}. Please add your key in AI Keys.`,
      );
      return true;
    }

    const chatHistory = conversationService.getHistoryWindow(
      userId,
      conversationId,
      12,
    );
    const requestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim()
        : `chat_${crypto.randomUUID()}`;

    let tracked;
    try {
      tracked = runtime.requestRegistry.beginRequest({
        requestId,
        userId,
        correlationId,
        kind: "chat",
        timeoutMs:
          typeof body.timeoutMs === "number" && body.timeoutMs > 0
            ? Math.min(300000, body.timeoutMs)
            : 30000,
      });
    } catch (err) {
      if (err instanceof RequestOverloadedError) {
        sendError(503, "runtime_overloaded", err.message, rateHeaders);
        return true;
      }
      throw err;
    }

    const onClose = () => {
      if (!res.writableEnded) {
        tracked.controller.abort(new Error("CLIENT_DISCONNECTED"));
      }
    };
    res.on("close", onClose);

    if (isStream) {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        ...rateHeaders,
      });
      writeSseEvent(res, "meta", {
        requestId,
        correlationId,
        conversationId,
        userMessage: userMsg,
        provider: prepared.provider,
        model: prepared.model,
      });
    }

    try {
      const result = await runtime.gateway.executeChatTurn(
        {
          requestId,
          correlationId,
          userId,
          provider: prepared.provider,
          model: prepared.model,
          apiKey: decryptedKey,
          userMessage: rawContent,
          systemPrompt: prepared.systemPrompt,
          history: chatHistory,
          agent: prepared.agent,
          rules: prepared.rules,
          skills: prepared.skills,
          memories: prepared.memories,
          candidateMemories: prepared.candidateMemories,
          tools: prepared.tools,
          stream: isStream,
          temperature:
            typeof body.temperature === "number" ? body.temperature : undefined,
          maxTokens:
            typeof body.maxTokens === "number" ? body.maxTokens : undefined,
          confirmedToolCallIds: Array.isArray(body.confirmedToolCallIds)
            ? body.confirmedToolCallIds.map(String)
            : undefined,
        },
        {
          onDelta: isStream
            ? (delta) => {
                writeSseEvent(res, "delta", delta);
              }
            : undefined,
          onToolCall: async (call, confirmed) => {
            return toolExecutor.execute(
              userId,
              call.name,
              {
                toolId: call.name,
                args: call.arguments,
                confirmed,
              },
              { timeoutMs: 5000 },
            );
          },
        },
        tracked.controller.signal,
      );

      tracked.cleanup(false);
      res.off("close", onClose);

      const assistantMsg = conversationService.recordAssistantMessage(
        userId,
        conversationId,
        agent.id,
        result.content,
        result.finishReason === "cancelled" ? "error" : "complete",
      );

      conversationService.syncAgentModelPreference(
        userId,
        agent,
        prepared.model,
        prepared.provider,
      );

      logger.info("chat_turn_completed", {
        correlationId,
        requestId,
        meta: {
          provider: prepared.provider,
          model: result.model,
          finishReason: result.finishReason,
          latencyMs: result.latencyMs,
          toolCount: result.toolExecutions.length,
        },
      });

      const responsePayload = {
        requestId,
        correlationId,
        conversationId,
        message: assistantMsg,
        userMessage: userMsg,
        usage: result.usage,
        finishReason: result.finishReason,
        latencyMs: result.latencyMs,
        toolExecutions:
          result.toolExecutions.length > 0 ? result.toolExecutions : undefined,
        pendingConfirmations:
          result.pendingConfirmations.length > 0
            ? result.pendingConfirmations
            : undefined,
      };

      if (isStream) {
        if (result.pendingConfirmations.length > 0) {
          writeSseEvent(res, "tool_confirmation_required", {
            pendingConfirmations: result.pendingConfirmations,
          });
        }
        writeSseEvent(res, "done", responsePayload);
        res.end();
      } else {
        sendJson(200, responsePayload, rateHeaders);
      }
    } catch (err: any) {
      const timedOut = tracked.wasTimedOut();
      tracked.cleanup(true);
      res.off("close", onClose);

      const mapped = mapProviderFailure(err, timedOut);
      logger.warn("chat_turn_failed", {
        correlationId,
        requestId,
        meta: {
          code: mapped.code,
          status: mapped.status,
          provider: prepared.provider,
        },
      });

      if (isStream) {
        if (!res.writableEnded) {
          writeSseEvent(res, "error", {
            error: mapped.code,
            message: mapped.message,
            correlationId,
            requestId,
          });
          res.end();
        }
      } else if (!res.writableEnded) {
        sendError(mapped.status, mapped.code, mapped.message);
      }
    }
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/chat/cancel") {
    const requestId =
      typeof body.requestId === "string" ? body.requestId.trim() : "";
    if (!requestId) {
      sendError(400, "missing_request_id", "requestId is required");
      return true;
    }
    const cancelRes = runtime.requestRegistry.cancelRequest(
      requestId,
      userId,
      typeof body.reason === "string" ? body.reason : "USER_CANCELLED",
    );
    if (!cancelRes.found) {
      sendError(
        404,
        "request_not_found",
        "No active request found for the supplied requestId",
      );
      return true;
    }
    sendJson(
      200,
      { cancelled: cancelRes.cancelled, requestId, correlationId },
      rateHeaders,
    );
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/chat/messages") {
    const conversationId = url.searchParams.get("conversationId") || undefined;
    const messages = companionRepo.listMessages(userId, conversationId, 50);
    sendJson(200, { messages }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/chat/clear") {
    companionRepo.clearMessages(userId, body.conversationId);
    sendJson(200, { message: "Chat history cleared" }, rateHeaders);
    return true;
  }

  return false;
}
