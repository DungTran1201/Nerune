import crypto from "node:crypto";
import type {
  AgentProfile,
  EffectiveAgentConfiguration,
  IneligibleBoundTool,
  ToolDefinition,
  ToolItem,
} from "@vrm/platform-contracts";
import type { AuthService } from "../auth-service.js";
import type { CompanionRepository } from "../companion-repository.js";
import type { ToolExecutor } from "../tool-executor.js";
import type { AgentSolarisBridgeService } from "../tool-library/application/agent-solaris-bridge.service.js";
import {
  ContextComposerService,
  resolveProviderAndModel,
} from "./context-composer.service.js";
import type { LocalModelManagerService } from "./local-model-manager.service.js";

/**
 * Single source of truth for resolving an Agent's effective runtime configuration,
 * capability eligibility, provider readiness, validation warnings, and prompt preview.
 * Shares prompt composition with ContextComposerService so preview and chat cannot diverge.
 */
export class AgentRuntimeResolverService {
  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly toolExecutor: ToolExecutor,
    private readonly contextComposer: ContextComposerService,
    private readonly authService?: AuthService,
    private readonly localModelManager?: LocalModelManagerService,
    private readonly solarisBridge?: AgentSolarisBridgeService,
  ) {}

  public resolveEffectiveConfiguration(
    userId: string,
    agentIdOrProfile: string | AgentProfile,
    options?: {
      requestedModel?: unknown;
      requestedProvider?: unknown;
    },
  ): EffectiveAgentConfiguration {
    const agent =
      typeof agentIdOrProfile === "string"
        ? this.companionRepo.getAgentById(userId, agentIdOrProfile)
        : agentIdOrProfile;

    if (!agent) {
      throw new Error(
        `Agent not found: ${typeof agentIdOrProfile === "string" ? agentIdOrProfile : "unknown"}`,
      );
    }

    const { provider, model } = resolveProviderAndModel(
      agent,
      options?.requestedModel,
      options?.requestedProvider,
    );

    const validationErrors: string[] = [];
    const warnings: string[] = [];

    if (!agent.name?.trim()) {
      validationErrors.push("Agent name is required.");
    }
    if (agent.status === "archived") {
      validationErrors.push(
        "Agent is archived and cannot be used for new chat turns until restored.",
      );
    }

    // Provider readiness check (never exposes secret values)
    let providerReady = true;
    let providerStatusMessage = "Ready";
    if (provider === "local") {
      const localPath = this.localModelManager?.getReadyModelPath(model);
      if (!localPath && this.localModelManager) {
        providerReady = false;
        providerStatusMessage = `Local model "${model}" is not downloaded yet.`;
        warnings.push(providerStatusMessage);
      } else if (!this.localModelManager) {
        providerStatusMessage = `Local model "${model}" selected.`;
      }
    } else if (this.authService) {
      const hasSecret = Boolean(
        this.authService.getDecryptedSecret(userId, provider),
      );
      if (!hasSecret) {
        providerReady = false;
        providerStatusMessage = `No API key configured for provider "${provider}".`;
        warnings.push(providerStatusMessage);
      }
    }

    // Skills resolution (per-agent binding + global library status)
    const skillBindings =
      agent.skillBindings && agent.skillBindings.length > 0
        ? [...agent.skillBindings].sort(
            (a, b) => a.priority - b.priority || a.position - b.position,
          )
        : this.companionRepo.listAgentSkillBindings(userId, agent.id);
    const skillsById = new Map(
      this.companionRepo.listSkills(userId).map((s) => [s.id, s]),
    );

    const activeSkills = this.contextComposer.resolveAgentSkills(userId, agent);
    const inactiveBoundSkills: EffectiveAgentConfiguration["inactiveBoundSkills"] =
      [];

    for (const binding of skillBindings) {
      const skill = skillsById.get(binding.skillId);
      if (!skill) continue;
      if (!binding.enabled) {
        inactiveBoundSkills.push({
          skill,
          binding,
          reason: "Disabled for this agent",
        });
      } else if (!skill.enabled || skill.globalLibraryStatus === "archived") {
        inactiveBoundSkills.push({
          skill,
          binding,
          reason: "Disabled or archived in global Skill Library",
        });
      }
    }

    // Rules resolution (global + agent-specific, deterministic priority order)
    const effectiveRules = this.companionRepo
      .listRules(userId, agent.id)
      .filter((r) => r.enabled);

    // Tools resolution (strictly checks binding + global tool state + F08 handler availability)
    const toolBindings =
      agent.toolBindings && agent.toolBindings.length > 0
        ? [...agent.toolBindings].sort((a, b) => a.priority - b.priority)
        : this.companionRepo.listAgentToolBindings(userId, agent.id);
    const toolsById = new Map(
      this.companionRepo.listTools(userId).map((t) => [t.id, t]),
    );

    const boundExecutableTools: EffectiveAgentConfiguration["boundExecutableTools"] =
      [];
    const allowedTools: ToolDefinition[] = [];
    const ineligibleTools: IneligibleBoundTool[] = [];

    for (const binding of toolBindings) {
      const rawTool = toolsById.get(binding.toolId);
      if (!rawTool) continue;
      const tool: ToolItem = this.toolExecutor.enrichToolItem(rawTool);

      if (!binding.enabled) {
        ineligibleTools.push({
          tool,
          binding,
          reasonCode: "binding_disabled",
          reason: "Tool binding is disabled for this agent.",
        });
        continue;
      }

      if (!tool.enabled || tool.status === "disabled") {
        ineligibleTools.push({
          tool,
          binding,
          reasonCode: "tool_disabled",
          reason: "Tool is globally disabled.",
        });
        continue;
      }

      if (tool.status === "restricted") {
        ineligibleTools.push({
          tool,
          binding,
          reasonCode: "restricted",
          reason: "Tool is restricted from Chat Runtime execution.",
        });
        continue;
      }

      if (tool.status === "needs-config") {
        ineligibleTools.push({
          tool,
          binding,
          reasonCode: "needs_config",
          reason: "Tool requires configuration before execution.",
        });
        warnings.push(`Tool "${tool.name}" needs configuration.`);
        continue;
      }

      if (
        !tool.handlerAvailable ||
        tool.executionSource === "metadata-only" ||
        tool.executionSource === "f13-solaris"
      ) {
        ineligibleTools.push({
          tool,
          binding,
          reasonCode: "not_executable",
          reason:
            "Metadata-only or isolated tool without an executable F08 handler.",
        });
        warnings.push(
          `Tool "${tool.name}" is metadata-only (NOT_EXECUTABLE) and will not be exposed to the LLM.`,
        );
        continue;
      }

      const def =
        this.toolExecutor.getDefinition(tool.id) ||
        this.toolExecutor.getDefinition(tool.name);

      const toolDefinition: ToolDefinition = {
        id: tool.id,
        name: this.toolExecutor.getCanonicalToolName(tool.name),
        description: tool.description,
        category:
          tool.category === "Presentation" ||
          tool.category === "Context" ||
          tool.category === "System"
            ? tool.category
            : "General",
        permissionLevel: tool.permissionLevel,
        requiresConfirmation:
          Boolean(tool.requiresConfirmation) ||
          Boolean(def?.requiresConfirmation) ||
          binding.confirmationPolicy === "always",
        parameters: tool.parameters || {},
      };

      boundExecutableTools.push({
        tool,
        binding,
        definition: toolDefinition,
      });
      allowedTools.push(toolDefinition);
    }

    if (this.solarisBridge) {
      const bridged = this.solarisBridge.resolveAgentTools(userId, agent.id);
      const seenToolIds = new Set(allowedTools.map((t) => t.id));
      for (const entry of bridged.boundExecutableTools) {
        if (!seenToolIds.has(entry.definition.id)) {
          seenToolIds.add(entry.definition.id);
          boundExecutableTools.push(entry);
          allowedTools.push(entry.definition);
        }
      }
      ineligibleTools.push(...bridged.ineligibleTools);
      warnings.push(...bridged.warnings);
    }

    // Memory policy
    let memoryContextEnabled =
      agent.behaviorPreferences?.memoryRetention !== false;
    let memoryLearningEnabled = memoryContextEnabled;
    try {
      const policy =
        this.companionRepo.autonomousMemory.policyService.getAgentPolicy(
          userId,
          agent.id,
        );
      if (policy) {
        memoryContextEnabled = policy.memoryContextEnabled;
        memoryLearningEnabled = policy.memoryLearningEnabled;
      }
    } catch {
      // Policy tables absent in stripped DBs
    }

    const systemPromptPreview = this.contextComposer.composeSystemPrompt({
      agent,
      rules: effectiveRules,
      skills: activeSkills,
      memories: [],
      memoryCapsule: null,
      tools: allowedTools,
    });

    const versionDigest = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          agentUpdatedAt: agent.updatedAt,
          provider,
          model,
          skillIds: activeSkills.map((s) => `${s.id}:${s.content}`),
          ruleIds: effectiveRules.map(
            (r) => `${r.id}:${r.priority}:${r.content}`,
          ),
          toolIds: allowedTools.map((t) => `${t.id}:${t.requiresConfirmation}`),
        }),
      )
      .digest("hex")
      .slice(0, 12);

    return {
      agent,
      provider,
      model,
      providerReady,
      providerStatusMessage,
      activeSkills,
      inactiveBoundSkills,
      effectiveRules,
      allowedTools,
      boundExecutableTools,
      ineligibleTools,
      memoryPolicy: {
        memoryContextEnabled,
        memoryLearningEnabled,
        retentionPreference:
          agent.behaviorPreferences?.memoryRetention !== false,
      },
      systemPromptPreview,
      configurationVersion: `cfg_${versionDigest}`,
      validationErrors,
      warnings,
      computedAt: new Date().toISOString(),
    };
  }
}
