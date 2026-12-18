import crypto from "node:crypto";
import type {
  AIProviderId,
  ChatAttachment,
  ContextTurnMetadata,
} from "@vrm/platform-contracts";
import { estimateTokens } from "@vrm/shared";
import type { ContextManagementEngine } from "../services/context-management/index.js";
import type { AuthService } from "../auth-service.js";
import type { CompanionRepository } from "../companion-repository.js";
import type { ToolExecutor } from "../tool-executor.js";
import type { AgentSolarisBridgeService } from "../tool-library/application/agent-solaris-bridge.service.js";
import {
  writeSseEvent,
  type HttpRequestContext,
} from "../http/http-helpers.js";
import { RequestOverloadedError } from "../runtime/request-registry.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import type { ContextComposerService } from "../services/context-composer.service.js";
import {
  ConversationAgentMismatchError,
  type ConversationService,
} from "../services/conversation.service.js";
import type { LocalModelManagerService } from "../services/local-model-manager.service.js";
import type { ModelUsageService } from "../services/model-usage.service.js";
import type { ResourceSaverService } from "../services/resource-saver.service.js";
import type { AutonomousMemoryEngine } from "../memory/engine/index.js";
import { fetchWebsiteAttachment } from "../services/url-context.service.js";
import { createExecutionTrace, createLogger } from "../services/logger.js";

const logger = createLogger("ChatRoutes");

const DEFAULT_CHAT_TIMEOUT_MS = Math.max(
  1000,
  Math.min(600000, Number(process.env.YCW_CHAT_TIMEOUT_MS) || 180000),
);
const MAX_CHAT_TIMEOUT_MS = 600000;

function mapProviderFailure(
  err: any,
  timedOut: boolean,
  timeoutMs: number = DEFAULT_CHAT_TIMEOUT_MS,
): { status: number; code: string; message: string } {
  if (err?.code === "runtime_overloaded") {
    return {
      status: 503,
      code: "runtime_overloaded",
      message: err?.message || "AI runtime concurrency capacity reached",
    };
  }
  if (
    err?.code === "runtime_crashed" ||
    err?.code === "runtime_unavailable" ||
    err?.code === "local_runtime_missing" ||
    err?.code === "local_runtime_incompatible"
  ) {
    return {
      status: 503,
      code: err.code,
      message: err?.message || "AI runtime temporarily unavailable",
    };
  }
  if (
    err?.code === "invalid_request" ||
    err?.code === "local_model_not_found" ||
    err?.code === "local_model_config_missing" ||
    err?.code === "invalid_local_model"
  ) {
    return {
      status: 400,
      code: err.code,
      message: err?.message || "Invalid AI runtime request",
    };
  }
  if (
    timedOut ||
    err?.code === "provider_timeout" ||
    err?.message === "PROVIDER_REQUEST_TIMEOUT" ||
    (err?.name === "AbortError" && timedOut)
  ) {
    const secs = Math.max(1, Math.round(timeoutMs / 1000));
    return {
      status: 504,
      code: "provider_timeout",
      message: `The AI model provider request timed out after ${secs} seconds`,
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
    err?.code === "provider_auth_error" ||
    err?.httpStatus === 401 ||
    err?.httpStatus === 403 ||
    errMsg.includes("401") ||
    errMsg.includes("403") ||
    errMsg.toLowerCase().includes("authentication error") ||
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

function extractHttpUrlsFromPrompt(text: string, maxUrls = 3): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)\]]+$/, "");
    if (!cleaned || seen.has(cleaned)) continue;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        seen.add(cleaned);
        out.push(parsed.toString());
        if (out.length >= maxUrls) break;
      }
    } catch {
      // Ignore malformed URLs in prompt prose
    }
  }
  return out;
}

function sanitizeIncomingAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set(["text", "image", "audio", "url"]);
  const out: ChatAttachment[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const kind = String(rec.kind || "");
    const name = String(rec.name || "")
      .trim()
      .slice(0, 180);
    if (!validKinds.has(kind) || !name) continue;
    out.push({
      id:
        typeof rec.id === "string" && rec.id.trim()
          ? rec.id.trim().slice(0, 80)
          : `att_${crypto.randomUUID()}`,
      kind: kind as ChatAttachment["kind"],
      name,
      mimeType:
        typeof rec.mimeType === "string"
          ? rec.mimeType.slice(0, 120)
          : undefined,
      sizeBytes:
        typeof rec.sizeBytes === "number" && rec.sizeBytes >= 0
          ? Math.floor(rec.sizeBytes)
          : undefined,
      textContent:
        typeof rec.textContent === "string"
          ? rec.textContent.slice(0, 120_000)
          : undefined,
      dataBase64:
        typeof rec.dataBase64 === "string"
          ? rec.dataBase64.slice(0, 4_000_000)
          : undefined,
      url: typeof rec.url === "string" ? rec.url.slice(0, 2048) : undefined,
      excerpt:
        typeof rec.excerpt === "string"
          ? rec.excerpt.slice(0, 12_000)
          : undefined,
    });
  }
  return out;
}

