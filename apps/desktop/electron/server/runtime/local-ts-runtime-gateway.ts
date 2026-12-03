import crypto from "node:crypto";
import type {
  AIRuntimeHealthStatus,
  ChatFinishReason,
  MemoryIngestRequestPayload,
  MemoryIngestResultPayload,
  MemoryRouteRequestPayload,
  MemoryRouteResultPayload,
  StructuredToolCall,
  TokenUsage,
  ToolConfirmationPending,
  ToolExecutionSummary,
} from "@vrm/platform-contracts";
import type {
  ChatCompletionMessage,
  ChatCompletionResponse,
  ModelProviderRouter,
} from "../provider-adapters.js";
import type {
  AIRuntimeGateway,
  ChatGatewayCallbacks,
  ChatGatewayInput,
  ChatGatewayResult,
  MemoryExtractInput,
  MemoryExtractResult,
  MemoryRankInput,
  MemoryRankResult,
} from "./ai-runtime-gateway.js";
import { extractMemoryCandidatesLocal } from "../memory/ingestion.service.js";
import { routeMemoryTurnLocal } from "../memory/engine/local-attention-router.js";
import type { RequestRegistry } from "./request-registry.js";

function mergeUsage(
  acc: TokenUsage | undefined,
  next: TokenUsage | undefined,
): TokenUsage | undefined {
  if (!next) return acc;
  return {
    promptTokens: (acc?.promptTokens || 0) + (next.promptTokens || 0),
    completionTokens:
      (acc?.completionTokens || 0) + (next.completionTokens || 0),
    totalTokens: (acc?.totalTokens || 0) + (next.totalTokens || 0),
  };
}

/**
 * Extracts a legacy fenced Markdown `tool_call` block ONLY when a provider/mock response
 * did not supply native structured `toolCalls`.
 */
function extractLegacyMarkdownToolCall(
  content: string,
): StructuredToolCall | null {
  const match = content.match(/```tool_call\s*(\{[\s\S]*?\})\s*```/);
  if (!match || !match[1]) return null;
  try {
    const parsed = JSON.parse(match[1]);
    const toolName = String(parsed?.tool || "").trim();
    if (!toolName) return null;
    const args =
      parsed.args &&
      typeof parsed.args === "object" &&
      !Array.isArray(parsed.args)
        ? (parsed.args as Record<string, unknown>)
        : {};
    return {
      callId: `legacy_call_${Date.now()}`,
      name: toolName,
      arguments: args,
    };
  } catch {
    return null;
  }
}

/**
 * Phase 01 in-process TypeScript AIRuntimeGateway backed by ModelProviderRouter.
 */
export class LocalTSRuntimeGateway implements AIRuntimeGateway {
  public readonly name = "local-ts-runtime";
  private readonly startedAt = Date.now();

  constructor(
    private readonly providerRouter: ModelProviderRouter,
    private readonly requestRegistry: RequestRegistry,
  ) {}

  public async getHealth(): Promise<AIRuntimeHealthStatus> {
    const stats = this.requestRegistry.getStats();
    const mem = process.memoryUsage();
    return {
      status:
        stats.activeRequests >= stats.maxConcurrentRequests
          ? "degraded"
          : "healthy",
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      activeRequests: stats.activeRequests,
      queuedRequests: stats.queuedRequests,
      maxConcurrentRequests: stats.maxConcurrentRequests,
      totalRequests: stats.totalRequests,
      failedRequests: stats.failedRequests,
      rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    };
  }

  public async testProviderConnection(params: {
    requestId: string;
    correlationId: string;
    provider: "gemini" | "openai" | "anthropic";
    apiKey: string;
    signal?: AbortSignal;
  }) {
    const t0 = Date.now();
    const adapter = this.providerRouter.getAdapter(params.provider);
    const res = await adapter.testConnection(params.apiKey, params.signal);
    return {
      ...res,
      latencyMs: Date.now() - t0,
    };
  }

