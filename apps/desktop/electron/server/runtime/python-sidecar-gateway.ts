import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import {
  AI_RUNTIME_PROTOCOL_VERSION,
  type AIProviderId,
  type AIRuntimeEnvelope,
  type AIRuntimeHealthStatus,
  type AIRuntimeMessageType,
  type ChatTurnDelta,
  type MemoryIngestRequestPayload,
  type MemoryIngestResultPayload,
  type MemoryRouteRequestPayload,
  type MemoryRouteResultPayload,
  type StructuredToolCall,
  type VisionExecutionProvider,
  type VisionInferenceResult,
  type VisionModelParameters,
  type VisionRuntimeLoadResult,
  type VisionRuntimeUnloadResult,
  type VisionTaskType,
} from "@vrm/platform-contracts";
import { APP_METADATA } from "@vrm/shared";
import type { ProviderTestResult } from "../provider-adapters.js";
import { createLogger, scrubTextSecrets } from "../services/logger.js";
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
import {
  buildIsolatedPythonEnv,
  resolvePythonRuntimeSpec,
  type PythonCommandSpec,
} from "./python-interpreter.js";

const logger = createLogger("PythonSidecarGateway");

export class SidecarGatewayError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus = 502,
  ) {
    super(message);
    this.name = "SidecarGatewayError";
  }
}

interface PendingChatHandler {
  correlationId: string;
  callbacks: ChatGatewayCallbacks;
  confirmedIds: Set<string>;
  startedAt: number;
  firstDeltaLogged: boolean;
  resolve: (result: ChatGatewayResult) => void;
  reject: (err: Error) => void;
  cleanupAbort?: () => void;
}

interface PendingRpcHandler {
  expectedType: AIRuntimeMessageType;
  resolve: (payload: any) => void;
  reject: (err: Error) => void;
  cleanupAbort?: () => void;
}

/**
 * Long-lived Node -> Python asyncio NDJSON sidecar client with concurrent request multiplexing,
 * structured TypeScript tool mediation, request cancellation, and crash recovery.
 */
export class PythonSidecarGateway implements AIRuntimeGateway {
  public readonly name = "python-ai-sidecar";

  private child: ChildProcessWithoutNullStreams | null = null;
  private startPromise: Promise<void> | null = null;
  private disposed = false;
  private stdoutBuffer = "";
  private resolvedSpec: PythonCommandSpec | null = null;
  private lastRestartAt = 0;

  private readonly pendingChats = new Map<string, PendingChatHandler>();
  private readonly pendingRpc = new Map<string, PendingRpcHandler>();
  private negotiatedCapabilities = new Set<string>();

  constructor(
    private readonly maxConcurrentRequests = 16,
    private readonly providerBaseUrls?: Partial<Record<AIProviderId, string>>,
  ) {}

  private buildEnvelope<TType extends AIRuntimeMessageType>(
    type: TType,
    requestId: string,
    correlationId: string,
    payload: Record<string, unknown>,
  ): AIRuntimeEnvelope<TType> {
    return {
      protocolVersion: AI_RUNTIME_PROTOCOL_VERSION,
      type,
      requestId,
      correlationId,
      timestamp: new Date().toISOString(),
      payload,
    };
  }

  private sendFrame(envelope: AIRuntimeEnvelope): void {
    if (!this.child || !this.child.stdin.writable) {
      throw new SidecarGatewayError(
        "runtime_crashed",
        "Python AI sidecar stdin pipe is not writable",
        503,
      );
    }
    this.child.stdin.write(`${JSON.stringify(envelope)}\n`);
  }