/**
 * Handles synchronous chat completion, SSE streaming chat, URL attachment extraction, explicit cancellation, history, and clear.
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
    autonomousMemory?: AutonomousMemoryEngine;
    localModelManager?: LocalModelManagerService;
    modelUsageService?: ModelUsageService;
    resourceSaverService?: ResourceSaverService;
    contextManagementEngine?: ContextManagementEngine;
    solarisBridge?: AgentSolarisBridgeService;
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
    solarisBridge,
  } = deps;

  if (method === "POST" && pathname === "/api/v1/chat/fetch-url") {
    const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
    if (!rawUrl) {
      sendError(400, "missing_url", "Website URL is required");
      return true;
    }
    try {
      const attachment = await fetchWebsiteAttachment(rawUrl);
      logger.info("url_fetch_completed", {
        system: "TS-ControlPlane",
        service: "UrlContextService.fetchWebsiteAttachment",
        correlationId,
        input: { url: rawUrl },
        output: { title: attachment.name, sizeBytes: attachment.sizeBytes },
      });
      sendJson(200, { attachment }, rateHeaders);
    } catch (err: any) {
      logger.warn("url_fetch_failed", {
        system: "TS-ControlPlane",
        service: "UrlContextService.fetchWebsiteAttachment",
        correlationId,
        input: { url: rawUrl },
        output: { errorMessage: err?.message },
      });
      sendError(
        400,
        "url_fetch_failed",
        err?.message || "Failed to fetch website content",
      );
    }
    return true;
  }

  if (
    method === "POST" &&
    (pathname === "/api/v1/chat/completions" ||
      pathname === "/api/v1/chat/stream")
  ) {
    const isStream = pathname === "/api/v1/chat/stream";
    const attachments = sanitizeIncomingAttachments(body.attachments);
    const rawText = String(body.message || "").trim();
    if (!rawText && attachments.length === 0) {
      sendError(
        400,
        "empty_message",
        "Message content or at least one attachment is required",
      );
      return true;
    }
    const rawContent =
      rawText ||
      `[Attached ${attachments.map((a) => `${a.kind}: ${a.name}`).join(", ")}]`;

    // Automatically enrich any public http(s) URLs pasted directly into the prompt
    if (rawText && attachments.length < 6) {
      const existingUrls = new Set(
        attachments.map((a) => a.url).filter((u): u is string => Boolean(u)),
      );
      for (const promptUrl of extractHttpUrlsFromPrompt(rawText)) {
        if (attachments.length >= 6) break;
        if (existingUrls.has(promptUrl)) continue;
        try {
          const urlAttachment = await fetchWebsiteAttachment(promptUrl, {
            timeoutMs: 3500,
          });
          attachments.push(urlAttachment);
          existingUrls.add(promptUrl);
        } catch {
          // Keep inline prompt URL intact even if remote webpage refuses automated fetch
        }
      }
    }

    const requestedAgentId =
      typeof body.agentId === "string" && body.agentId.trim()
        ? body.agentId.trim()
        : undefined;
    const requestedConvId =
      typeof body.conversationId === "string" && body.conversationId.trim()
        ? body.conversationId.trim()
        : undefined;

    let resolvedPair: {
      conversationId: string;
      agent: NonNullable<ReturnType<typeof companionRepo.getAgentById>>;
    } | null = null;
    try {
      resolvedPair = conversationService.resolveConversationAndAgent(
        userId,
        requestedConvId,
        requestedAgentId,
      );
    } catch (err) {
      if (err instanceof ConversationAgentMismatchError) {
        sendError(409, err.code, err.message, rateHeaders);
        return true;
      }
      throw err;
    }

    if (!resolvedPair) {
      sendError(404, "agent_not_found", "No active Agent profile found");
      return true;
    }
    const { conversationId, agent } = resolvedPair;
    if (agent.status === "archived") {
      sendError(
        400,
        "agent_archived",
        `Agent '${agent.name}' is archived and cannot be used in chat.`,
      );
      return true;
    }

    const requestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim()
        : `chat_${crypto.randomUUID()}`;
    const turnStartedAt = Date.now();
    const trace = createExecutionTrace(logger, {
      system: "TS-ControlPlane",
      correlationId,
      requestId,
    });

    logger.info("chat_turn_started", {
      system: "TS-ControlPlane",
      service: "TurnPipeline",
      correlationId,
      requestId,
      input: {
        stream: isStream,
        conversationId,
        agentId: agent.id,
        attachmentCount: attachments.length,
        promptPreview: rawContent.slice(0, 120),
      },
    });

    const userMsg = conversationService.recordUserMessage(
      userId,
      conversationId,
      agent.id,
      rawContent,
      attachments,
    );
    // Snapshot history synchronously right after recording userMsg so concurrent requests on the same conversation never interleave history!
    const chatHistory = conversationService.getHistoryWindow(
      userId,
      conversationId,
      12,
    );
    const updatedConversation = companionRepo.getConversationById(
      userId,
      conversationId,
    );
    trace.step("db_save_and_history", {
      service: "ConversationService",
      output: {
        conversationId,
        historyTurns: chatHistory.length,
        userMsgId: userMsg.id,
      },
    });

    const taskPlan = await contextComposer
      .routeIntent(userId, agent, rawContent, {
        hasAttachments: attachments.length > 0,
      })
      .catch(() => undefined);

    const plannedHistoryWindow = Math.max(
      1,
      Math.min(12, taskPlan?.historyPolicy?.windowSize ?? 12),
    );
    const scopedChatHistory =
      chatHistory.length > plannedHistoryWindow
        ? chatHistory.slice(-plannedHistoryWindow)
        : chatHistory;
    trace.step("intent_routing", {
      service: "ContextComposer.routeIntent",
      output: {
        intent: taskPlan?.primaryIntent ?? "default",
        historyWindow: plannedHistoryWindow,
        scopedTurns: scopedChatHistory.length,
        toolsAllowed: taskPlan?.executionPolicy?.allowTools ?? true,
        memoryPolicy: taskPlan?.memoryPolicy ?? "default",
      },
    });

    const prepared = contextComposer.prepareContext(userId, agent, rawContent, {
      conversationId,
      incognito: Boolean(body.incognito),
      requestedModel: body.model,
      requestedProvider: body.provider,
      taskPlan,
      history: scopedChatHistory,
      attachments,
    });
    trace.step("context_and_memory_prepare", {
      service: "ContextComposer.prepareContext",
      output: {
        provider: prepared.provider,
        model: prepared.model,
        rules: prepared.rules.length,
        skills: prepared.skills.length,
        memories: prepared.memories.length,
        candidateMemories: prepared.candidateMemories.length,
        tools: prepared.tools.length,
        ...(prepared.autonomousCapsule
          ? {
              branches: prepared.autonomousCapsule.routedBranches?.length ?? 0,
              memCandidates:
                prepared.autonomousCapsule.candidatesEvaluated ?? 0,
              memLatencyMs: prepared.autonomousCapsule.latencyMs,
            }
          : {}),
      },
    });

    const modelPrefs = companionRepo.getModelManagerPreferences(userId);
    const resolveReadyFallback = (): {
      id: string;
      localPath: string;
    } | null => {
      if (!deps.localModelManager) return null;
      if (modelPrefs.preferredFallbackModelId) {
        const prefPath = deps.localModelManager.getReadyModelPath(
          modelPrefs.preferredFallbackModelId,
        );
        if (prefPath) {
          return {
            id: modelPrefs.preferredFallbackModelId,
            localPath: prefPath,
          };
        }
      }
      return deps.localModelManager.getFirstReadyModel();
    };

    let activeProvider: AIProviderId = prepared.provider;
    let activeModel = prepared.model;
    let activeApiKey = "";
    let activeModelPath: string | undefined;
    let fallbackInfo:
      | {
          fallbackUsed: true;
          fromProvider: AIProviderId;
          fromModel: string;
          reason: "missing_provider_key" | "rate_limit_exceeded";
        }
      | undefined;

    if (activeProvider === "local") {
      const localPath = deps.localModelManager?.getReadyModelPath(activeModel);
      if (!localPath) {
        sendError(
          400,
          "local_model_not_ready",
          `Local model "${activeModel}" is not downloaded yet. Open Model Manager to download Qwen3.`,
        );
        return true;
      }
      activeModelPath = localPath;
    } else {
      const decryptedKey = authService.getDecryptedSecret(
        userId,
        activeProvider,
      );
      if (!decryptedKey) {
        const readyFallback = modelPrefs.autoFallbackToLocal
          ? resolveReadyFallback()
          : null;
        if (readyFallback) {
          fallbackInfo = {
            fallbackUsed: true,
            fromProvider: activeProvider,
            fromModel: activeModel,
            reason: "missing_provider_key",
          };
          activeProvider = "local";
          activeModel = readyFallback.id;
          activeModelPath = readyFallback.localPath;
        } else {
          sendError(
            400,
            "missing_provider_key",
            `No API key configured for ${activeProvider}. Add your key or download an offline Qwen3 model in Model Manager.`,
          );
          return true;
        }
      } else {
        activeApiKey = decryptedKey;
      }
    }

    const requestOverrides = {
      ...(typeof body.temperature === "number"
        ? { temperature: body.temperature }
        : {}),
      ...(typeof body.maxTokens === "number"
        ? { maxTokens: body.maxTokens }
        : {}),
      ...(typeof body.topP === "number" ? { topP: body.topP } : {}),
      ...(typeof body.topK === "number" ? { topK: body.topK } : {}),
      ...(typeof body.presencePenalty === "number"
        ? { presencePenalty: body.presencePenalty }
        : {}),
      ...(typeof body.frequencyPenalty === "number"
        ? { frequencyPenalty: body.frequencyPenalty }
        : {}),
      ...(typeof body.repeatPenalty === "number"
        ? { repeatPenalty: body.repeatPenalty }
        : {}),
      ...(typeof body.contextLength === "number"
        ? { contextLength: body.contextLength }
        : {}),
    };
    const effectiveParams = companionRepo.resolveEffectiveModelParameters(
      userId,
      activeProvider,
      activeModel,
      Object.keys(requestOverrides).length > 0 ? requestOverrides : undefined,
    );

    let turnHistory = scopedChatHistory;
    let effectiveSystemPrompt = prepared.systemPrompt;
    let contextManagementMeta: ContextTurnMetadata | null = null;

    if (deps.contextManagementEngine) {
      const resolvedContextCfg =
        deps.contextManagementEngine.configs.resolveEffectiveConfig(
          userId,
          activeProvider,
          activeModel,
          conversationId,
        );
      if (resolvedContextCfg.effective.enabled) {
        const assembled =
          deps.contextManagementEngine.assembler.assembleForTurn({
            userId,
            conversationId,
            config: resolvedContextCfg.effective,
            activeSource: resolvedContextCfg.activeSource,
            baseSystemPrompt: prepared.systemPrompt,
            tools: prepared.tools,
            memoryCapsule: prepared.memoryCapsule,
            modelContextLimit: effectiveParams.contextLength,
          });
        turnHistory = assembled.history;
        effectiveSystemPrompt = assembled.systemPrompt;
        contextManagementMeta = assembled.metadata;
      }
    }

    const optimization = deps.resourceSaverService
      ? deps.resourceSaverService.optimizeChatContext(
          {
            config: modelPrefs.resourceSaver,
            history: turnHistory,
            memories: prepared.memories,
            candidateMemories: prepared.candidateMemories,
            attachments,
            parameters: effectiveParams,
          },
          userId,
        )
      : {
          applied: false,
          mode: modelPrefs.resourceSaver.profile,
          history: turnHistory,
          memories: prepared.memories,
          candidateMemories: prepared.candidateMemories,
          attachments,
          parameters: effectiveParams,
          savedTokensEst: 0,
          turnsTrimmed: 0,
          memoriesTrimmed: 0,
          attachmentsCompacted: 0,
        };

    const budgetCheck = contextComposer.budgetManager.enforceBudget({
      provider: activeProvider,
      model: activeModel,
      modelContextWindow: optimization.parameters.contextLength,
      outputBudget: optimization.parameters.maxTokens,
      prepared,
      userMessage: rawContent,
      history: optimization.history,
      memories: optimization.memories,
      attachments: optimization.attachments,
    });

    const effectiveHistory = budgetCheck.history;
    const effectiveMemories = budgetCheck.memories;
    const effectiveCandidateMemories = optimization.candidateMemories;
    const effectiveAttachments = budgetCheck.attachments;
    const boundedParams = optimization.parameters;

    trace.step("assemble_and_budget", {
      service: "ResourceSaver -> ContextBudgetManager",
      output: {
        saverMode: optimization.mode,
        contextLen: boundedParams.contextLength,
        maxTokens: boundedParams.maxTokens,
        tokensBefore: budgetCheck.report.totalBeforeTokens,
        tokensAfter: budgetCheck.report.totalAfterTokens,
        budget: budgetCheck.report.availableInputBudget,
        historyTurns: effectiveHistory.length,
        memories: effectiveMemories.length,
        trimmed:
          budgetCheck.report.trimmedComponents.length > 0
            ? budgetCheck.report.trimmedComponents.join(",")
            : "none",
      },
    });

    const requestTimeoutMs =
      typeof body.timeoutMs === "number" && body.timeoutMs > 0
        ? Math.min(MAX_CHAT_TIMEOUT_MS, Math.max(1000, body.timeoutMs))
        : DEFAULT_CHAT_TIMEOUT_MS;

    let tracked;
    try {
      tracked = runtime.requestRegistry.beginRequest({
        requestId,
        userId,
        correlationId,
        kind: "chat",
        timeoutMs: requestTimeoutMs,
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
        conversation: updatedConversation,
        userMessage: userMsg,
        provider: activeProvider,
        model: activeModel,
        ...(fallbackInfo ? { fallbackInfo } : {}),
        ...(contextManagementMeta
          ? { contextManagement: contextManagementMeta }
          : {}),
      });
    }

    trace.step("sidecar_dispatch", {
      service: `AIRuntimeGateway(${runtime.gateway.name})`,
      input: {
        provider: activeProvider,
        model: activeModel,
        stream: isStream,
        historyTurns: effectiveHistory.length,
        fallbackUsed: Boolean(fallbackInfo),
      },
    });

    let emittedTextDelta = false;
    const executeWithTarget = (
      targetProvider: AIProviderId,
      targetModel: string,
      targetApiKey: string,
      targetModelPath: string | undefined,
      paramsToUse: ReturnType<
        typeof companionRepo.resolveEffectiveModelParameters
      >,
    ) =>
      runtime.gateway.executeChatTurn(
        {
          requestId,
          correlationId,
          userId,
          provider: targetProvider,
          model: targetModel,
          apiKey: targetApiKey,
          modelPath: targetModelPath,
          userMessage: rawContent,
          systemPrompt: effectiveSystemPrompt,
          history: effectiveHistory,
          attachments: effectiveAttachments,
          agent: prepared.agent,
          rules: prepared.rules,
          skills: prepared.skills,
          memories: effectiveMemories,
          candidateMemories: effectiveCandidateMemories,
          tools: prepared.tools,
          stream: isStream,
          temperature: paramsToUse.temperature,
          maxTokens: paramsToUse.maxTokens,
          topP: paramsToUse.topP,
          topK: paramsToUse.topK,
          presencePenalty: paramsToUse.presencePenalty,
          frequencyPenalty: paramsToUse.frequencyPenalty,
          repeatPenalty: paramsToUse.repeatPenalty,
          contextLength: paramsToUse.contextLength,
          maxLocalThreads: modelPrefs.resourceSaver.enabled
            ? modelPrefs.resourceSaver.maxLocalThreads
            : undefined,
          localIdleUnloadSeconds: modelPrefs.resourceSaver.enabled
            ? modelPrefs.resourceSaver.localIdleUnloadSeconds
            : 0,
          timeoutMs: requestTimeoutMs,
          confirmedToolCallIds: Array.isArray(body.confirmedToolCallIds)
            ? body.confirmedToolCallIds.map(String)
            : undefined,
          contextPlan: prepared.contextPlan,
          costBreakdown: prepared.costBreakdown,
          ...(prepared.taskPlan ? { taskPlan: prepared.taskPlan } : {}),
          ...(prepared.stabilityZones?.stableContext
            ? { stablePromptPrefix: prepared.stabilityZones.stableContext }
            : {}),
        },
        {
          onDelta: isStream
            ? (delta) => {
                if (delta.kind === "text_delta" && delta.text) {
                  emittedTextDelta = true;
                }
                writeSseEvent(res, "delta", delta);
              }
            : undefined,
          onToolCall: async (call, confirmed) => {
            if (solarisBridge && solarisBridge.handlesTool(call.name)) {
              const matchedDef = prepared.tools.find(
                (t) => t.name === call.name,
              );
              return toolExecutor.optimizer.executeWithOptimization(
                {
                  userId,
                  agentId: agent.id,
                  conversationId,
                  toolId: call.name,
                  toolName: call.name,
                  permissionLevel: matchedDef?.permissionLevel ?? "read-only",
                  args: call.arguments,
                },
                () =>
                  solarisBridge.executeForAgent(
                    userId,
                    agent.id,
                    call.name,
                    call.arguments,
                    { conversationId, confirmed },
                  ),
              );
            }
            return toolExecutor.execute(
              userId,
              call.name,
              {
                toolId: call.name,
                agentId: agent.id,
                conversationId,
                args: call.arguments,
                confirmed,
              },
              { timeoutMs: 15000, requireAgentBinding: true },
            );
          },
        },
        tracked.controller.signal,
      );

    let recordedRateLimit = false;
    try {
      let result;
      const aiDispatchStarted = performance.now();
      try {
        result = await executeWithTarget(
          activeProvider,
          activeModel,
          activeApiKey,
          activeModelPath,
          boundedParams,
        );
        trace.step("ai_runtime_response", {
          service: `AIRuntimeGateway(${runtime.gateway.name})`,
          durationMs: performance.now() - aiDispatchStarted,
          output: {
            provider: activeProvider,
            model: result.model,
            finishReason: result.finishReason,
            replyChars: result.content.length,
            toolCount: result.toolExecutions.length,
          },
        });
      } catch (primaryErr: any) {
        const primaryMapped = mapProviderFailure(
          primaryErr,
          tracked.wasTimedOut(),
          requestTimeoutMs,
        );
        if (primaryMapped.code === "rate_limit_exceeded") {
          recordedRateLimit = true;
          deps.modelUsageService?.recordRateLimitEvent(
            userId,
            activeProvider,
            activeModel,
            requestId,
            primaryMapped.message,
            {
              conversationId,
              latencyMs: Date.now() - turnStartedAt,
            },
          );
        }
        const canQuotaFallback =
          !emittedTextDelta &&
          activeProvider !== "local" &&
          modelPrefs.autoFallbackToLocal &&
          primaryMapped.code === "rate_limit_exceeded";
        const readyFallback = canQuotaFallback ? resolveReadyFallback() : null;
        if (!readyFallback) {
          throw primaryErr;
        }

        fallbackInfo = {
          fallbackUsed: true,
          fromProvider: activeProvider,
          fromModel: activeModel,
          reason: "rate_limit_exceeded",
        };
        activeProvider = "local";
        activeModel = readyFallback.id;
        activeModelPath = readyFallback.localPath;
        const rawFallbackParams = companionRepo.resolveEffectiveModelParameters(
          userId,
          "local",
          activeModel,
        );
        const fallbackParams = deps.resourceSaverService
          ? deps.resourceSaverService.optimizeChatContext({
              config: modelPrefs.resourceSaver,
              history: effectiveHistory,
              memories: effectiveMemories,
              candidateMemories: effectiveCandidateMemories,
              attachments: effectiveAttachments,
              parameters: rawFallbackParams,
            }).parameters
          : rawFallbackParams;
        if (isStream) {
          writeSseEvent(res, "meta", {
            requestId,
            correlationId,
            conversationId,
            conversation: updatedConversation,
            userMessage: userMsg,
            provider: activeProvider,
            model: activeModel,
            fallbackInfo,
          });
        }
        const fallbackStarted = performance.now();
        result = await executeWithTarget(
          activeProvider,
          activeModel,
          "",
          activeModelPath,
          fallbackParams,
        );
        trace.step("fallback_ai_response", {
          service: `AIRuntimeGateway(${runtime.gateway.name})`,
          durationMs: performance.now() - fallbackStarted,
          output: {
            fromProvider: fallbackInfo.fromProvider,
            provider: activeProvider,
            model: result.model,
            finishReason: result.finishReason,
            replyChars: result.content.length,
          },
        });
      }

      tracked.cleanup(false);
      res.off("close", onClose);

      const assistantMsg = conversationService.recordAssistantMessage(
        userId,
        conversationId,
        agent.id,
        result.content,
        result.finishReason === "cancelled" ? "error" : "complete",
        result.usage?.totalTokens,
      );

      const fallbackPromptTokens =
        result.usage?.promptTokens && result.usage.promptTokens > 0
          ? result.usage.promptTokens
          : estimateTokens(
              `${effectiveSystemPrompt}\n${effectiveHistory.map((h) => h.content).join("\n")}\n${rawContent}`,
            );
      const fallbackCompletionTokens =
        result.usage?.completionTokens && result.usage.completionTokens > 0
          ? result.usage.completionTokens
          : estimateTokens(result.content);
      const fallbackTotalTokens =
        result.usage?.totalTokens && result.usage.totalTokens > 0
          ? result.usage.totalTokens
          : fallbackPromptTokens + fallbackCompletionTokens;

      if (result.usage) {
        contextComposer.cacheAnalytics.record(result.usage);
        if (result.usage.promptTokens && result.usage.promptTokens > 0) {
          contextComposer.budgetManager.recordActualUsageCalibration(
            activeProvider,
            activeModel,
            budgetCheck.report.totalAfterTokens,
            result.usage.promptTokens,
          );
        }
      }

      deps.modelUsageService?.recordUsage(userId, {
        provider: activeProvider,
        modelId: activeModel,
        conversationId,
        requestId,
        promptTokens: fallbackPromptTokens,
        completionTokens: fallbackCompletionTokens,
        totalTokens: fallbackTotalTokens,
        latencyMs: result.latencyMs || Date.now() - turnStartedAt,
        status: fallbackInfo ? "fallback" : "success",
        fallbackFromProvider: fallbackInfo?.fromProvider,
        fallbackFromModel: fallbackInfo?.fromModel,
        resourceSaverMode: optimization.mode,
        savedTokensEst: optimization.savedTokensEst,
      });

      // Only persist explicit user model choices (don't overwrite cloud agent preference on transient fallback)
      if (!fallbackInfo) {
        conversationService.syncAgentModelPreference(
          userId,
          agent,
          activeModel,
          activeProvider,
        );
      }

      // Non-blocking post-turn Autonomous Memory learning enqueue (AMEM-09 cutover)
      if (deps.autonomousMemory && !body.incognito) {
        try {
          const isPureUrlPrompt = /^https?:\/\/\S+$/i.test(rawText);
          if (rawText && !isPureUrlPrompt) {
            deps.autonomousMemory.scheduler.enqueueTurn({
              userId,
              conversationId,
              messageId: userMsg.id,
              agentId: agent.id,
              provenanceSource: "user_direct",
              userUtterance: rawText,
              assistantReply: result.content,
              incognito: Boolean(body.incognito),
            });
          }

          if (attachments.length > 0) {
            deps.autonomousMemory.ingestion.ingestChatAttachments(userId, {
              agentId: agent.id,
              conversationId,
              messageId: userMsg.id,
              attachments,
              incognito: Boolean(body.incognito),
            });
          }
        } catch (enqueueErr: any) {
          logger.warn("chat_memory_enqueue_failed", {
            correlationId,
            meta: { error: enqueueErr?.message || "Memory enqueue warning" },
          });
        }
      }

      trace.step("persist_and_memory_enqueue", {
        service: "ConversationService -> AutonomousMemory",
        output: {
          assistantMsgId: assistantMsg.id,
          totalTokens: fallbackTotalTokens,
          memoryEnqueued: Boolean(deps.autonomousMemory && !body.incognito),
        },
      });

      logger.info("chat_turn_completed", {
        system: "TS-ControlPlane",
        service: `AIRuntimeGateway(${runtime.gateway.name}).executeChatTurn`,
        correlationId,
        requestId,
        durationMs: Date.now() - turnStartedAt,
        elapsedMs: trace.elapsedMs(),
        output: {
          status: 200,
          provider: activeProvider,
          model: result.model,
          finishReason: result.finishReason,
          replyChars: result.content.length,
          toolCount: result.toolExecutions.length,
          usage: result.usage,
        },
        meta: {
          stepsMs: trace.getStepBreakdown(),
        },
      });

      const finalConversation = companionRepo.getConversationById(
        userId,
        conversationId,
      );

      const responsePayload = {
        requestId,
        correlationId,
        conversationId,
        conversation: finalConversation,
        message: assistantMsg,
        userMessage: userMsg,
        provider: activeProvider,
        model: activeModel,
        ...(fallbackInfo ? { fallbackInfo } : {}),
        ...(contextManagementMeta
          ? { contextManagement: contextManagementMeta }
          : {}),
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

      const mapped = mapProviderFailure(err, timedOut, requestTimeoutMs);
      if (
        !recordedRateLimit &&
        mapped.code !== "request_cancelled" &&
        deps.modelUsageService
      ) {
        if (mapped.code === "rate_limit_exceeded") {
          deps.modelUsageService.recordRateLimitEvent(
            userId,
            activeProvider,
            activeModel,
            requestId,
            mapped.message,
            {
              conversationId,
              latencyMs: Date.now() - turnStartedAt,
            },
          );
        } else {
          deps.modelUsageService.recordUsage(userId, {
            provider: activeProvider,
            modelId: activeModel,
            conversationId,
            requestId,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            latencyMs: Date.now() - turnStartedAt,
            status: "error",
            errorCode: mapped.code,
          });
        }
      }
      logger.warn("chat_turn_failed", {
        system: "TS-ControlPlane",
        service: `AIRuntimeGateway(${runtime.gateway.name}).executeChatTurn`,
        correlationId,
        requestId,
        durationMs: Date.now() - turnStartedAt,
        elapsedMs: trace.elapsedMs(),
        input: {
          provider: activeProvider,
          model: activeModel,
          stream: isStream,
        },
        output: {
          code: mapped.code,
          status: mapped.status,
          errorMessage: mapped.message,
        },
        meta: {
          stepsMs: trace.getStepBreakdown(),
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