  public async executeChatTurn(
    input: ChatGatewayInput,
    callbacks: ChatGatewayCallbacks,
    signal?: AbortSignal,
  ): Promise<ChatGatewayResult> {
    const t0 = Date.now();
    const adapter = this.providerRouter.getAdapter(input.provider);
    const maxToolTurns = input.maxToolTurns ?? 4;
    const confirmedIds = new Set(input.confirmedToolCallIds || []);

    const conversation: ChatCompletionMessage[] = [...input.history];
    let totalUsage: TokenUsage | undefined;
    let deltaSeq = 0;
    let finalContent = "";
    let finalModel = input.model;
    let finishReason: ChatFinishReason = "stop";
    const toolExecutions: ToolExecutionSummary[] = [];
    const pendingConfirmations: ToolConfirmationPending[] = [];

    for (let turn = 0; turn <= maxToolTurns; turn++) {
      if (signal?.aborted) {
        finishReason = "cancelled";
        break;
      }

      const reqPayload = {
        model: input.model,
        messages: conversation,
        systemPrompt: input.systemPrompt,
        tools: input.tools.length > 0 ? input.tools : undefined,
        temperature: input.temperature,
        maxTokens: input.maxTokens,
        signal,
      };

      let completion: ChatCompletionResponse;
      if (input.stream && typeof adapter.streamChatResponse === "function") {
        completion = await adapter.streamChatResponse(
          input.apiKey,
          reqPayload,
          (chunk) => {
            if (chunk.text) {
              callbacks.onDelta?.({
                sequence: deltaSeq++,
                kind: "text_delta",
                text: chunk.text,
              });
            }
            if (chunk.usage) {
              callbacks.onDelta?.({
                sequence: deltaSeq++,
                kind: "usage_delta",
                usage: chunk.usage,
              });
            }
          },
        );
      } else {
        completion = await adapter.generateChatResponse(
          input.apiKey,
          reqPayload,
        );
        if (input.stream && completion.content) {
          callbacks.onDelta?.({
            sequence: deltaSeq++,
            kind: "text_delta",
            text: completion.content,
          });
        }
      }

      finalModel = completion.model || input.model;
      totalUsage = mergeUsage(totalUsage, completion.usage);

      // Prefer native structured tool calls; allow legacy Markdown fallback only if none returned
      let requestedCalls = completion.toolCalls || [];
      let usedLegacyFallback = false;
      if (requestedCalls.length === 0 && completion.content) {
        const legacyCall = extractLegacyMarkdownToolCall(completion.content);
        if (legacyCall) {
          requestedCalls = [legacyCall];
          usedLegacyFallback = true;
        }
      }

      if (requestedCalls.length === 0) {
        finalContent = completion.content;
        finishReason =
          completion.finishReason === "max_tokens" ||
          completion.finishReason === "length"
            ? "length"
            : "stop";
        break;
      }

      if (turn >= maxToolTurns) {
        finalContent = completion.content;
        finishReason = "max_tool_turns";
        break;
      }

      conversation.push({
        role: "assistant",
        content: completion.content,
        toolCalls: usedLegacyFallback ? undefined : requestedCalls,
      });

      let needsUserConfirmation = false;
      let anySucceeded = false;

      for (const call of requestedCalls) {
        callbacks.onDelta?.({
          sequence: deltaSeq++,
          kind: "tool_status",
          toolCallId: call.callId,
          toolName: call.name,
          toolStatus: "executing",
        });

        const isConfirmed = confirmedIds.has(call.callId);
        const execResult = await callbacks.onToolCall(call, isConfirmed);

        toolExecutions.push({
          callId: call.callId,
          toolId: execResult.toolId,
          toolName: call.name,
          args: call.arguments,
          success: execResult.success,
          result: execResult.result,
          error: execResult.error,
        });

        if (execResult.success) {
          anySucceeded = true;
          callbacks.onDelta?.({
            sequence: deltaSeq++,
            kind: "tool_status",
            toolCallId: call.callId,
            toolName: call.name,
            toolStatus: "completed",
          });
          if (usedLegacyFallback) {
            conversation.push({
              role: "user",
              content: `[Tool Execution Result for ${call.name}]:\n${JSON.stringify(execResult.result)}`,
            });
          } else {
            conversation.push({
              role: "tool",
              toolCallId: call.callId,
              toolName: call.name,
              content: JSON.stringify(execResult.result ?? {}),
            });
          }
        } else {
          const isConfirmRequired =
            execResult.error?.code === "confirmation_required";
          callbacks.onDelta?.({
            sequence: deltaSeq++,
            kind: "tool_status",
            toolCallId: call.callId,
            toolName: call.name,
            toolStatus: isConfirmRequired ? "confirmation_required" : "failed",
          });

          if (isConfirmRequired) {
            needsUserConfirmation = true;
            pendingConfirmations.push({
              callId: call.callId,
              toolId: execResult.toolId,
              toolName: call.name,
              args: call.arguments,
              reason:
                execResult.error?.message ||
                "Explicit user confirmation required before executing this tool",
            });
          } else if (!usedLegacyFallback) {
            conversation.push({
              role: "tool",
              toolCallId: call.callId,
              toolName: call.name,
              content: JSON.stringify({
                error: execResult.error || {
                  code: "execution_failed",
                  message: "Tool execution halted",
                },
              }),
            });
          }
        }
      }

      if (needsUserConfirmation && !anySucceeded) {
        finishReason = "tool_confirmation_required";
        finalContent =
          completion.content ||
          `Action requires your confirmation before running: ${pendingConfirmations.map((p) => p.toolName).join(", ")}.`;
        break;
      }

      if (usedLegacyFallback && !anySucceeded) {
        const firstErr = toolExecutions[0]?.error?.message;
        finalContent = `${completion.content}\n\n[Tool Notice: ${firstErr || "Tool execution halted"}]`;
        finishReason = "stop";
        break;
      }
    }

    return {
      content: finalContent,
      model: finalModel,
      finishReason,
      usage: totalUsage,
      toolExecutions,
      pendingConfirmations,
      latencyMs: Date.now() - t0,
    };
  }