  public async ensureStarted(): Promise<void> {
    if (this.disposed) {
      throw new SidecarGatewayError(
        "runtime_crashed",
        "Python AI sidecar gateway has been disposed",
        503,
      );
    }
    if (this.child && this.child.exitCode === null) {
      return;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.spawnAndHandshake().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async spawnAndHandshake(): Promise<void> {
    const bootStart = performance.now();
    const spec = this.resolvedSpec || (await resolvePythonRuntimeSpec());
    if (!spec) {
      throw new SidecarGatewayError(
        "runtime_unavailable",
        "No compatible Python >=3.11 runtime with pydantic & httpx found",
        503,
      );
    }
    this.resolvedSpec = spec;
    const resolveMs = performance.now() - bootStart;

    // Guard rapid crash-restart spin loops
    const sinceLast = Date.now() - this.lastRestartAt;
    if (this.lastRestartAt > 0 && sinceLast < 300) {
      await new Promise((r) => setTimeout(r, 300 - sinceLast));
    }
    this.lastRestartAt = Date.now();

    const env = buildIsolatedPythonEnv(spec.runtimeSrcDir, {
      YCW_MAX_CONCURRENT: String(this.maxConcurrentRequests),
    });

    const proc = spawn(
      spec.command,
      [...spec.prefixArgs, "-u", "-m", "ycw_runtime.main"],
      {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env,
      },
    );

    this.child = proc;
    this.stdoutBuffer = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString("utf8");
      while (true) {
        const nl = this.stdoutBuffer.indexOf("\n");
        if (nl === -1) break;
        const line = this.stdoutBuffer.slice(0, nl).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1);
        if (line) {
          this.handleStdoutLine(line);
        }
      }
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      const inTest =
        Boolean(process.env.NODE_ENV === "test" || process.env.VITEST) &&
        process.env.YCW_VERBOSE_TEST_LOGS !== "1";
      for (const rawLine of chunk.toString("utf8").split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (!line.trim()) continue;
        const scrubbed = scrubTextSecrets(line);
        // Pass Python sidecar stderr directly without double-wrapping inside sidecar_stderr JSON
        if (
          inTest &&
          !scrubbed.includes("[ERROR") &&
          !scrubbed.includes("[WARN")
        ) {
          continue;
        }
        try {
          process.stderr.write(`${scrubbed}\n`);
        } catch {
          // Ignore broken stderr pipe on shutdown
        }
      }
    });

    proc.on("exit", (code, signal) => {
      if (this.child === proc) {
        this.child = null;
      }
      if (!this.disposed) {
        logger.warn("sidecar_exited_unexpectedly", {
          meta: { code, signal },
        });
        this.failAllPending(
          new SidecarGatewayError(
            "runtime_crashed",
            `Python AI runtime exited unexpectedly (code=${code}, signal=${signal})`,
            503,
          ),
        );
      }
    });

