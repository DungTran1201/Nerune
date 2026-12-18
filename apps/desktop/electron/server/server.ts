import http from "node:http";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { AuthService } from "./auth-service.js";
import { ToolExecutor } from "./tool-executor.js";
import { CompanionRepository } from "./companion-repository.js";
import {
  type ModelProviderRouter,
  defaultProviderRouter,
} from "./provider-adapters.js";
import {
  applySecurityAndCorsHeaders,
  enforceRateLimit,
  extractIpSubnet,
  mapDomainError,
  parseBearerToken,
  parseCookies,
  readJsonBody,
  type HttpRequestContext,
} from "./http/http-helpers.js";
import type { AIProviderId, IngestionBatchDTO } from "@vrm/platform-contracts";
import type { IngestGrantReader } from "../main/ingest-grant-registry.js";
import type { AIRuntimeGateway } from "./runtime/ai-runtime-gateway.js";
import { LocalTSRuntimeGateway } from "./runtime/local-ts-runtime-gateway.js";
import { resolvePythonRuntimeSpec } from "./runtime/python-interpreter.js";
import { PythonSidecarGateway } from "./runtime/python-sidecar-gateway.js";
import { RequestRegistry } from "./runtime/request-registry.js";
import { RuntimeLifecycleManager } from "./runtime/runtime-lifecycle.js";
import { ContextComposerService } from "./services/context-composer.service.js";
import { AgentRuntimeResolverService } from "./services/agent-runtime-resolver.service.js";
import { CodeSandboxService } from "./services/code-sandbox.service.js";
import { ConversationService } from "./services/conversation.service.js";
import { HardwareEvaluatorService } from "./services/hardware-evaluator.service.js";
import { LocalModelManagerService } from "./services/local-model-manager.service.js";
import { LocalResourceMonitorService } from "./services/local-resource-monitor.service.js";
import { ModelUsageService } from "./services/model-usage.service.js";
import { ResourceSaverService } from "./services/resource-saver.service.js";
import { ContextManagementEngine } from "./services/context-management/index.js";
import { VisionEvaluationService } from "./services/vision-evaluation.service.js";
import { VisionModelManagerService } from "./services/vision-model-manager.service.js";
import { createLogger } from "./services/logger.js";
import { handleHealthAndAssetsRoute } from "./routes/health-assets.routes.js";
import { handleAuthRoutes } from "./routes/auth.routes.js";
import { handleUserAndSecretsRoutes } from "./routes/users-secrets.routes.js";
import { handleProvidersRoutes } from "./routes/providers.routes.js";
import { handleChatRoutes } from "./routes/chat.routes.js";
import { handleConversationsRoutes } from "./routes/conversations.routes.js";
import {
  handleCodeSandboxRoutes,
  handlePublicCodePreviewRoute,
} from "./routes/code-sandbox.routes.js";
import { handleCompanionCrudRoutes } from "./routes/companion.routes.js";
import { handleMemoryGraphRoutes } from "./routes/memory-graph.routes.js";
import { handleMemoryObservatoryRoutes } from "./routes/memory-observatory.routes.js";
import { handleToolsRoutes } from "./routes/tools.routes.js";
import { handleToolLibraryRoutes } from "./tool-library/routes/tool-library.routes.js";
import { AgentSolarisBridgeService } from "./tool-library/application/agent-solaris-bridge.service.js";
import { ToolCatalogService } from "./tool-library/application/tool-catalog.service.js";
import { ToolConfigurationService } from "./tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "./tool-library/application/tool-test.service.js";
import { ToolDefinitionRegistry } from "./tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "./tool-library/infrastructure/tool-library-repository.js";
import {
  SolarisDirectoryGrantRegistry,
  type DirectoryGrantReader,
} from "./tool-library/security/directory-grant-service.js";
import { handleRuntimeRoutes } from "./routes/runtime.routes.js";
import { handleVisionRoutes } from "./routes/vision.routes.js";

const logger = createLogger("HttpServer");

