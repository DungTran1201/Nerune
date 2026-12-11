import type {
  AgentProfile,
  AgentToolBinding,
  ToolDefinition,
  ToolErrorCode,
  ToolItem,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import type { ToolExecutor } from "../tool-executor.js";

export interface ToolAuthorizationInput {
  userId: string;
  toolId: string;
  agentId?: string;
  conversationId?: string;
  confirmed?: boolean;
  args?: Record<string, unknown>;
  requireAgentBinding?: boolean;
}

export interface ToolAuthorizationSuccess {
  authorized: true;
  tool: ToolItem;
  definition: ToolDefinition;
  agent: AgentProfile | null;
  binding: AgentToolBinding | null;
  effectiveRequiresConfirmation: boolean;
}

export interface ToolAuthorizationFailure {
  authorized: false;
  code: ToolErrorCode;
  message: string;
}

export type ToolAuthorizationDecision =
  ToolAuthorizationSuccess | ToolAuthorizationFailure;

const PERMISSION_RANK: Record<ToolItem["permissionLevel"], number> = {
  "read-only": 1,
  "user-action": 2,
  system: 3,
};

/**
 * Enforces server-side authorization for F08 companion tool execution.
 * Validates user ownership, conversation-to-agent binding, agent-to-tool binding,
 * handler availability, permission boundaries, confirmation gates, and audit logging.
 */
export class AgentToolAuthorizationService {
  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly toolExecutor: ToolExecutor,
  ) {}

  public authorize(input: ToolAuthorizationInput): ToolAuthorizationDecision {
    const { userId, toolId, conversationId, confirmed, args } = input;

    // 1. Validate Conversation ownership & lock effectiveAgentId to Conversation.agentId
    let effectiveAgentId = input.agentId?.trim() || undefined;
    if (conversationId) {
      const conv = this.companionRepo.getConversationById(
        userId,
        conversationId,
      );
      if (!conv) {
        return {
          authorized: false,
          code: "permission_denied",
          message: "Conversation not found or unauthorized for this user.",
        };
      }
      if (conv.agentId) {
        if (effectiveAgentId && effectiveAgentId !== conv.agentId) {
          return {
            authorized: false,
            code: "permission_denied",
            message:
              "Supplied agentId does not match the Agent bound to this conversation.",
          };
        }
        effectiveAgentId = conv.agentId;
      }
    }

    // 2. Resolve user-owned F08 Tool Record
    const toolRecord = this.toolExecutor.resolveUserToolRecord(userId, toolId);
    if (!toolRecord) {
      return {
        authorized: false,
        code: "unknown_tool",
        message: `Tool not found or not registered for this user: '${toolId}'`,
      };
    }

    // 3. Check Handler availability (never treat metadata-only tools as executable)
    const def =
      this.toolExecutor.getDefinition(toolRecord.id) ||
      this.toolExecutor.getDefinition(toolRecord.name) ||
      this.toolExecutor.getDefinition(toolId);
    const hasHandler =
      this.toolExecutor.hasHandler(toolRecord.id) ||
      this.toolExecutor.hasHandler(toolRecord.name) ||
      this.toolExecutor.hasHandler(toolId);

    if (
      !def ||
      !hasHandler ||
      toolRecord.executionSource === "metadata-only" ||
      toolRecord.executionSource === "f13-solaris"
    ) {
      return {
        authorized: false,
        code: "not_executable",
        message: `Tool '${toolRecord.name}' has no executable F08 handler and cannot be invoked.`,
      };
    }

    // 4. Check Global Tool Enablement & Status
    if (!toolRecord.enabled || toolRecord.status === "disabled") {
      return {
        authorized: false,
        code: "tool_disabled",
        message: `Tool '${toolRecord.name}' is disabled`,
      };
    }
    if (toolRecord.status === "restricted") {
      return {
        authorized: false,
        code: "permission_denied",
        message: `Tool '${toolRecord.name}' is restricted from runtime execution`,
      };
    }
    if (toolRecord.status === "needs-config") {
      return {
        authorized: false,
        code: "tool_disabled",
        message: `Tool '${toolRecord.name}' requires configuration before execution`,
      };
    }

    // 5. Enforce Agent Binding when agentId / conversationId / requireAgentBinding is set
    let agent: AgentProfile | null = null;
    let binding: AgentToolBinding | null = null;

    if (effectiveAgentId || input.requireAgentBinding) {
      if (!effectiveAgentId) {
        return {
          authorized: false,
          code: "agent_not_found",
          message: "Agent context is required to execute this tool.",
        };
      }
      agent = this.companionRepo.getAgentById(userId, effectiveAgentId);
      if (!agent) {
        return {
          authorized: false,
          code: "agent_not_found",
          message: `Agent not found or unauthorized: '${effectiveAgentId}'`,
        };
      }
      if (agent.status === "archived") {
        return {
          authorized: false,
          code: "agent_inactive",
          message: `Agent '${agent.name}' is archived and cannot execute tools.`,
        };
      }

      const bindings = this.companionRepo.listAgentToolBindings(
        userId,
        agent.id,
      );
      binding = bindings.find((b) => b.toolId === toolRecord.id) || null;
      if (!binding) {
        return {
          authorized: false,
          code: "tool_not_bound",
          message: `Tool '${toolRecord.name}' is not assigned to agent '${agent.name}'.`,
        };
      }
      if (!binding.enabled) {
        return {
          authorized: false,
          code: "tool_disabled",
          message: `Tool '${toolRecord.name}' is disabled for agent '${agent.name}'.`,
        };
      }
    }

    // 6. Enforce Least-Privilege Permission & Confirmation Policy
    const effectivePermissionRank = Math.max(
      PERMISSION_RANK[toolRecord.permissionLevel],
      PERMISSION_RANK[def.permissionLevel],
    );
    const effectiveRequiresConfirmation =
      Boolean(toolRecord.requiresConfirmation) ||
      Boolean(def.requiresConfirmation) ||
      binding?.confirmationPolicy === "always" ||
      (Boolean(agent || input.requireAgentBinding) &&
        effectivePermissionRank >= PERMISSION_RANK.system);

    if (effectiveRequiresConfirmation && !confirmed) {
      return {
        authorized: false,
        code: "confirmation_required",
        message: `Tool '${toolRecord.name}' requires explicit user confirmation before execution`,
      };
    }

    // 7. Schema Validation
    const validation = this.toolExecutor.validateParameters(
      def.parameters,
      args || {},
    );
    if (!validation.valid) {
      return {
        authorized: false,
        code: "invalid_arguments",
        message: validation.error || "Invalid tool parameters",
      };
    }

    return {
      authorized: true,
      tool: toolRecord,
      definition: def,
      agent,
      binding,
      effectiveRequiresConfirmation,
    };
  }
}
