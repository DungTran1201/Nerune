import crypto from "node:crypto";
import type {
  AgentProfile,
  AIProviderId,
  AutonomousMemoryCapsuleDTO,
  CapabilityLoadTelemetry,
  ChatAttachment,
  ContextCostBreakdown,
  ContextPlan,
  ContextStabilityZones,
  MemoryCapsule,
  MemoryItem,
  PromptLayerSpec,
  RuleItem,
  SkillItem,
  SkillManifest,
  TaskPlan,
  ToolDefinition,
  ToolManifest,
} from "@vrm/platform-contracts";
import {
  createContextPlan,
  estimateContextCost,
  taskPlanToContextPlan,
} from "@vrm/shared";
import type { CompanionRepository } from "../companion-repository.js";
import type { AutonomousRetrievalService } from "../memory/engine/autonomous-retrieval.service.js";
import type { ToolExecutor } from "../tool-executor.js";
import type { AgentSolarisBridgeService } from "../tool-library/application/agent-solaris-bridge.service.js";
import { buildPromptLayers } from "./context/prompt-layers.js";
import { buildSkillManifests } from "./context/skill-manifest.js";
import { buildToolManifests } from "./context/tool-manifest.js";
import {
  IntentRouterService,
  type LlmIntentClassifier,
} from "./context/intent-router.service.js";
import {
  DynamicSkillLoaderService,
  type DiscoveredSkillsBundle,
} from "./context/dynamic-skill-loader.service.js";
import { DynamicToolLoaderService } from "./context/dynamic-tool-loader.service.js";
import type { DiscoveredToolCatalog } from "./context/tool-manifest.js";
import { ContextBudgetManagerService } from "./context/context-budget-manager.service.js";
import { PromptCacheAnalyticsService } from "./context/prompt-cache-analytics.js";

export interface PreparedAgentContext {
  agent: AgentProfile;
  provider: AIProviderId;
  model: string;
  rules: RuleItem[];
  skills: SkillItem[];
  memories: MemoryItem[];
  candidateMemories: MemoryItem[];
  memoryCapsule: MemoryCapsule | null;
  autonomousCapsule: AutonomousMemoryCapsuleDTO | null;
  tools: ToolDefinition[];
  systemPrompt: string;
  // ACCE P01/P02 modular context & routing artifacts
  taskPlan?: TaskPlan;
  contextPlan: ContextPlan;
  layers: PromptLayerSpec[];
  skillManifests: SkillManifest[];
  toolManifests: ToolManifest[];
  costBreakdown: ContextCostBreakdown;
  capabilityTelemetry: CapabilityLoadTelemetry;
  stabilityZones: ContextStabilityZones;
}

/**
 * Resolves AI provider from explicit request or model naming conventions.
 */
export function resolveProviderAndModel(
  agent: AgentProfile,
  requestedModelRaw?: unknown,
  requestedProviderRaw?: unknown,
): { provider: AIProviderId; model: string } {
  const model =
    typeof requestedModelRaw === "string" && requestedModelRaw.trim()
      ? requestedModelRaw.trim()
      : agent.preferredModel;

  if (
    requestedProviderRaw === "gemini" ||
    requestedProviderRaw === "openai" ||
    requestedProviderRaw === "anthropic" ||
    requestedProviderRaw === "local"
  ) {
    return { provider: requestedProviderRaw, model };
  }

  let provider: AIProviderId = agent.preferredProvider;
  if (typeof requestedModelRaw === "string" && requestedModelRaw.trim()) {
    if (
      model.startsWith("qwen3") ||
      model.startsWith("local:") ||
      model.startsWith("hf--")
    ) {
      provider = "local";
    } else if (model.startsWith("gemini")) {
      provider = "gemini";
    } else if (
      model.startsWith("gpt") ||
      model.startsWith("o1") ||
      model.startsWith("o3") ||
      model.startsWith("o4")
    ) {
      provider = "openai";
    } else if (model.startsWith("claude")) {
      provider = "anthropic";
    }
  }

  return { provider, model };
}

function mapDomainKindToLegacy(kind?: string): MemoryItem["category"] {
  if (
    kind === "preference" ||
    kind === "fact" ||
    kind === "habit" ||
    kind === "interaction"
  ) {
    return kind;
  }
  return "fact";
}