export interface ServerOptions {
  db: DatabaseSync;
  corsOrigins?: string[];
  providerRouter?: ModelProviderRouter;
  toolExecutor?: ToolExecutor;
  runtimeGateway?: AIRuntimeGateway;
  maxConcurrentRequests?: number;
  usePythonSidecar?: boolean;
  providerBaseUrls?: Partial<Record<AIProviderId, string>>;
  adminToken?: string;
  enableMemoryScheduler?: boolean;
  ingestGrantReader?: IngestGrantReader;
  toolLibraryGrantReader?: DirectoryGrantReader;
  onIngestionProgress?: (batch: IngestionBatchDTO) => void;
  modelsDir?: string;
  hardwareEvaluator?: HardwareEvaluatorService;
  localModelManager?: LocalModelManagerService;
  localResourceMonitor?: LocalResourceMonitorService;
  visionModelManager?: VisionModelManagerService;
}

class AutoSelectAIRuntimeGateway implements AIRuntimeGateway {
  private resolved: AIRuntimeGateway | null = null;
  private resolving: Promise<AIRuntimeGateway> | null = null;

  constructor(
    private readonly sidecar: PythonSidecarGateway,
    private readonly fallbackLocal: LocalTSRuntimeGateway,
  ) {}

  public get name(): string {
    return this.resolved ? this.resolved.name : this.sidecar.name;
  }

  private async pick(): Promise<AIRuntimeGateway> {
    if (this.resolved) return this.resolved;
    if (this.resolving) return this.resolving;
    this.resolving = (async () => {
      const spec = await resolvePythonRuntimeSpec();
      this.resolved = spec ? this.sidecar : this.fallbackLocal;
      return this.resolved;
    })().finally(() => {
      this.resolving = null;
    });
    return this.resolving;
  }

  public async getHealth() {
    return (await this.pick()).getHealth();
  }

  public async testProviderConnection(
    params: Parameters<AIRuntimeGateway["testProviderConnection"]>[0],
  ) {
    return (await this.pick()).testProviderConnection(params);
  }

  public async executeChatTurn(
    input: Parameters<AIRuntimeGateway["executeChatTurn"]>[0],
    callbacks: Parameters<AIRuntimeGateway["executeChatTurn"]>[1],
    signal?: AbortSignal,
  ) {
    return (await this.pick()).executeChatTurn(input, callbacks, signal);
  }

