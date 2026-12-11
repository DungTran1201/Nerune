import type {
  AgentSolarisToolBinding,
  AgentToolBinding,
  EffectiveAgentConfiguration,
  IneligibleBoundTool,
  SolarisToolDefinition,
  ToolDefinition,
  ToolErrorCode,
  ToolExecutionResponse,
  ToolItem,
  ToolParameterSchema,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../../companion-repository.js";
import type { AutonomousMemoryEngine } from "../../memory/engine/index.js";
import type { ToolDefinitionRegistry } from "../infrastructure/tool-definition-registry.js";
import type { ToolLibraryRepository } from "../infrastructure/tool-library-repository.js";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";
import type { ToolTestService } from "./tool-test.service.js";

function mapCategoryLabel(
  categoryId: SolarisToolDefinition["categoryId"],
): ToolDefinition["category"] {
  switch (categoryId) {
    case "filesystem":
      return "Filesystem";
    case "memory":
      return "Memory & Knowledge";
    case "vision":
      return "Computer Vision";
    case "screen":
      return "Screen Understanding";
    case "system":
    default:
      return "System";
  }
}

function mapSchemaType(
  fieldType: SolarisToolDefinition["inputSchema"][number]["type"],
): ToolParameterSchema["type"] {
  switch (fieldType) {
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "array":
      return "array";
    case "object":
      return "object";
    case "string":
    case "enum":
    case "file_path":
    case "directory_path":
    default:
      return "string";
  }
}

function mapToolErrorCode(code: string | undefined): ToolErrorCode {
  switch (code) {
    case "unknown_tool":
    case "tool_disabled":
    case "tool_not_bound":
    case "not_executable":
    case "agent_inactive":
    case "agent_not_found":
    case "permission_denied":
    case "confirmation_required":
    case "invalid_arguments":
    case "execution_timeout":
    case "execution_failed":
      return code;
    case "grant_not_found":
    case "screen_grant_not_found":
    case "path_outside_grant":
    case "sensitive_path_blocked":
    case "memory_policy_disabled":
    case "memory_learning_disabled":
    case "source_forget_disabled":
      return "permission_denied";
    case "invalid_image":
    case "unsupported_image_format":
      return "invalid_arguments";
    case "symlink_escape":
      return "permission_denied";
    case "vision_busy":
    case "vision_model_not_ready":
    case "vision_runtime_unavailable":
    case "hardware_incompatible":
    case "capture_not_found":
    case "screen_capture_unavailable":
    case "ocr_backend_unavailable":
      return "execution_failed";
    default:
      return "execution_failed";
  }
}

export class AgentSolarisBridgeService {
  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly repository: ToolLibraryRepository,
    private readonly registry: ToolDefinitionRegistry,
    private readonly toolTestService: ToolTestService,
    private readonly grantReader: DirectoryGrantReader,
    private readonly autonomousMemory?: AutonomousMemoryEngine,
  ) {}

  public handlesTool(toolIdOrName: string): boolean {
    return Boolean(this.registry.getRegistration(toolIdOrName));
  }

  public toRuntimeToolDefinition(
    solarisDef: SolarisToolDefinition,
    binding?: AgentSolarisToolBinding,
  ): ToolDefinition {
    const parameters: Record<string, ToolParameterSchema> = {};
    for (const field of solarisDef.inputSchema) {
      const schema: ToolParameterSchema = {
        type: mapSchemaType(field.type),
        description: field.description,
        required: Boolean(field.required),
      };
      if (field.defaultValue !== undefined) {
        schema.default = field.defaultValue;
      }
      if (field.enumOptions && field.enumOptions.length > 0) {
        schema.enum = field.enumOptions.map((o) => o.value);
      }
      if (field.type === "array") {
        schema.items = {
          type: "string",
          description: field.itemLabel || "Item",
        };
      }
      parameters[field.key] = schema;
    }

    return {
      id: solarisDef.id,
      name: solarisDef.id,
      description: solarisDef.purpose || solarisDef.shortDescription,
      category: mapCategoryLabel(solarisDef.categoryId),
      permissionLevel:
        solarisDef.permissionScope === "scoped-action"
          ? "user-action"
          : "read-only",
      requiresConfirmation:
        Boolean(solarisDef.requiresConfirmation) ||
        binding?.confirmationPolicy === "always",
      executionSource: "f13-solaris",
      parameters,
    };
  }

  public toToolItem(
    solarisDef: SolarisToolDefinition,
    binding?: AgentSolarisToolBinding,
  ): ToolItem {
    const def = this.toRuntimeToolDefinition(solarisDef, binding);
    const available = solarisDef.availability === "available";
    return {
      id: solarisDef.id,
      name: solarisDef.name,
      description: solarisDef.shortDescription,
      category: def.category,
      enabled: available,
      permissionLevel: def.permissionLevel,
      requiresConfirmation: def.requiresConfirmation,
      status: available ? "ready" : "disabled",
      executionSource: "f13-solaris",
      handlerAvailable: available,
      sourceType: "solaris-catalog",
      parameters: def.parameters,
    };
  }

  public toAgentToolBindingShape(
    binding: AgentSolarisToolBinding,
  ): AgentToolBinding {
    return {
      id: binding.id,
      agentId: binding.agentId,
      toolId: binding.solarisToolId,
      enabled: binding.enabled,
      priority: binding.priority,
      confirmationPolicy: binding.confirmationPolicy,
      createdAt: binding.createdAt,
      updatedAt: binding.updatedAt,
    };
  }

  public listBindings(
    userId: string,
    agentId?: string,
  ): AgentSolarisToolBinding[] {
    if (agentId) {
      const agent = this.companionRepo.getAgentById(userId, agentId);
      if (!agent) {
        throw new ToolLibrarySecurityError(
          "agent_not_found",
          `Agent '${agentId}' not found.`,
          404,
        );
      }
    }
    return this.repository.listAgentSolarisBindings(userId, agentId);
  }

  public bindTool(
    userId: string,
    agentId: string,
    input: {
      toolId: string;
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): AgentSolarisToolBinding {
    const agent = this.companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      throw new ToolLibrarySecurityError(
        "agent_not_found",
        `Agent '${agentId}' not found.`,
        404,
      );
    }
    const reg = this.registry.getRegistration(input.toolId);
    if (!reg) {
      throw new ToolLibrarySecurityError(
        "unknown_tool",
        `Solaris tool '${input.toolId}' does not exist in catalog.`,
        404,
      );
    }

    const binding = this.repository.upsertAgentSolarisBinding({
      userId,
      agentId,
      toolId: reg.definition.id,
      enabled: input.enabled ?? true,
      priority: input.priority ?? 0,
      confirmationPolicy: input.confirmationPolicy ?? "inherit",
    });

    this.companionRepo.recordAgentAuditEvent(
      userId,
      agentId,
      "agent_solaris_tool_bound",
      "success",
      `Bound Solaris F13 tool '${reg.definition.name}' to agent '${agent.name}'.`,
      {
        toolId: reg.definition.id,
        enabled: binding.enabled,
        confirmationPolicy: binding.confirmationPolicy,
      },
    );

    return binding;
  }

  public updateBinding(
    userId: string,
    agentId: string,
    toolId: string,
    patch: Partial<{
      enabled: boolean;
      priority: number;
      confirmationPolicy: "inherit" | "always";
    }>,
  ): AgentSolarisToolBinding {
    const agent = this.companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      throw new ToolLibrarySecurityError(
        "agent_not_found",
        `Agent '${agentId}' not found.`,
        404,
      );
    }
    const reg = this.registry.getRegistration(toolId);
    if (!reg) {
      throw new ToolLibrarySecurityError(
        "unknown_tool",
        `Solaris tool '${toolId}' does not exist in catalog.`,
        404,
      );
    }
    const updated = this.repository.updateAgentSolarisBinding(
      userId,
      agentId,
      toolId,
      patch,
    );
    if (!updated) {
      throw new ToolLibrarySecurityError(
        "tool_not_bound",
        `Solaris tool '${reg.definition.name}' is not assigned to agent '${agent.name}'.`,
        404,
      );
    }

    this.companionRepo.recordAgentAuditEvent(
      userId,
      agentId,
      "agent_solaris_tool_updated",
      "success",
      `Updated Solaris F13 binding '${reg.definition.name}' for agent '${agent.name}'.`,
      {
        toolId: reg.definition.id,
        enabled: updated.enabled,
        confirmationPolicy: updated.confirmationPolicy,
      },
    );

    return updated;
  }

  public unbindTool(userId: string, agentId: string, toolId: string): boolean {
    const agent = this.companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      throw new ToolLibrarySecurityError(
        "agent_not_found",
        `Agent '${agentId}' not found.`,
        404,
      );
    }
    const removed = this.repository.deleteAgentSolarisBinding(
      userId,
      agentId,
      toolId,
    );
    if (removed) {
      this.companionRepo.recordAgentAuditEvent(
        userId,
        agentId,
        "agent_solaris_tool_unbound",
        "success",
        `Unbound Solaris F13 tool '${toolId}' from agent '${agent.name}'.`,
        { toolId },
      );
    }
    return removed;
  }

  public resolveAgentTools(
    userId: string,
    agentId: string,
  ): {
    allowedTools: ToolDefinition[];
    boundExecutableTools: EffectiveAgentConfiguration["boundExecutableTools"];
    ineligibleTools: IneligibleBoundTool[];
    warnings: string[];
  } {
    const bindings = this.repository.listAgentSolarisBindings(userId, agentId);
    const grants = this.grantReader.listGrants();
    const memoryPolicy = this.autonomousMemory
      ? this.autonomousMemory.policyService.getEffectivePolicy(userId, agentId)
      : null;

    const allowedTools: ToolDefinition[] = [];
    const boundExecutableTools: EffectiveAgentConfiguration["boundExecutableTools"] =
      [];
    const ineligibleTools: IneligibleBoundTool[] = [];
    const warnings: string[] = [];

    let warnedMissingGrant = false;
    let warnedMemoryPolicy = false;

    for (const binding of bindings) {
      const reg = this.registry.getRegistration(binding.solarisToolId);
      const bindingShape = this.toAgentToolBindingShape(binding);

      if (!reg) {
        ineligibleTools.push({
          tool: {
            id: binding.solarisToolId,
            name: binding.solarisToolId,
            description: "Missing Solaris tool registration",
            category: "System",
            enabled: false,
            permissionLevel: "read-only",
            requiresConfirmation: true,
            status: "not_executable",
            executionSource: "f13-solaris",
            handlerAvailable: false,
            sourceType: "solaris-catalog",
          },
          binding: bindingShape,
          reasonCode: "not_executable",
          reason: `Solaris tool '${binding.solarisToolId}' has no registered handler.`,
        });
        continue;
      }

      const toolItem = this.toToolItem(reg.definition, binding);
      if (!binding.enabled) {
        ineligibleTools.push({
          tool: toolItem,
          binding: bindingShape,
          reasonCode: "binding_disabled",
          reason: `Solaris tool '${reg.definition.name}' is disabled on this agent.`,
        });
        continue;
      }

      if (reg.definition.availability !== "available") {
        ineligibleTools.push({
          tool: toolItem,
          binding: bindingShape,
          reasonCode: "tool_disabled",
          reason: `Solaris tool '${reg.definition.name}' is not available in this runtime.`,
        });
        continue;
      }

      if (
        (reg.definition.categoryId === "filesystem" ||
          reg.definition.id === "knowledge_ingest_preview") &&
        grants.length === 0 &&
        !warnedMissingGrant
      ) {
        warnedMissingGrant = true;
        warnings.push(
          "Directory-scoped Solaris tools are bound, but no native Directory Grants have been authorized yet.",
        );
      }

      if (
        reg.definition.categoryId === "memory" &&
        memoryPolicy &&
        !memoryPolicy.effectiveUsage &&
        !warnedMemoryPolicy
      ) {
        warnedMemoryPolicy = true;
        warnings.push(
          "Memory & Knowledge Solaris tools are restricted because Memory Policy disables memory usage for this agent.",
        );
      }

      const definition = this.toRuntimeToolDefinition(reg.definition, binding);
      allowedTools.push(definition);
      boundExecutableTools.push({
        tool: toolItem,
        binding: bindingShape,
        definition,
      });
    }

    return {
      allowedTools,
      boundExecutableTools,
      ineligibleTools,
      warnings,
    };
  }

  public async executeForAgent(
    userId: string,
    agentId: string,
    toolId: string,
    args: Record<string, unknown> = {},
    options: { conversationId?: string; confirmed?: boolean } = {},
  ): Promise<ToolExecutionResponse> {
    const startedAt = Date.now();
    const fail = (
      code: ToolErrorCode,
      message: string,
      status: "warning" | "failure" = "failure",
    ): ToolExecutionResponse => {
      if (code !== "confirmation_required") {
        this.companionRepo.recordAgentAuditEvent(
          userId,
          agentId,
          "agent_solaris_tool_executed",
          status,
          `Blocked/failed Solaris F13 tool '${toolId}': ${code}`,
          {
            toolId,
            errorCode: code,
            conversationId: options.conversationId ?? null,
          },
        );
      }
      return {
        success: false,
        toolId,
        error: { code, message },
        executionTimeMs: Math.max(0, Date.now() - startedAt),
      };
    };

    // 1. Validate agent ownership and status
    const agent = this.companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      return fail("agent_not_found", `Agent '${agentId}' not found.`);
    }
    if (agent.status === "archived") {
      return fail(
        "agent_inactive",
        `Agent '${agent.name}' is archived and cannot execute tools.`,
      );
    }

    // 2. Anti-spoofing conversation -> agent validation
    if (options.conversationId) {
      const conv = this.companionRepo.getConversationById(
        userId,
        options.conversationId,
      );
      if (!conv) {
        return fail(
          "permission_denied",
          "Conversation does not belong to the authenticated user.",
        );
      }
      if (conv.agentId && conv.agentId !== agent.id) {
        return fail(
          "permission_denied",
          `Conversation '${conv.id}' belongs to a different agent and cannot invoke '${agent.name}'.`,
        );
      }
    }

    // 3. Registry & availability verification
    const reg = this.registry.getRegistration(toolId);
    if (!reg) {
      return fail(
        "unknown_tool",
        `Tool '${toolId}' is not registered in the Solaris Tool Catalog.`,
      );
    }
    if (reg.definition.availability !== "available") {
      return fail(
        "not_executable",
        `Solaris tool '${reg.definition.name}' is currently unavailable.`,
      );
    }

    // 4. Per-agent binding check
    const binding = this.repository.getAgentSolarisBinding(
      userId,
      agent.id,
      reg.definition.id,
    );
    if (!binding) {
      return fail(
        "tool_not_bound",
        `Solaris tool '${reg.definition.name}' is not assigned to agent '${agent.name}'.`,
        "warning",
      );
    }
    if (!binding.enabled) {
      return fail(
        "tool_disabled",
        `Solaris tool '${reg.definition.name}' is disabled for agent '${agent.name}'.`,
        "warning",
      );
    }

    // 5. Agent-level explicit confirmation override
    if (binding.confirmationPolicy === "always" && options.confirmed !== true) {
      return fail(
        "confirmation_required",
        `Solaris tool '${reg.definition.name}' requires explicit confirmation under this agent's binding policy.`,
        "warning",
      );
    }

    // 6. Delegate execution to Solaris runtime (handlers enforce DirectoryGrant, MemoryPolicy & mutation confirmation)
    const testResult = await this.toolTestService.executeTest(
      userId,
      reg.definition.id,
      args,
      {
        agentId: agent.id,
        conversationId: options.conversationId,
        confirmed: options.confirmed,
      },
    );

    if (!testResult.success) {
      return fail(
        mapToolErrorCode(testResult.error?.code),
        testResult.error?.message || "Solaris tool execution failed.",
      );
    }

    this.companionRepo.recordAgentAuditEvent(
      userId,
      agent.id,
      "agent_solaris_tool_executed",
      "success",
      `Executed Solaris F13 tool '${reg.definition.name}' for agent '${agent.name}'.`,
      {
        toolId: reg.definition.id,
        durationMs: testResult.durationMs,
        conversationId: options.conversationId ?? null,
      },
    );

    return {
      success: true,
      toolId: reg.definition.id,
      result: testResult.output,
      executionTimeMs: testResult.durationMs,
    };
  }
}
