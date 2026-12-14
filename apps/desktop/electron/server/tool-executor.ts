import type {
  ToolDefinition,
  ToolExecutionRequest,
  ToolExecutionResponse,
  ToolItem,
  ToolParameterSchema,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "./companion-repository.js";
import { sanitizeForMemoryCapsule } from "./memory/domain.js";
import { AgentToolAuthorizationService } from "./security/agent-tool-authorization.service.js";
import { ToolExecutionOptimizerService } from "./services/context/tool-execution-optimizer.service.js";

export interface ToolHandlerContext {
  userId: string;
  agentId?: string;
  conversationId?: string;
  tool: ToolItem;
  companionRepo: CompanionRepository;
}

export type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolHandlerContext,
) => Promise<unknown> | unknown;

export const BUILTIN_TOOL_DEFINITIONS = {
  avatar_expression: {
    id: "tool_stage_expression",
    name: "Avatar Expression Engine",
    description:
      "Triggers facial expressions and subtle animations on Avatar Stage",
    category: "Presentation",
    permissionLevel: "user-action",
    requiresConfirmation: false,
    parameters: {
      expression: {
        type: "string",
        description: "Target facial expression",
        required: true,
        enum: [
          "neutral",
          "happy",
          "blink",
          "thinking",
          "surprised",
          "wink",
          "relaxed",
        ],
      },
      intensity: {
        type: "number",
        description: "Weight intensity between 0.0 and 1.0",
        required: false,
        default: 1.0,
      },
    },
  },
  memory_recall: {
    id: "tool_memory_recall",
    name: "Associative Memory Recall",
    description: "Queries stored long-term preferences and facts",
    category: "Context",
    permissionLevel: "read-only",
    requiresConfirmation: false,
    parameters: {
      query: {
        type: "string",
        description: "Search keyword or query phrase",
        required: true,
      },
      limit: {
        type: "number",
        description: "Maximum number of memories to return (1-20)",
        required: false,
        default: 5,
      },
    },
  },
  system_diagnostics: {
    id: "tool_system_diagnostics",
    name: "Environment Diagnostics",
    description:
      "Inspects desktop OS platform, runtime version, and memory usage",
    category: "System",
    permissionLevel: "read-only",
    requiresConfirmation: false,
    parameters: {
      detail: {
        type: "string",
        description: "Detail level: summary or full",
        required: false,
        enum: ["summary", "full"],
        default: "summary",
      },
    },
  },
} satisfies Record<string, ToolDefinition>;

const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Normalizes any tool display name or ID into a valid provider function identifier (`^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`).
 */
export function sanitizeToolFunctionName(nameOrId: string): string {
  const cleaned = nameOrId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) return "tool_action";
  const prefixed = /^[a-z_]/.test(cleaned) ? cleaned : `tool_${cleaned}`;
  return prefixed.slice(0, 64);
}

function serializeToolParameterSchema(
  paramDef: ToolParameterSchema,
  includeDefault: boolean,
): Record<string, unknown> {
  const description =
    !includeDefault && paramDef.default !== undefined
      ? `${paramDef.description} (default: ${String(paramDef.default)})`.trim()
      : paramDef.description;
  const prop: Record<string, unknown> = {
    type: paramDef.type,
    description,
  };
  if (paramDef.enum) {
    prop.enum = paramDef.enum;
  }
  if (includeDefault && paramDef.default !== undefined) {
    prop.default = paramDef.default;
  }
  if (paramDef.type === "array") {
    prop.items = paramDef.items
      ? serializeToolParameterSchema(paramDef.items, includeDefault)
      : { type: "string" };
  }
  return prop;
}

/**
 * Converts ToolParameterSchema records into JSON Schema object format expected by LLM providers.
 */
export function toToolJsonSchema(
  parameters: Record<string, ToolParameterSchema>,
  options?: { includeDefault?: boolean },
): {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
} {
  const includeDefault = options?.includeDefault !== false;
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const [paramName, paramDef] of Object.entries(parameters)) {
    properties[paramName] = serializeToolParameterSchema(
      paramDef,
      includeDefault,
    );
    if (paramDef.required) {
      required.push(paramName);
    }
  }

  return { type: "object", properties, required };
}