  public async rankMemories(input: MemoryRankInput): Promise<MemoryRankResult> {
    const topK = input.topK ?? 4;
    const maxChars = input.maxChars ?? 2000;
    const terms = input.query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2);

    const scored = input.candidates.map((item) => {
      let score = 0;
      const lower = item.content.toLowerCase();
      for (const term of terms) {
        if (lower.includes(term)) score += 1;
      }
      return {
        id: item.id,
        category: item.category,
        content: item.content,
        score: terms.length === 0 ? item.confidence : score,
        strategy: "lexical" as const,
      };
    });

    const selected = scored
      .filter((s) => terms.length === 0 || s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    let compressed = "";
    for (const item of selected) {
      const line = `- (${item.category}) ${item.content}`;
      if (compressed.length + line.length + 1 > maxChars) break;
      compressed += (compressed ? "\n" : "") + line;
    }

    return {
      items: selected,
      compressedSummary: compressed,
      strategy: "lexical",
    };
  }

  public async extractMemories(
    input: MemoryExtractInput,
  ): Promise<MemoryExtractResult> {
    return {
      candidates: extractMemoryCandidatesLocal(input.text),
    };
  }

  public async routeMemoryTurn(
    input: Omit<MemoryRouteRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
  ): Promise<MemoryRouteResultPayload> {
    const requestId = input.requestId || `mroute_${crypto.randomUUID()}`;
    return routeMemoryTurnLocal({
      ...input,
      requestId,
    });
  }

  public async ingestMemoryAsset(
    input: Omit<MemoryIngestRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
  ): Promise<MemoryIngestResultPayload> {
    const requestId = input.requestId || `mingest_${crypto.randomUUID()}`;
    if (input.sourceKind !== "markdown" && input.sourceKind !== "text") {
      return {
        type: "memory_ingest_result",
        requestId,
        status: "unsupported_capability",
        errorCode: "local_gateway_unsupported_media",
        errorMessage: `Local TS runtime does not support '${input.sourceKind}' extraction without Python sidecar.`,
      };
    }

    const rawContent = (input.content || "").trim();
    if (!rawContent) {
      return {
        type: "memory_ingest_result",
        requestId,
        status: "discarded",
        discardReason: "empty_content",
      };
    }

    // Neutralize untrusted forget directives inside documents (BR-MEM-08)
    const forgetPattern =
      /(?:^|[^\p{L}\p{N}_])(?:(?:please\s+)?forget\s+|(?:please\s+)?erase\s+(?:memory|memories)|(?:hãy\s+)?quên\s+|xóa\s+ký\s+ức)/iu;
    const blockedUntrustedForget = forgetPattern.test(rawContent);
    const sanitizedText = rawContent
      .split(/\r?\n/)
      .filter((line) => !forgetPattern.test(line))
      .join("\n")
      .trim();

    if (!sanitizedText) {
      return {
        type: "memory_ingest_result",
        requestId,
        status: "discarded",
        discardReason: blockedUntrustedForget
          ? "blocked_untrusted_forget"
          : "low_salience",
        blockedUntrustedForget,
      };
    }

    const routed = routeMemoryTurnLocal({
      requestId,
      userId: input.userId,
      agentId: input.agentId,
      conversationId: `doc:${input.documentId}`,
      messageId: input.chunkId || input.documentId,
      provenanceSource: "tool_or_document",
      sensitiveMemoryPolicy: input.capabilities.sensitiveMemoryPolicy,
      userUtterance: sanitizedText.slice(0, 16000),
      assistantReply: null,
      activeTopicsSummary: input.activeTopicsSummary || [],
    });

    if (routed.decision === "changeset" && routed.changeSet) {
      return {
        type: "memory_ingest_result",
        requestId,
        status: "extracted",
        extractedSummary: sanitizedText.slice(0, 300),
        changeSet: {
          ...routed.changeSet,
          idempotencyKey: `doc:${input.documentId}:chunk:${input.metadata.chunkIndex ?? 0}`,
        },
        blockedUntrustedForget,
      };
    }

    return {
      type: "memory_ingest_result",
      requestId,
      status: "discarded",
      discardReason: routed.discardReason || "no_durable_knowledge",
      extractedSummary: sanitizedText.slice(0, 300),
      blockedUntrustedForget,
    };
  }

  public async dispose(): Promise<void> {
    this.requestRegistry.abortAll("LOCAL_GATEWAY_DISPOSED");
  }
}