  public async rankMemories(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["rankMemories"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    return gw.rankMemories
      ? gw.rankMemories(input, signal)
      : this.fallbackLocal.rankMemories(input);
  }

  public async extractMemories(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["extractMemories"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    return gw.extractMemories
      ? gw.extractMemories(input, signal)
      : this.fallbackLocal.extractMemories(input);
  }

  public async routeMemoryTurn(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["routeMemoryTurn"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    return gw.routeMemoryTurn
      ? gw.routeMemoryTurn(input, signal)
      : this.fallbackLocal.routeMemoryTurn(input);
  }

  public async ingestMemoryAsset(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["ingestMemoryAsset"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    return gw.ingestMemoryAsset
      ? gw.ingestMemoryAsset(input, signal)
      : this.fallbackLocal.ingestMemoryAsset(input);
  }

  public async visionLoadModel(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["visionLoadModel"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    if (!gw.visionLoadModel) {
      throw new Error("Python ONNX vision runtime is not available");
    }
    return gw.visionLoadModel(input, signal);
  }

  public async visionUnloadModel(
    input?: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["visionUnloadModel"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    if (!gw.visionUnloadModel) {
      return {
        unloaded: false,
        previousModelId: null,
        rssMb: 0,
        reclaimedMb: 0,
      };
    }
    return gw.visionUnloadModel(input, signal);
  }

  public async visionInferFrame(
    input: NonNullable<
      Parameters<NonNullable<AIRuntimeGateway["visionInferFrame"]>>[0]
    >,
    signal?: AbortSignal,
  ) {
    const gw = await this.pick();
    if (!gw.visionInferFrame) {
      throw new Error("Python ONNX vision runtime is not available");
    }
    return gw.visionInferFrame(input, signal);
  }

  public async unloadLocalModels(reason?: string, signal?: AbortSignal) {
    const gw = await this.pick();
    if (!gw.unloadLocalModels) {
      return { unloadedCount: 0, rssMb: 0 };
    }
    return gw.unloadLocalModels(reason, signal);
  }

  public async dispose() {
    await this.sidecar.dispose();
    await this.fallbackLocal.dispose();
  }
}

export interface ServerRuntimeHandle {
  server: http.Server;
  runtimeLifecycle: RuntimeLifecycleManager;
  companionRepo: CompanionRepository;
  adminToken: string;
  dispose: () => Promise<void>;
}

/**
 * Creates the modular TypeScript Control Plane HTTP server while preserving
 * `createServer(options): http.Server` compatibility for existing callers and tests.
 */
export function createServer(options: ServerOptions): http.Server {
  return createManagedServer(options).server;
}

/**
 * Creates the Control Plane HTTP server together with an explicit lifecycle handle
 * for Electron Main and CLI runners.
 */
export function createManagedServer(
  options: ServerOptions,
): ServerRuntimeHandle {
  const authService = new AuthService(options.db);
  const companionRepo = new CompanionRepository(options.db);
  const toolExecutor = options.toolExecutor || new ToolExecutor(companionRepo);
  const providerRouter = options.providerRouter || defaultProviderRouter;
  const maxConcurrent = options.maxConcurrentRequests ?? 16;
  const requestRegistry = new RequestRegistry(maxConcurrent);
  const localGateway = new LocalTSRuntimeGateway(
    providerRouter,
    requestRegistry,
  );
  const isVitest = Boolean(
    process.env.VITEST || process.env.NODE_ENV === "test",
  );
  const shouldUsePython =
    options.usePythonSidecar === true ||
    (options.usePythonSidecar !== false &&
      !options.providerRouter &&
      !isVitest &&
      process.env.YCW_AI_RUNTIME_MODE !== "local");

  const gateway: AIRuntimeGateway =
    options.runtimeGateway ||
    (options.usePythonSidecar === true
      ? new PythonSidecarGateway(maxConcurrent, options.providerBaseUrls)
      : shouldUsePython
        ? new AutoSelectAIRuntimeGateway(
            new PythonSidecarGateway(maxConcurrent, options.providerBaseUrls),
            localGateway,
          )
        : localGateway);
  const runtimeLifecycle = new RuntimeLifecycleManager(
    gateway,
    requestRegistry,
  );
  const autonomousMemory = companionRepo.autonomousMemory;
  const toolLibraryGrantReader: DirectoryGrantReader =
    options.toolLibraryGrantReader || new SolarisDirectoryGrantRegistry();
  const toolLibraryRegistry = new ToolDefinitionRegistry();
  const toolLibraryRepository = new ToolLibraryRepository(options.db);
  const toolLibraryConfigService = new ToolConfigurationService(
    toolLibraryRegistry,
    toolLibraryRepository,
  );
  const toolLibraryCatalogService = new ToolCatalogService(
    toolLibraryRegistry,
    toolLibraryConfigService,
    toolLibraryRepository,
    toolLibraryGrantReader,
  );
  const toolLibraryTestService = new ToolTestService(
    toolLibraryRegistry,
    toolLibraryConfigService,
    toolLibraryRepository,
    toolLibraryGrantReader,
    autonomousMemory,
  );
  const agentSolarisBridge = new AgentSolarisBridgeService(
    companionRepo,
    toolLibraryRepository,
    toolLibraryRegistry,
    toolLibraryTestService,
    toolLibraryGrantReader,
    autonomousMemory,
  );
  const contextComposer = new ContextComposerService(
    companionRepo,
    toolExecutor,
    undefined,
    agentSolarisBridge,
  );
  const conversationService = new ConversationService(companionRepo);
  const codeSandbox = new CodeSandboxService();
  const resolvedModelsDir =
    options.modelsDir ||
    process.env.YCW_MODELS_DIR ||
    path.join(os.homedir(), ".yourcustomwaifu", "models");
  const hardwareEvaluator =
    options.hardwareEvaluator ||
    new HardwareEvaluatorService(resolvedModelsDir);
  const localModelManager =
    options.localModelManager ||
    new LocalModelManagerService(
      options.db,
      resolvedModelsDir,
      hardwareEvaluator,
    );
  const localResourceMonitor =
    options.localResourceMonitor ||
    new LocalResourceMonitorService(
      hardwareEvaluator,
      localModelManager,
      resolvedModelsDir,
    );
  const resourceSaverService = new ResourceSaverService();
  const contextManagementEngine = new ContextManagementEngine(options.db);
  const modelUsageService = new ModelUsageService(
    options.db,
    resourceSaverService,
  );
  const visionModelManager =
    options.visionModelManager ||
    new VisionModelManagerService(
      options.db,
      resolvedModelsDir,
      hardwareEvaluator,
    );
  const visionEvaluationService = new VisionEvaluationService(options.db);
  const agentRuntimeResolver = new AgentRuntimeResolverService(
    companionRepo,
    toolExecutor,
    contextComposer,
    authService,
    localModelManager,
    agentSolarisBridge,
  );
  const adminToken =
    options.adminToken ||
    process.env.YCW_ADMIN_TOKEN ||
    crypto.randomBytes(24).toString("hex");

  autonomousMemory.setRuntimeGateway(gateway);
  if (options.ingestGrantReader) {
    autonomousMemory.setIngestGrantReader(options.ingestGrantReader);
  }
  if (options.onIngestionProgress) {
    autonomousMemory.setIngestionProgressListener(options.onIngestionProgress);
  }
  autonomousMemory.setLlmConfigResolver((userId, agentId) => {
    const agent = agentId
      ? companionRepo.getAgentById(userId, agentId)
      : companionRepo.getActiveAgent(userId);
    const providerOrder: Array<"gemini" | "openai" | "anthropic"> = [];
    if (
      agent?.preferredProvider === "gemini" ||
      agent?.preferredProvider === "openai" ||
      agent?.preferredProvider === "anthropic"
    ) {
      providerOrder.push(agent.preferredProvider);
    }
    for (const p of ["gemini", "openai", "anthropic"] as const) {
      if (!providerOrder.includes(p)) providerOrder.push(p);
    }

    for (const provider of providerOrder) {
      const apiKey = authService.getDecryptedSecret(userId, provider);
      if (!apiKey) continue;
      let model =
        provider === agent?.preferredProvider && agent.preferredModel
          ? agent.preferredModel
          : provider === "gemini"
            ? "gemini-2.5-flash"
            : provider === "openai"
              ? "gpt-4o-mini"
              : "claude-3-5-haiku-20241022";
      // Prefer fast tier for background memory extraction if agent uses heavy reasoning tier
      if (provider === "gemini" && /pro/i.test(model)) {
        model = "gemini-2.5-flash";
      } else if (
        provider === "openai" &&
        /^(?:o1|o3|gpt-4\.1$|gpt-4o$)/i.test(model)
      ) {
        model = "gpt-4o-mini";
      } else if (provider === "anthropic" && /sonnet|opus/i.test(model)) {
        model = "claude-3-5-haiku-20241022";
      }
      const baseUrl = options.providerBaseUrls?.[provider];
      return {
        provider,
        model,
        apiKey,
        ...(baseUrl ? { baseUrl } : {}),
      };
    }
    return null;
  });

  // Startup crash recovery & local index self-healing reconciliation
  try {
    autonomousMemory.jobRepo.reclaimExpiredLeases();
    autonomousMemory.indexWorker.processPendingOutbox();
    autonomousMemory.governance.purgeExpiredSoftForgotten();
    companionRepo.neuralMemory.consistency.reconcile();
  } catch (err: any) {
    logger.warn("startup_memory_reconcile_failed", {
      meta: { error: err?.message || "Startup reconcile warning" },
    });
  }

  const startScheduler =
    options.enableMemoryScheduler === true ||
    (options.enableMemoryScheduler !== false && !isVitest);
  if (startScheduler) {
    autonomousMemory.scheduler.start(2500);
  }

  const allowedOrigins = options.corsOrigins || [
    "http://localhost:5173",
    "http://localhost:4173",
    "http://127.0.0.1:5173",
    "https://vrm.app",
    "https://app.vrm.app",
  ];

  const server = http.createServer(async (req, res) => {
    const correlationId =
      (req.headers["x-correlation-id"] as string) || crypto.randomUUID();
    const timestamp = new Date().toISOString();

    const { isPreflight, originAllowed } = applySecurityAndCorsHeaders(
      req,
      res,
      correlationId,
      allowedOrigins,
    );
    const origin = req.headers["origin"];

    if (isPreflight) {
      if (origin && !originAllowed) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    const sendJson = (
      statusCode: number,
      data: unknown,
      headers: Record<string, string> = {},
    ) => {
      if (res.writableEnded) return;
      res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        ...headers,
      });
      res.end(JSON.stringify(data));
    };

    const sendError = (
      statusCode: number,
      code: string,
      message: string,
      headers: Record<string, string> = {},
    ) => {
      sendJson(
        statusCode,
        { error: code, message, correlationId, timestamp },
        headers,
      );
    };

    const url = new URL(
      req.url || "/",
      `http://${req.headers.host || "localhost"}`,
    );
    const pathname = url.pathname;
    const method = req.method || "GET";
    const reqStartMs = performance.now();

    const isQuietPollingRoute =
      method === "GET" &&
      (pathname === "/health" ||
        pathname.startsWith("/assets/") ||
        pathname === "/api/v1/runtime/telemetry" ||
        pathname === "/api/v1/models/local/telemetry" ||
        pathname === "/api/v1/vision/dashboard" ||
        pathname === "/api/v1/models/usage");

    res.on("finish", () => {
      const durationMs = performance.now() - reqStartMs;
      const shouldLog =
        process.env.YCW_LOG_POLLING === "1" ||
        !isQuietPollingRoute ||
        res.statusCode >= 400 ||
        durationMs >= 250;
      if (!shouldLog) return;
      const level =
        res.statusCode >= 500
          ? "error"
          : res.statusCode >= 400
            ? "warn"
            : "info";
      logger.log(level, "http_request_completed", {
        service: "HTTPServer",
        correlationId,
        durationMs,
        input: { method, pathname },
        output: { status: res.statusCode },
      });
    });

    const baseCtx: HttpRequestContext = {
      req,
      res,
      method,
      url,
      pathname,
      correlationId,
      timestamp,
      ipSubnet: extractIpSubnet(req),
      rateHeaders: {},
      body: {},
      sessionToken: null,
      sessionUser: null,
      sendJson,
      sendError,
    };

    if (handleHealthAndAssetsRoute(baseCtx)) {
      return;
    }

    if (await handlePublicCodePreviewRoute(baseCtx, codeSandbox)) {
      return;
    }

    if (["POST", "PATCH", "PUT"].includes(method)) {
      try {
        const isLargePayloadRoute =
          pathname === "/api/v1/chat/completions" ||
          pathname === "/api/v1/chat/stream" ||
          pathname === "/api/v1/memory/restore" ||
          pathname === "/api/v1/vision/infer";
        const isAvatarProfileRoute =
          method === "PATCH" && pathname === "/api/v1/users/me";
        const isCodeSandboxRoute =
          pathname === "/api/v1/code/preview" ||
          pathname === "/api/v1/code/execute" ||
          pathname === "/api/v1/code/sessions";
        baseCtx.body = await readJsonBody(
          req,
          isLargePayloadRoute
            ? 8 * 1024 * 1024
            : isAvatarProfileRoute
              ? 1024 * 1024
              : isCodeSandboxRoute
                ? 256 * 1024
                : undefined,
        );
      } catch (bodyErr: any) {
        if (bodyErr?.message === "payload_too_large") {
          sendError(
            413,
            "payload_too_large",
            "Request body exceeds maximum allowed size",
          );
          return;
        }
        sendError(
          400,
          "invalid_json_body",
          "Request payload could not be parsed as JSON",
        );
        return;
      }
    }

    const cookies = parseCookies(req.headers["cookie"]);
    baseCtx.sessionToken =
      cookies["sid"] || parseBearerToken(req.headers["authorization"]);
    if (baseCtx.sessionToken) {
      baseCtx.sessionUser = authService.resolveSession(baseCtx.sessionToken);
    }

    const rate = enforceRateLimit(baseCtx.ipSubnet, pathname);
    baseCtx.rateHeaders = rate.headers;
    if (!rate.allowed) {
      sendError(
        429,
        "rate_limit_exceeded",
        "Too many requests. Please try again later.",
        {
          ...rate.headers,
          "Retry-After": String(rate.resetSeconds),
        },
      );
      return;
    }

    try {
      if (await handleAuthRoutes(baseCtx, authService)) {
        return;
      }

      if (!baseCtx.sessionUser) {
        sendError(
          401,
          "unauthorized",
          "Authentication required for this resource",
          baseCtx.rateHeaders,
        );
        return;
      }

      if (handleUserAndSecretsRoutes(baseCtx, authService)) {
        return;
      }
      if (
        await handleProvidersRoutes(
          baseCtx,
          authService,
          companionRepo,
          runtimeLifecycle,
          {
            hardwareEvaluator,
            localModelManager,
            localResourceMonitor,
            modelUsageService,
            resourceSaverService,
            contextManagementEngine,
          },
        )
      ) {
        return;
      }
      if (
        await handleChatRoutes(baseCtx, {
          authService,
          companionRepo,
          toolExecutor,
          contextComposer,
          conversationService,
          runtime: runtimeLifecycle,
          autonomousMemory,
          localModelManager,
          modelUsageService,
          resourceSaverService,
          contextManagementEngine,
          solarisBridge: agentSolarisBridge,
        })
      ) {
        return;
      }
      if (
        await handleMemoryObservatoryRoutes(baseCtx, {
          companionRepo,
          adminToken,
        })
      ) {
        return;
      }
      if (await handleMemoryGraphRoutes(baseCtx)) {
        return;
      }
      if (
        handleCompanionCrudRoutes(baseCtx, companionRepo, agentRuntimeResolver)
      ) {
        return;
      }
      if (await handleConversationsRoutes(baseCtx, companionRepo)) {
        return;
      }
      if (await handleCodeSandboxRoutes(baseCtx, codeSandbox)) {
        return;
      }
      if (await handleToolsRoutes(baseCtx, companionRepo, toolExecutor)) {
        return;
      }
      if (
        await handleToolLibraryRoutes(baseCtx, {
          catalogService: toolLibraryCatalogService,
          configService: toolLibraryConfigService,
          testService: toolLibraryTestService,
          repository: toolLibraryRepository,
          grantReader: toolLibraryGrantReader,
          agentBridge: agentSolarisBridge,
        })
      ) {
        return;
      }
      if (await handleRuntimeRoutes(baseCtx, runtimeLifecycle, companionRepo)) {
        return;
      }
      if (
        await handleVisionRoutes(
          baseCtx,
          runtimeLifecycle,
          visionModelManager,
          visionEvaluationService,
        )
      ) {
        return;
      }

      sendError(404, "not_found", `Route ${method} ${pathname} not found`);
    } catch (err) {
      const mapped = mapDomainError(err);
      logger.error("unhandled_route_error", {
        correlationId,
        meta: { method, pathname, code: mapped.code },
      });
      sendError(mapped.status, mapped.code, mapped.message);
    }
  });

  server.requestTimeout = 610_000;

  server.on("close", () => {
    void codeSandbox.dispose();
    void autonomousMemory.stop();
    void runtimeLifecycle.shutdown();
  });

  return {
    server,
    runtimeLifecycle,
    companionRepo,
    adminToken,
    dispose: async () => {
      await codeSandbox.dispose();
      await autonomousMemory.stop();
      await runtimeLifecycle.shutdown();
      await new Promise<void>((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
    },
  };
}