export class ToolExecutor {
  private handlers = new Map<string, ToolHandler>();
  private definitions = new Map<string, ToolDefinition>();
  private canonicalNames = new Map<string, string>();
  private companionRepo: CompanionRepository;
  public readonly authorizationService: AgentToolAuthorizationService;
  public readonly optimizer = new ToolExecutionOptimizerService();

  public getOptimizationStats() {
    return this.optimizer.getStats();
  }

  constructor(companionRepo: CompanionRepository) {
    this.companionRepo = companionRepo;
    this.authorizationService = new AgentToolAuthorizationService(
      companionRepo,
      this,
    );
    this.registerBuiltinTools();
  }

  private registerBuiltinTools(): void {
    // 1. Avatar Expression
    this.registerHandler(
      "avatar_expression",
      BUILTIN_TOOL_DEFINITIONS.avatar_expression,
      async (args) => {
        const expression = String(args.expression);
        const intensity =
          typeof args.intensity === "number"
            ? Math.max(0, Math.min(1, args.intensity))
            : 1.0;
        return {
          applied: true,
          expression,
          intensity,
          timestamp: new Date().toISOString(),
        };
      },
    );

    // 2. Memory Recall (unified through AMEM-08 AutonomousRetrievalService)
    this.registerHandler(
      "memory_recall",
      BUILTIN_TOOL_DEFINITIONS.memory_recall,
      async (args, ctx) => {
        const query = String(args.query).trim();
        const limit =
          typeof args.limit === "number"
            ? Math.max(1, Math.min(20, Math.floor(args.limit)))
            : 5;
        const agentId =
          typeof args.agentId === "string" && args.agentId.trim()
            ? args.agentId.trim()
            : ctx.agentId ||
              (ctx.companionRepo.getActiveAgent(ctx.userId)?.id ?? null);
        const conversationId =
          typeof args.conversationId === "string" && args.conversationId.trim()
            ? args.conversationId.trim()
            : ctx.conversationId || null;
        const capsule = ctx.companionRepo.autonomousMemory.retrieval.retrieve(
          ctx.userId,
          query,
          {
            agentId,
            conversationId,
            topK: limit,
            maxChars: 1900,
            includeCoreFallback: true,
          },
        );
        return {
          query,
          count: capsule.scoredClaims.length,
          exhausted: true,
          blockedByPolicy: capsule.blockedByPolicy,
          capsule: capsule.compiledText,
          conflictWarnings: capsule.conflictWarnings,
          degradedModes: capsule.degradedModes,
          memories: capsule.scoredClaims.map((sc) => ({
            id: sc.claim.id,
            topicKey: sc.topic?.canonicalKey ?? null,
            topicLabel: sc.topic?.label ?? null,
            category: sc.topic?.domainKind ?? "fact",
            content: sanitizeForMemoryCapsule(sc.claim.statement).sanitized,
            trustState: sc.claim.trustState,
            confidence: sc.claim.confidence,
            score: sc.scoreBreakdown.finalScore,
          })),
        };
      },
    );

    // 3. System Diagnostics
    this.registerHandler(
      "system_diagnostics",
      BUILTIN_TOOL_DEFINITIONS.system_diagnostics,
      async (args) => {
        const detail = args.detail === "full" ? "full" : "summary";
        const mem = process.memoryUsage();
        const baseInfo = {
          platform: process.platform,
          arch: process.arch,
          nodeVersion: process.version,
          uptimeSeconds: Math.floor(process.uptime()),
          memoryUsageMb: Math.round(mem.heapUsed / 1024 / 1024),
        };

        if (detail === "full") {
          return {
            ...baseInfo,
            heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024),
            rssMb: Math.round(mem.rss / 1024 / 1024),
            cpuCount: require("os").cpus()?.length || 1,
          };
        }
        return baseInfo;
      },
    );
  }

  public registerHandler(
    key: string,
    definition: ToolDefinition,
    handler: ToolHandler,
  ): void {
    const normalizedKey = sanitizeToolFunctionName(key);
    this.definitions.set(key, definition);
    this.definitions.set(normalizedKey, definition);
    this.definitions.set(definition.id, definition);
    this.definitions.set(definition.name.toLowerCase(), definition);

    this.canonicalNames.set(key, normalizedKey);
    this.canonicalNames.set(normalizedKey, normalizedKey);
    this.canonicalNames.set(definition.id, normalizedKey);
    this.canonicalNames.set(definition.name.toLowerCase(), normalizedKey);

    this.handlers.set(key, handler);
    this.handlers.set(normalizedKey, handler);
    this.handlers.set(definition.id, handler);
    this.handlers.set(definition.name.toLowerCase(), handler);
  }

  public getCanonicalToolName(toolNameOrId: string): string {
    return (
      this.canonicalNames.get(toolNameOrId) ||
      this.canonicalNames.get(toolNameOrId.toLowerCase()) ||
      sanitizeToolFunctionName(toolNameOrId)
    );
  }

  public getDefinition(toolNameOrId: string): ToolDefinition | undefined {
    return (
      this.definitions.get(toolNameOrId) ||
      this.definitions.get(toolNameOrId.toLowerCase())
    );
  }

  public hasHandler(toolNameOrId: string): boolean {
    if (!toolNameOrId) return false;
    const normalized = sanitizeToolFunctionName(toolNameOrId);
    return (
      this.handlers.has(toolNameOrId) ||
      this.handlers.has(toolNameOrId.toLowerCase()) ||
      this.handlers.has(normalized)
    );
  }

  public resolveUserToolRecord(
    userId: string,
    toolId: string,
  ): ToolItem | null {
    if (!toolId || typeof toolId !== "string") return null;
    const direct = this.companionRepo.getToolById(userId, toolId);
    if (direct) return direct;
    const userTools = this.companionRepo.listTools(userId);
    return (
      userTools.find(
        (t) =>
          t.id === toolId ||
          t.name.toLowerCase() === toolId.toLowerCase() ||
          sanitizeToolFunctionName(t.name) ===
            sanitizeToolFunctionName(toolId) ||
          this.definitions.get(toolId)?.name.toLowerCase() ===
            t.name.toLowerCase(),
      ) || null
    );
  }

  public enrichToolItem(tool: ToolItem): ToolItem {
    const def = this.getDefinition(tool.id) || this.getDefinition(tool.name);
    const handlerAvailable =
      this.hasHandler(tool.id) || this.hasHandler(tool.name);
    if (def && handlerAvailable) {
      return {
        ...tool,
        handlerAvailable: true,
        executionSource: tool.executionSource || "f08-companion",
        parameters: def.parameters,
      };
    }
    return {
      ...tool,
      handlerAvailable: false,
      executionSource: "metadata-only",
      status: tool.enabled ? "not_executable" : "disabled",
    };
  }

  public validateParameters(
    schema: Record<string, ToolParameterSchema> | undefined,
    args: Record<string, unknown>,
  ): { valid: boolean; error?: string } {
    for (const [paramName, paramDef] of Object.entries(schema || {})) {
      const val = args[paramName];

      if (val === undefined || val === null) {
        if (paramDef.required) {
          return {
            valid: false,
            error: `Missing required parameter: '${paramName}'`,
          };
        }
        continue;
      }

      // Type check
      if (paramDef.type === "string" && typeof val !== "string") {
        return {
          valid: false,
          error: `Parameter '${paramName}' must be a string`,
        };
      }
      if (paramDef.type === "number") {
        if (typeof val !== "number" || Number.isNaN(val)) {
          return {
            valid: false,
            error: `Parameter '${paramName}' must be a valid number`,
          };
        }
      }
      if (paramDef.type === "boolean" && typeof val !== "boolean") {
        return {
          valid: false,
          error: `Parameter '${paramName}' must be a boolean`,
        };
      }
      if (paramDef.type === "array" && !Array.isArray(val)) {
        return {
          valid: false,
          error: `Parameter '${paramName}' must be an array`,
        };
      }
      if (
        paramDef.type === "object" &&
        (typeof val !== "object" || Array.isArray(val) || val === null)
      ) {
        return {
          valid: false,
          error: `Parameter '${paramName}' must be an object`,
        };
      }

      // Enum check
      if (paramDef.enum && !paramDef.enum.includes(val as any)) {
        return {
          valid: false,
          error: `Parameter '${paramName}' must be one of: [${paramDef.enum.join(", ")}]`,
        };
      }
    }

    return { valid: true };
  }

  public async execute(
    userId: string,
    toolId: string,
    request: ToolExecutionRequest,
    options?: { timeoutMs?: number; requireAgentBinding?: boolean },
  ): Promise<ToolExecutionResponse> {
    const startTime = Date.now();
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const args = request.args || {};

    const decision = this.authorizationService.authorize({
      userId,
      toolId,
      agentId: request.agentId,
      conversationId: request.conversationId,
      confirmed: request.confirmed,
      args,
      requireAgentBinding: options?.requireAgentBinding,
    });

    if (!decision.authorized) {
      this.companionRepo.recordAgentAuditEvent(
        userId,
        request.agentId ?? null,
        decision.code === "confirmation_required"
          ? "tool_execution_confirmation_required"
          : "tool_execution_denied",
        "warning",
        decision.message,
        {
          toolId,
          conversationId: request.conversationId,
          errorCode: decision.code,
        },
      );
      return {
        success: false,
        toolId,
        error: {
          code: decision.code,
          message: decision.message,
        },
        executionTimeMs: Date.now() - startTime,
      };
    }

    const { tool: toolRecord, agent } = decision;
    const handler =
      this.handlers.get(toolRecord.id) ||
      this.handlers.get(toolRecord.name.toLowerCase()) ||
      this.handlers.get(sanitizeToolFunctionName(toolRecord.name)) ||
      this.handlers.get(toolId);

    if (!handler) {
      return {
        success: false,
        toolId,
        error: {
          code: "not_executable",
          message: `No executable handler registered for tool: '${toolRecord.name}'`,
        },
        executionTimeMs: Date.now() - startTime,
      };
    }

    this.companionRepo.recordAgentAuditEvent(
      userId,
      agent?.id ?? request.agentId ?? null,
      "tool_execution_requested",
      "success",
      `Executing tool "${toolRecord.name}"`,
      {
        toolId: toolRecord.id,
        toolName: toolRecord.name,
        conversationId: request.conversationId,
        confirmed: Boolean(request.confirmed),
      },
    );

    const context: ToolHandlerContext = {
      userId,
      agentId: agent?.id ?? request.agentId,
      conversationId: request.conversationId,
      tool: toolRecord,
      companionRepo: this.companionRepo,
    };

    return this.optimizer.executeWithOptimization(
      {
        userId,
        agentId: agent?.id ?? request.agentId,
        conversationId: request.conversationId,
        toolId: toolRecord.id,
        toolName: toolRecord.name,
        permissionLevel: toolRecord.permissionLevel,
        args,
        idempotencyKey: request.idempotencyKey,
        forceRefresh: request.forceRefresh,
        resourceVersion: request.resourceVersion,
      },
      async () => {
        try {
          const executionPromise = Promise.resolve(handler(args, context));
          const timeoutPromise = new Promise<never>((_, reject) => {
            setTimeout(
              () => reject(new Error(`EXECUTION_TIMEOUT_${timeoutMs}`)),
              timeoutMs,
            );
          });

          const result = await Promise.race([executionPromise, timeoutPromise]);

          const executionTimeMs = Date.now() - startTime;
          this.companionRepo.recordAgentAuditEvent(
            userId,
            agent?.id ?? request.agentId ?? null,
            "tool_execution_succeeded",
            "success",
            `Executed tool "${toolRecord.name}" in ${executionTimeMs}ms`,
            {
              toolId: toolRecord.id,
              toolName: toolRecord.name,
              executionTimeMs,
            },
          );

          return {
            success: true,
            toolId,
            result,
            executionTimeMs,
          };
        } catch (err: any) {
          const executionTimeMs = Date.now() - startTime;
          const isTimeout = Boolean(
            err.message && err.message.startsWith("EXECUTION_TIMEOUT_"),
          );
          this.companionRepo.recordAgentAuditEvent(
            userId,
            agent?.id ?? request.agentId ?? null,
            "tool_execution_failed",
            "failure",
            err.message || `Tool "${toolRecord.name}" execution failed`,
            {
              toolId: toolRecord.id,
              errorCode: isTimeout ? "execution_timeout" : "execution_failed",
            },
          );
          return {
            success: false,
            toolId,
            error: {
              code: isTimeout ? "execution_timeout" : "execution_failed",
              message: isTimeout
                ? `Tool execution timed out after ${timeoutMs}ms`
                : err.message ||
                  "Tool execution encountered an unexpected error",
            },
            executionTimeMs,
          };
        }
      },
    );
  }
}