function toCompatCapsule(cap: AutonomousMemoryCapsuleDTO): MemoryCapsule {
  return {
    compiledText: cap.compiledText,
    selectedNeuronIds: cap.selectedClaimIds,
    scoredNeurons: [],
    synapses: [],
    synapseSummaries: cap.synapseSummaries,
    conflictWarnings: cap.conflictWarnings,
    tokenEstimate: cap.tokenEstimate,
    charCount: cap.charCount,
    degradedModes: cap.degradedModes,
  };
}

/**
 * Builds deterministic multi-layer system prompts from a ContextPlan, separates
 * SkillMetadata from SkillContent and ToolCatalog from ToolSchema, and computes
 * per-component TokenEstimator cost attribution (`ACCE P01`).
 */
export class ContextComposerService {
  private readonly retrieval: AutonomousRetrievalService;
  private readonly intentRouter = new IntentRouterService();
  private readonly skillLoader = new DynamicSkillLoaderService();
  private readonly toolLoader = new DynamicToolLoaderService();
  public readonly budgetManager = new ContextBudgetManagerService();
  public readonly cacheAnalytics = new PromptCacheAnalyticsService();
  private readonly turnDiscoveryCache = new Map<
    string,
    {
      expiresAt: number;
      skills: DiscoveredSkillsBundle;
      tools: DiscoveredToolCatalog;
    }
  >();

  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly toolExecutor: ToolExecutor,
    retrievalOverride?: AutonomousRetrievalService,
    private readonly solarisBridge?: AgentSolarisBridgeService,
  ) {
    this.retrieval =
      retrievalOverride ?? companionRepo.autonomousMemory.retrieval;
  }

  public resolveAgentSkills(
    userId: string,
    agent: AgentProfile,
    plan?: ContextPlan,
  ): SkillItem[] {
    return buildSkillManifests(this.companionRepo, userId, agent, plan)
      .legacySkills;
  }

  public resolveSkillManifests(
    userId: string,
    agent: AgentProfile,
    plan?: ContextPlan,
  ): SkillManifest[] {
    return buildSkillManifests(this.companionRepo, userId, agent, plan)
      .manifests;
  }

  public resolveAgentToolDefinitions(
    userId: string,
    agent: AgentProfile,
    plan?: ContextPlan,
  ): ToolDefinition[] {
    return buildToolManifests(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
      plan,
    ).legacyTools;
  }

  public resolveToolManifests(
    userId: string,
    agent: AgentProfile,
    plan?: ContextPlan,
  ): ToolManifest[] {
    return buildToolManifests(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
      plan,
    ).manifests;
  }

  public async routeIntent(
    userId: string,
    agent: AgentProfile,
    userMessage: string,
    options?: {
      hasAttachments?: boolean;
      timeoutMs?: number;
      llmClassifier?: LlmIntentClassifier;
    },
  ): Promise<TaskPlan> {
    const skills = this.skillLoader.discoverAvailableSkills(
      this.companionRepo,
      userId,
      agent,
    );
    const tools = this.toolLoader.discoverCatalog(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
    );

    const plan = await this.intentRouter.route({
      userMessage,
      skillMetadata: skills.metadataList,
      toolCatalog: tools.catalog,
      hasAttachments: options?.hasAttachments,
      timeoutMs: options?.timeoutMs,
      llmClassifier: options?.llmClassifier,
    });

    // Cache discovered metadata briefly so immediate prepareContext(taskPlan) reuses it in a single pass
    this.turnDiscoveryCache.set(`${userId}:${agent.id}:${plan.planId}`, {
      expiresAt: Date.now() + 5000,
      skills,
      tools,
    });
    if (this.turnDiscoveryCache.size > 64) {
      const now = Date.now();
      for (const [k, entry] of this.turnDiscoveryCache.entries()) {
        if (entry.expiresAt <= now || this.turnDiscoveryCache.size > 64) {
          this.turnDiscoveryCache.delete(k);
        }
      }
    }

    return plan;
  }

  public prepareContext(
    userId: string,
    agent: AgentProfile,
    userMessage: string,
    options?: {
      conversationId?: string;
      incognito?: boolean;
      requestedModel?: unknown;
      requestedProvider?: unknown;
      memoryLimit?: number;
      candidateMemoryLimit?: number;
      maxCapsuleChars?: number;
      taskPlan?: TaskPlan;
      contextPlan?: Partial<ContextPlan>;
      history?: Array<{ content: string }>;
      attachments?: ChatAttachment[];
    },
  ): PreparedAgentContext {
    const derivedFromTask = options?.taskPlan
      ? taskPlanToContextPlan(options.taskPlan)
      : undefined;
    const contextPlan = createContextPlan(
      options?.taskPlan?.planId || `plan_${crypto.randomUUID().slice(0, 8)}`,
      {
        ...(derivedFromTask || {}),
        ...(options?.contextPlan || {}),
      },
    );

    const { provider, model } = resolveProviderAndModel(
      agent,
      options?.requestedModel,
      options?.requestedProvider,
    );

    const rules = this.companionRepo
      .listRules(userId, agent.id)
      .filter((r) => r.enabled);

    const turnCacheKey = options?.taskPlan
      ? `${userId}:${agent.id}:${options.taskPlan.planId}`
      : null;
    const cachedDiscovery = turnCacheKey
      ? this.turnDiscoveryCache.get(turnCacheKey)
      : undefined;
    if (turnCacheKey && cachedDiscovery) {
      this.turnDiscoveryCache.delete(turnCacheKey);
    }
    const validDiscovery =
      cachedDiscovery && cachedDiscovery.expiresAt > Date.now()
        ? cachedDiscovery
        : undefined;

    const skillLoad = this.skillLoader.loadSelectedSkills(
      this.companionRepo,
      userId,
      agent,
      contextPlan,
      validDiscovery?.skills,
    );
    const skillManifests = skillLoad.manifests;
    const skills = skillLoad.loadedSkills;

    const retentionEnabled =
      agent.behaviorPreferences?.memoryRetention !== false;

    const autonomousCapsule = contextPlan.includeMemoryCapsule
      ? this.retrieval.retrieve(userId, userMessage, {
          agentId: agent.id,
          conversationId: options?.conversationId,
          topK: options?.memoryLimit ?? 8,
          maxChars: options?.maxCapsuleChars ?? 1900,
          incognito: options?.incognito,
          memoryRetentionOverride: retentionEnabled,
          includeCoreFallback: true,
        })
      : null;

    const memoryCapsule =
      autonomousCapsule &&
      !autonomousCapsule.blockedByPolicy &&
      autonomousCapsule.compiledText
        ? toCompatCapsule(autonomousCapsule)
        : null;

    const memories: MemoryItem[] =
      !autonomousCapsule || autonomousCapsule.blockedByPolicy
        ? []
        : autonomousCapsule.scoredClaims.map((sc) => ({
            id: sc.claim.legacyMemoryId || sc.claim.id,
            category: mapDomainKindToLegacy(sc.topic?.domainKind),
            content: sc.claim.statement,
            confidence: sc.claim.confidence,
            lastRecalledAt: sc.claim.lastAccessedAt || undefined,
            createdAt: sc.claim.createdAt,
            agentId: sc.claim.learnedByAgentId || undefined,
          }));

    const candidateMemories: MemoryItem[] = [];

    const totalCapBudget = contextPlan.maxCapabilityTokens ?? 4096;
    const toolPlan: ContextPlan = {
      ...contextPlan,
      maxCapabilityTokens: Math.max(
        256,
        totalCapBudget - skillLoad.totalTokensEst,
      ),
    };

    const toolLoad = this.toolLoader.loadSelectedSchemas(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
      toolPlan,
      skillLoad.requiredTools,
      new Set(),
      validDiscovery?.tools,
    );
    const toolManifests = toolLoad.manifests;
    const tools = toolLoad.loadedTools;

    const capabilityTelemetry: CapabilityLoadTelemetry = {
      skillsAvailable: skillLoad.availableMetadata.length,
      skillsSelected:
        contextPlan.skillIds !== undefined
          ? contextPlan.skillIds.length
          : skillLoad.availableMetadata.length,
      skillsLoaded: skillManifests.length,
      toolsInCatalog: toolLoad.catalog.length,
      toolSchemasLoaded: tools.length,
      skillTokenBreakdown: skillManifests.map((m) => ({
        id: m.metadata.id,
        name: m.metadata.name,
        tokensEst: m.metadata.contentTokensEst,
        sections: m.loadedSections,
      })),
      toolSchemaTokenBreakdown: toolManifests.map((m) => ({
        name: m.catalog.canonicalName,
        tokensEst: m.schema.schemaTokensEst,
      })),
      totalCapabilityTokensEst:
        skillLoad.totalTokensEst + toolLoad.totalSchemaTokensEst,
      duplicateLoadCount:
        skillLoad.duplicateLoadCount + toolLoad.duplicateLoadCount,
      failedLoadCount: skillLoad.failedLoadCount + toolLoad.failedLoadCount,
      supplementalLoadCount: 0,
      missingCapabilities: [
        ...skillLoad.missingSkills,
        ...toolLoad.missingTools,
      ],
    };

    const layers = buildPromptLayers({
      agent,
      rules,
      plan: contextPlan,
    });

    const { systemPrompt, memoryText, toolsText, stabilityZones } =
      this.composeSystemPromptWithParts({
        agent,
        rules,
        skills,
        memories,
        memoryCapsule,
        tools,
        layers,
        includeToolTextSummary: contextPlan.includeToolTextSummary,
      });

    const costBreakdown = estimateContextCost({
      layers,
      skillManifests,
      memoryText,
      toolsText,
      toolManifests,
      history: options?.history,
      attachments: options?.attachments,
    });

    return {
      agent,
      provider,
      model,
      rules,
      skills,
      memories,
      candidateMemories,
      memoryCapsule,
      autonomousCapsule,
      tools,
      systemPrompt,
      ...(options?.taskPlan ? { taskPlan: options.taskPlan } : {}),
      contextPlan,
      layers,
      skillManifests,
      toolManifests,
      costBreakdown,
      capabilityTelemetry,
      stabilityZones,
    };
  }

  /**
   * Discovers and loads supplemental tool schemas mid-task when new needs emerge,
   * without reloading existing schemas or bypassing ToolExecutor security.
   */
  public discoverAndLoadSupplementalCapabilities(
    userId: string,
    agent: AgentProfile,
    query: string,
    prepared: PreparedAgentContext,
  ): PreparedAgentContext {
    const discovered = this.toolLoader.discoverCatalog(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
    );
    const alreadyLoaded = new Set(prepared.tools.map((t) => t.name));
    const newToolNames = this.toolLoader.discoverSupplementalToolNames(
      query,
      discovered.catalog,
      alreadyLoaded,
    );
    if (newToolNames.length === 0) {
      return prepared;
    }

    const deltaPlan: ContextPlan = {
      ...prepared.contextPlan,
      toolNames: newToolNames,
    };
    const deltaLoad = this.toolLoader.loadSelectedSchemas(
      this.companionRepo,
      this.toolExecutor,
      this.solarisBridge,
      userId,
      agent,
      deltaPlan,
      [],
      alreadyLoaded,
      discovered,
    );
    if (deltaLoad.loadedTools.length === 0) {
      return prepared;
    }

    const nextTools = [...prepared.tools, ...deltaLoad.loadedTools];
    const nextToolManifests = [
      ...prepared.toolManifests,
      ...deltaLoad.manifests,
    ];
    const nextTelemetry: CapabilityLoadTelemetry = {
      ...prepared.capabilityTelemetry,
      toolSchemasLoaded: nextTools.length,
      toolSchemaTokenBreakdown: [
        ...prepared.capabilityTelemetry.toolSchemaTokenBreakdown,
        ...deltaLoad.manifests.map((m) => ({
          name: m.catalog.canonicalName,
          tokensEst: m.schema.schemaTokensEst,
        })),
      ],
      totalCapabilityTokensEst:
        prepared.capabilityTelemetry.totalCapabilityTokensEst +
        deltaLoad.totalSchemaTokensEst,
      supplementalLoadCount:
        prepared.capabilityTelemetry.supplementalLoadCount +
        deltaLoad.loadedTools.length,
    };

    return {
      ...prepared,
      tools: nextTools,
      toolManifests: nextToolManifests,
      capabilityTelemetry: nextTelemetry,
    };
  }

  private composeSystemPromptWithParts(input: {
    agent: AgentProfile;
    rules: RuleItem[];
    skills: SkillItem[];
    memories: MemoryItem[];
    memoryCapsule?: MemoryCapsule | null;
    tools: ToolDefinition[];
    layers?: PromptLayerSpec[];
    includeToolTextSummary?: boolean;
  }): {
    systemPrompt: string;
    memoryText: string;
    toolsText: string;
    stabilityZones: ContextStabilityZones;
  } {
    const activeLayers =
      input.layers && input.layers.length > 0
        ? input.layers
        : buildPromptLayers({
            agent: input.agent,
            rules: input.rules,
            plan: createContextPlan("legacy_fallback"),
          });

    const stableParts: string[] = [];
    const capabilityParts: string[] = [];
    const dynamicParts: string[] = [];

    for (const layer of activeLayers) {
      if (!layer.enabled || !layer.content) continue;
      // Keep static agent_instructions inside stableParts for provider prefix caching;
      // place per-message toggled domain_instructions in capabilityParts so stablePrefixHash stays stable.
      if (layer.kind === "domain_instructions") {
        capabilityParts.push(layer.content);
      } else {
        stableParts.push(layer.content);
      }
    }

    if (input.skills.length > 0) {
      const skillsText = input.skills
        .map((s) => `- [${s.name}] ${s.content}`)
        .join("\n");
      capabilityParts.push(`Active Skills:\n${skillsText}`);
    }

    let toolsText = "";
    if (input.tools.length > 0 && input.includeToolTextSummary !== false) {
      const toolLines = input.tools
        .map((t) => {
          const paramNames = Object.keys(t.parameters || {});
          const paramsStr =
            paramNames.length > 0
              ? ` (Parameters: ${paramNames.join(", ")})`
              : "";
          return `- ${t.name}: ${t.description}${paramsStr}`;
        })
        .join("\n");

      toolsText = `Available Tools and Capabilities:\n${toolLines}\n\nInvoke tools only when clearly needed for the user's request or a meaningful desktop/avatar action; respond directly to simple greetings or everyday conversation without unnecessary tool round-trips. If the user memory vault context above already answers the user's question about their preferences/identity, answer directly without redundant memory_recall calls; if you do call memory_recall once and it returns exhausted/empty, do not repeat the call. When calling a tool, use the provided structured tool schemas rather than inventing tool output.`;
      capabilityParts.push(toolsText);
    }

    let memoryText = "";
    if (input.memoryCapsule && input.memoryCapsule.compiledText) {
      memoryText = `Relevant Context from user's local memory vault:\n${input.memoryCapsule.compiledText}`;
      dynamicParts.push(memoryText);
    } else if (input.memories.length > 0) {
      const memLines = input.memories
        .map((m) => `- (${m.category}) ${m.content}`)
        .join("\n");
      memoryText = `Relevant Context from user's local memory vault:\n${memLines}`;
      dynamicParts.push(memoryText);
    }

    const stableContext = stableParts.join("\n\n");
    const capabilityContext = capabilityParts.join("\n\n");
    const dynamicContext = dynamicParts.join("\n\n");
    const stablePrefixHash = crypto
      .createHash("sha256")
      .update(stableContext)
      .digest("hex")
      .slice(0, 16);

    return {
      systemPrompt: [stableContext, capabilityContext, dynamicContext]
        .filter(Boolean)
        .join("\n\n"),
      memoryText,
      toolsText,
      stabilityZones: {
        stableContext,
        capabilityContext,
        dynamicContext,
        stablePrefixHash,
      },
    };
  }

  public composeSystemPrompt(input: {
    agent: AgentProfile;
    rules: RuleItem[];
    skills: SkillItem[];
    memories: MemoryItem[];
    memoryCapsule?: MemoryCapsule | null;
    tools: ToolDefinition[];
    layers?: PromptLayerSpec[];
    includeToolTextSummary?: boolean;
  }): string {
    return this.composeSystemPromptWithParts(input).systemPrompt;
  }
}