    const hsStart = performance.now();
    const hsId = `hs_${crypto.randomUUID()}`;
    const hsAck = await this.rpcCall<{ capabilities?: string[] }>(
      "handshake",
      "handshake_ack",
      hsId,
      hsId,
      {
        clientName: "ycw-desktop",
        clientVersion: APP_METADATA.version,
        maxConcurrentRequests: this.maxConcurrentRequests,
      },
      20000,
    );
    this.negotiatedCapabilities = new Set(
      Array.isArray(hsAck?.capabilities) ? hsAck.capabilities : [],
    );
    const totalBootMs = performance.now() - bootStart;
    const handshakeMs = performance.now() - hsStart;
    logger.info("sidecar_handshake_ok", {
      durationMs: totalBootMs,
      output: {
        pythonVersion: spec.version,
        pid: proc.pid,
        resolveMs: Math.round(resolveMs),
        handshakeMs: Math.round(handshakeMs),
        capabilitiesCount: this.negotiatedCapabilities.size,
      },
      meta: {
        capabilities: Array.from(this.negotiatedCapabilities),
      },
    });
  }

  private failAllPending(err: Error): void {
    for (const entry of this.pendingChats.values()) {
      entry.cleanupAbort?.();
      entry.reject(err);
    }
    this.pendingChats.clear();
    for (const rpc of this.pendingRpc.values()) {
      rpc.cleanupAbort?.();
      rpc.reject(err);
    }
    this.pendingRpc.clear();
  }

  private handleStdoutLine(line: string): void {
    let frame: AIRuntimeEnvelope<AIRuntimeMessageType, any>;
    try {
      frame = JSON.parse(line);
    } catch {
      logger.warn("sidecar_invalid_json_stdout", {
        meta: { snippet: line.slice(0, 120) },
      });
      return;
    }

    const reqId = frame.requestId;

    if (frame.type === "chat_delta") {
      const chat = this.pendingChats.get(reqId);
      if (chat) {
        const delta = frame.payload as ChatTurnDelta;
        if (
          !chat.firstDeltaLogged &&
          delta.kind === "text_delta" &&
          typeof delta.text === "string" &&
          delta.text.length > 0
        ) {
          chat.firstDeltaLogged = true;
          logger.info("sidecar_first_token", {
            system: "TS-ControlPlane",
            correlationId: chat.correlationId,
            requestId: reqId,
            durationMs: performance.now() - chat.startedAt,
            output: {
              ttftMs: Math.round(performance.now() - chat.startedAt),
              firstChunkChars: delta.text.length,
            },
          });
        }
        chat.callbacks.onDelta?.(delta);
      }
      return;
    }

    if (frame.type === "tool_call_request") {
      const chat = this.pendingChats.get(reqId);
      if (!chat) return;
      void this.mediateToolCall(reqId, chat, frame.payload);
      return;
    }

    if (frame.type === "chat_complete") {
      const chat = this.pendingChats.get(reqId);
      if (!chat) return;
      this.pendingChats.delete(reqId);
      chat.cleanupAbort?.();
      chat.resolve({
        content: String(frame.payload.content || ""),
        model: String(frame.payload.model || ""),
        finishReason: frame.payload.finishReason || "stop",
        usage: frame.payload.usage,
        toolExecutions: Array.isArray(frame.payload.toolExecutions)
          ? frame.payload.toolExecutions
          : [],
        pendingConfirmations: Array.isArray(frame.payload.pendingConfirmations)
          ? frame.payload.pendingConfirmations
          : [],
        latencyMs: Number(frame.payload.latencyMs || 0),
      });
      return;
    }

    if (frame.type === "error") {
      const err = new SidecarGatewayError(
        String(frame.payload?.code || "internal_error"),
        String(frame.payload?.message || "Python AI runtime error"),
        Number(frame.payload?.httpStatus || 502),
      );
      // Map well-known error messages for downstream HTTP error classifier
      if (err.code === "provider_timeout") {
        err.message = "PROVIDER_REQUEST_TIMEOUT";
      } else if (err.code === "request_cancelled") {
        err.name = "AbortError";
        err.message = "USER_CANCELLED";
      }

      const chat = this.pendingChats.get(reqId);
      if (chat) {
        this.pendingChats.delete(reqId);
        chat.cleanupAbort?.();
        chat.reject(err);
        return;
      }

      const rpc = this.pendingRpc.get(reqId);
      if (rpc) {
        this.pendingRpc.delete(reqId);
        rpc.cleanupAbort?.();
        rpc.reject(err);
      }
      return;
    }

    const rpc = this.pendingRpc.get(reqId);
    if (rpc && frame.type === rpc.expectedType) {
      this.pendingRpc.delete(reqId);
      rpc.cleanupAbort?.();
      rpc.resolve(frame.payload);
    }
  }

  private async mediateToolCall(
    requestId: string,
    chat: PendingChatHandler,
    payload: {
      callId: string;
      toolNameOrId: string;
      arguments?: Record<string, unknown>;
      confirmed?: boolean;
    },
  ): Promise<void> {
    const call: StructuredToolCall = {
      callId: String(payload.callId),
      name: String(payload.toolNameOrId),
      arguments: payload.arguments || {},
    };
    const isConfirmed =
      Boolean(payload.confirmed) || chat.confirmedIds.has(call.callId);
    const toolStartedAt = performance.now();

    logger.info("tool_mediation_started", {
      system: "TS-ControlPlane",
      service: "ToolExecutor",
      correlationId: chat.correlationId,
      requestId,
      input: {
        tool: call.name,
        callId: call.callId,
        confirmed: isConfirmed,
      },
    });

    try {
      const result = await chat.callbacks.onToolCall(call, isConfirmed);
      const toolDurationMs = performance.now() - toolStartedAt;
      logger.info("tool_mediation_completed", {
        system: "TS-ControlPlane",
        service: "ToolExecutor",
        correlationId: chat.correlationId,
        requestId,
        durationMs: toolDurationMs,
        elapsedMs: toolStartedAt
          ? performance.now() - chat.startedAt
          : undefined,
        output: {
          tool: call.name,
          toolId: result.toolId,
          success: result.success,
          ...(result.error ? { errorCode: result.error.code } : {}),
        },
      });
      this.sendFrame(
        this.buildEnvelope("tool_call_result", requestId, chat.correlationId, {
          callId: call.callId,
          toolId: result.toolId,
          success: result.success,
          result: result.result,
          error: result.error,
          executionTimeMs: result.executionTimeMs,
        }),
      );
    } catch (err: any) {
      logger.warn("tool_mediation_failed", {
        system: "TS-ControlPlane",
        service: "ToolExecutor",
        correlationId: chat.correlationId,
        requestId,
        durationMs: performance.now() - toolStartedAt,
        output: {
          tool: call.name,
          error: err?.message || "TypeScript tool execution failed",
        },
      });
      this.sendFrame(
        this.buildEnvelope("tool_call_result", requestId, chat.correlationId, {
          callId: call.callId,
          toolId: call.name,
          success: false,
          error: {
            code: "execution_failed",
            message: err?.message || "TypeScript tool execution failed",
          },
          executionTimeMs: 0,
        }),
      );
    }
  }

  private rpcCall<T>(
    type: AIRuntimeMessageType,
    expectedType: AIRuntimeMessageType,
    requestId: string,
    correlationId: string,
    payload: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRpc.has(requestId)) {
          this.pendingRpc.delete(requestId);
          reject(
            new SidecarGatewayError(
              "provider_timeout",
              "PROVIDER_REQUEST_TIMEOUT",
              504,
            ),
          );
        }
      }, timeoutMs);

      const onAbort = () => {
        if (this.pendingRpc.has(requestId)) {
          this.pendingRpc.delete(requestId);
          clearTimeout(timer);
          try {
            this.sendFrame(
              this.buildEnvelope(
                "cancel_request",
                `cancel_${requestId}`,
                correlationId,
                { targetRequestId: requestId, reason: "USER_CANCELLED" },
              ),
            );
          } catch {
            // Ignore write errors on abort
          }
          const abortErr = new Error("USER_CANCELLED");
          abortErr.name = "AbortError";
          reject(abortErr);
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      this.pendingRpc.set(requestId, {
        expectedType,
        resolve: (data) => {
          clearTimeout(timer);
          resolve(data);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        cleanupAbort: () => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
        },
      });

      try {
        this.sendFrame(
          this.buildEnvelope(type, requestId, correlationId, payload),
        );
      } catch (err: any) {
        this.pendingRpc.delete(requestId);
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      }
    });
  }

  public async getHealth(): Promise<AIRuntimeHealthStatus> {
    await this.ensureStarted();
    const id = `hc_${crypto.randomUUID()}`;
    const health = await this.rpcCall<AIRuntimeHealthStatus>(
      "health_check",
      "health_status",
      id,
      id,
      {},
      10000,
    );
    return {
      ...health,
      ...(this.resolvedSpec
        ? {
            interpreterSource: this.resolvedSpec.source,
            pythonVersion: health.pythonVersion || this.resolvedSpec.version,
          }
        : {}),
      ...(this.negotiatedCapabilities.size > 0 && !health.capabilities
        ? { capabilities: Array.from(this.negotiatedCapabilities) }
        : {}),
    };
  }

  public async testProviderConnection(params: {
    requestId: string;
    correlationId: string;
    provider: AIProviderId;
    apiKey: string;
    signal?: AbortSignal;
  }): Promise<ProviderTestResult & { latencyMs?: number }> {
    await this.ensureStarted();
    return this.rpcCall<ProviderTestResult & { latencyMs?: number }>(
      "provider_test_request",
      "provider_test_result",
      params.requestId,
      params.correlationId,
      {
        provider: params.provider,
        apiKey: params.apiKey,
        ...(this.providerBaseUrls?.[params.provider]
          ? { baseUrl: this.providerBaseUrls[params.provider] }
          : {}),
        timeoutMs: 15000,
      },
      16000,
      params.signal,
    );
  }

  public async executeChatTurn(
    input: ChatGatewayInput,
    callbacks: ChatGatewayCallbacks,
    signal?: AbortSignal,
  ): Promise<ChatGatewayResult> {
    await this.ensureStarted();

    return new Promise<ChatGatewayResult>((resolve, reject) => {
      if (signal?.aborted) {
        const abortErr = new Error("USER_CANCELLED");
        abortErr.name = "AbortError";
        reject(abortErr);
        return;
      }

      const onAbort = () => {
        try {
          this.sendFrame(
            this.buildEnvelope(
              "cancel_request",
              `cancel_${input.requestId}`,
              input.correlationId,
              {
                targetRequestId: input.requestId,
                reason: "USER_CANCELLED",
              },
            ),
          );
        } catch {
          // Ignore write errors during shutdown/disconnect
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      this.pendingChats.set(input.requestId, {
        correlationId: input.correlationId,
        callbacks,
        confirmedIds: new Set(input.confirmedToolCallIds || []),
        startedAt: performance.now(),
        firstDeltaLogged: false,
        resolve,
        reject,
        cleanupAbort: () => {
          signal?.removeEventListener("abort", onAbort);
        },
      });

      try {
        this.sendFrame(
          this.buildEnvelope(
            "chat_request",
            input.requestId,
            input.correlationId,
            {
              provider: input.provider,
              model: input.model,
              apiKey: input.apiKey,
              ...(this.providerBaseUrls?.[input.provider]
                ? { baseUrl: this.providerBaseUrls[input.provider] }
                : {}),
              userMessage: input.userMessage,
              systemPrompt: input.systemPrompt,
              history: input.history,
              attachments: input.attachments || [],
              agent: {
                id: input.agent.id,
                name: input.agent.name,
                personality: input.agent.personality,
                conversationalStyle: input.agent.conversationalStyle,
                systemInstructions: input.agent.systemInstructions,
                memoryRetention:
                  input.agent.behaviorPreferences?.memoryRetention !== false,
              },
              rules: input.rules.map((r) => ({
                id: r.id,
                name: r.name,
                content: r.content,
                scope: r.scope,
                priority: r.priority,
              })),
              skills: input.skills.map((s) => ({
                id: s.id,
                name: s.name,
                category: s.category,
                content: s.content,
              })),
              memories: input.memories.map((m) => ({
                id: m.id,
                category: m.category,
                content: m.content,
                confidence: m.confidence,
                createdAt: m.createdAt,
              })),
              candidateMemories: (input.candidateMemories || []).map((m) => ({
                id: m.id,
                category: m.category,
                content: m.content,
                confidence: m.confidence,
                lastRecalledAt: m.lastRecalledAt,
                createdAt: m.createdAt,
              })),
              tools: input.tools,
              temperature: input.temperature,
              maxTokens: input.maxTokens,
              topP: input.topP,
              topK: input.topK,
              presencePenalty: input.presencePenalty,
              frequencyPenalty: input.frequencyPenalty,
              repeatPenalty: input.repeatPenalty,
              contextLength: input.contextLength,
              ...(typeof input.maxLocalThreads === "number"
                ? { maxLocalThreads: input.maxLocalThreads }
                : {}),
              ...(typeof input.localIdleUnloadSeconds === "number"
                ? { localIdleUnloadSeconds: input.localIdleUnloadSeconds }
                : {}),
              ...(input.modelPath ? { modelPath: input.modelPath } : {}),
              maxToolTurns: input.maxToolTurns ?? 4,
              timeoutMs: input.timeoutMs ?? 180000,
              stream: input.stream,
              confirmedToolCallIds: input.confirmedToolCallIds || [],
              ...(input.contextPlan ? { contextPlan: input.contextPlan } : {}),
              ...(input.costBreakdown
                ? { costBreakdown: input.costBreakdown }
                : {}),
              ...(input.taskPlan ? { taskPlan: input.taskPlan } : {}),
              ...(input.stablePromptPrefix
                ? { stablePromptPrefix: input.stablePromptPrefix }
                : {}),
            },
          ),
        );
      } catch (err: any) {
        this.pendingChats.delete(input.requestId);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      }
    });
  }

  public async rankMemories(
    input: MemoryRankInput,
    signal?: AbortSignal,
  ): Promise<MemoryRankResult> {
    await this.ensureStarted();
    const id = `mem_${crypto.randomUUID()}`;
    return this.rpcCall<MemoryRankResult>(
      "memory_rank_request",
      "memory_rank_result",
      id,
      id,
      {
        query: input.query,
        candidates: input.candidates,
        topK: input.topK ?? 4,
        maxChars: input.maxChars ?? 2000,
      },
      15000,
      signal,
    );
  }

  public async extractMemories(
    input: MemoryExtractInput,
    signal?: AbortSignal,
  ): Promise<MemoryExtractResult> {
    await this.ensureStarted();
    const id = `mext_${crypto.randomUUID()}`;
    return this.rpcCall<MemoryExtractResult>(
      "memory_extract_request",
      "memory_extract_result",
      id,
      id,
      {
        text: input.text,
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        agentId: input.agentId ?? null,
      },
      15000,
      signal,
    );
  }

  public async routeMemoryTurn(
    input: Omit<MemoryRouteRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
    signal?: AbortSignal,
  ): Promise<MemoryRouteResultPayload> {
    await this.ensureStarted();
    const id = input.requestId || `mroute_${crypto.randomUUID()}`;
    return this.rpcCall<MemoryRouteResultPayload>(
      "memory_route_request",
      "memory_route_result",
      id,
      id,
      {
        type: "memory_route_request",
        requestId: id,
        userId: input.userId,
        agentId: input.agentId ?? null,
        conversationId: input.conversationId,
        messageId: input.messageId,
        provenanceSource: input.provenanceSource,
        sensitiveMemoryPolicy: input.sensitiveMemoryPolicy,
        userUtterance: input.userUtterance,
        assistantReply: input.assistantReply ?? null,
        activeTopicsSummary: input.activeTopicsSummary || [],
        ...(input.llmConfig ? { llmConfig: input.llmConfig } : {}),
      },
      60000,
      signal,
    );
  }

  public async ingestMemoryAsset(
    input: Omit<MemoryIngestRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
    signal?: AbortSignal,
  ): Promise<MemoryIngestResultPayload> {
    await this.ensureStarted();
    const id = input.requestId || `mingest_${crypto.randomUUID()}`;
    if (!this.negotiatedCapabilities.has("document_ingestion_v1")) {
      return {
        type: "memory_ingest_result",
        requestId: id,
        status: "unsupported_capability",
        errorCode: "sidecar_missing_capability",
        errorMessage:
          "Python AI sidecar does not advertise 'document_ingestion_v1' capability.",
      };
    }
    return this.rpcCall<MemoryIngestResultPayload>(
      "memory_ingest_request",
      "memory_ingest_result",
      id,
      id,
      {
        type: "memory_ingest_request",
        requestId: id,
        userId: input.userId,
        agentId: input.agentId ?? null,
        batchId: input.batchId,
        documentId: input.documentId,
        chunkId: input.chunkId ?? null,
        provenanceSource: "tool_or_document",
        sourceKind: input.sourceKind,
        content: input.content ?? null,
        mediaBase64: input.mediaBase64 ?? null,
        mimeType: input.mimeType ?? null,
        metadata: input.metadata,
        capabilities: input.capabilities,
        activeTopicsSummary: input.activeTopicsSummary || [],
        ...(input.llmConfig ? { llmConfig: input.llmConfig } : {}),
      },
      60000,
      signal,
    );
  }

  public async visionLoadModel(
    input: {
      requestId?: string;
      modelId: string;
      task: VisionTaskType;
      modelPath: string;
      executionProvider?: VisionExecutionProvider;
      intraOpThreads?: number;
    },
    signal?: AbortSignal,
  ): Promise<VisionRuntimeLoadResult> {
    await this.ensureStarted();
    const id = input.requestId || `vload_${crypto.randomUUID()}`;
    return this.rpcCall<VisionRuntimeLoadResult>(
      "vision_load_model",
      "vision_load_result",
      id,
      id,
      {
        modelId: input.modelId,
        task: input.task,
        modelPath: input.modelPath,
        executionProvider: input.executionProvider || "auto",
        ...(input.intraOpThreads !== undefined
          ? { intraOpThreads: input.intraOpThreads }
          : {}),
      },
      30000,
      signal,
    );
  }

  public async visionUnloadModel(
    input?: { requestId?: string; reason?: string },
    signal?: AbortSignal,
  ): Promise<VisionRuntimeUnloadResult> {
    if (!this.child || this.child.exitCode !== null) {
      return {
        unloaded: false,
        previousModelId: null,
        rssMb: 0,
        reclaimedMb: 0,
      };
    }
    const id = input?.requestId || `vunload_${crypto.randomUUID()}`;
    return this.rpcCall<VisionRuntimeUnloadResult>(
      "vision_unload_model",
      "vision_unload_result",
      id,
      id,
      { reason: input?.reason || "USER_UNLOAD" },
      10000,
      signal,
    );
  }

  public async visionInferFrame(
    input: {
      requestId?: string;
      modelId: string;
      task: VisionTaskType;
      modelPath?: string;
      imageBase64: string;
      parameters: VisionModelParameters;
    },
    signal?: AbortSignal,
  ): Promise<VisionInferenceResult> {
    await this.ensureStarted();
    const id = input.requestId || `vinfer_${crypto.randomUUID()}`;
    const raw = await this.rpcCall<
      Omit<VisionInferenceResult, "requestId" | "timestamp">
    >(
      "vision_infer_frame",
      "vision_infer_result",
      id,
      id,
      {
        modelId: input.modelId,
        task: input.task,
        ...(input.modelPath ? { modelPath: input.modelPath } : {}),
        imageBase64: input.imageBase64,
        inputSize: input.parameters.inputSize,
        confidenceThreshold: input.parameters.confidenceThreshold,
        iouThreshold: input.parameters.iouThreshold,
        maxDetections: input.parameters.maxDetections,
        keypointThreshold: input.parameters.keypointThreshold,
        classFilter: input.parameters.classFilter,
        executionProvider: input.parameters.executionProvider,
      },
      15000,
      signal,
    );
    return {
      ...raw,
      requestId: id,
      timestamp: new Date().toISOString(),
    };
  }

  public async unloadLocalModels(
    reason = "manual_resource_saver",
    signal?: AbortSignal,
  ): Promise<{ unloadedCount: number; rssMb: number }> {
    await this.ensureStarted();
    const id = `lunload_${crypto.randomUUID()}`;
    return this.rpcCall<{ unloadedCount: number; rssMb: number }>(
      "local_unload_model",
      "local_unload_result",
      id,
      id,
      { reason },
      10000,
      signal,
    );
  }

  public async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const proc = this.child;
    if (!proc || proc.exitCode !== null) {
      this.failAllPending(new Error("RUNTIME_SHUTDOWN"));
      return;
    }

    try {
      const sdId = `sd_${crypto.randomUUID()}`;
      await this.rpcCall("shutdown", "shutdown_ack", sdId, sdId, {}, 2500);
    } catch {
      // Force kill below if graceful ACK didn't arrive
    }

    if (proc.exitCode === null) {
      try {
        proc.stdin.end();
      } catch {}
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill();
          } catch {}
          resolve();
        }, 1200);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    this.child = null;
  }
}
