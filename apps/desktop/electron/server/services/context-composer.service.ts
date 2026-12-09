import type {
  AgentProfile,
  AgentPromptPreviewResult,
  AIProviderId,
  AutonomousMemoryCapsuleDTO,
  MemoryCapsule,
  MemoryItem,
  RuleItem,
  SkillItem,
  ToolDefinition,
  ToolItem,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import type { AutonomousRetrievalService } from "../memory/engine/autonomous-retrieval.service.js";
import type { ToolExecutor } from "../tool-executor.js";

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
    if (model.startsWith("qwen3") || model.startsWith("local:")) {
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
 * Builds deterministic multi-layer system prompts and compiles provider-independent
 * Autonomous Memory capsules (`AMEM-08`, `ADR-0006`).
 */
export class ContextComposerService {
  private readonly retrieval: AutonomousRetrievalService;

  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly toolExecutor: ToolExecutor,
    retrievalOverride?: AutonomousRetrievalService,
  ) {
    this.retrieval =
      retrievalOverride ?? companionRepo.autonomousMemory.retrieval;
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
    },
  ): PreparedAgentContext {
    const { provider, model } = resolveProviderAndModel(
      agent,
      options?.requestedModel,
      options?.requestedProvider,
    );

    const rules = this.companionRepo
      .listRules(userId, agent.id)
      .filter((r) => r.enabled);

    const skills = this.companionRepo
      .listSkills(userId)
      .filter((s) => s.enabled && agent.associatedSkillIds.includes(s.id));

    const retentionEnabled =
      agent.behaviorPreferences?.memoryRetention !== false;

    const autonomousCapsule = this.retrieval.retrieve(userId, userMessage, {
      agentId: agent.id,
      conversationId: options?.conversationId,
      topK: options?.memoryLimit ?? 8,
      maxChars: options?.maxCapsuleChars ?? 1900,
      incognito: options?.incognito,
      memoryRetentionOverride: retentionEnabled,
      includeCoreFallback: true,
    });

    const memoryCapsule =
      !autonomousCapsule.blockedByPolicy && autonomousCapsule.compiledText
        ? toCompatCapsule(autonomousCapsule)
        : null;

    const memories: MemoryItem[] = autonomousCapsule.blockedByPolicy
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

    // AMEM-08 cleanup: never dump raw unranked memories into Python rank_and_compress
    const candidateMemories: MemoryItem[] = [];

    const tools = this.resolveAgentToolDefinitions(userId, agent);
    const systemPrompt = this.composeSystemPrompt({
      agent,
      rules,
      skills,
      memories,
      memoryCapsule,
      tools,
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
    };
  }

  /**
   * Composes an exact runtime-parity system prompt preview for an Agent Profile draft
   * without mutating SQLite or invoking memory retrieval.
   */
  public previewSystemPrompt(
    userId: string,
    agent: AgentProfile,
  ): AgentPromptPreviewResult {
    const rules = this.companionRepo
      .listRules(userId, agent.id)
      .filter((r) => r.enabled);
    const skills = this.companionRepo
      .listSkills(userId)
      .filter((s) => s.enabled && agent.associatedSkillIds.includes(s.id));
    const tools = this.resolveAgentToolDefinitions(userId, agent);

    const systemPrompt = this.composeSystemPrompt({
      agent,
      rules,
      skills,
      memories: [],
      memoryCapsule: null,
      tools,
    });

    return {
      systemPrompt,
      charCount: systemPrompt.length,
      tokenEstimate: Math.round(systemPrompt.length / 4),
      appliedRuleCount: rules.length,
      appliedSkillCount: skills.length,
      appliedToolCount: tools.length,
    };
  }

  public resolveAgentToolDefinitions(
    userId: string,
    agent: AgentProfile,
  ): ToolDefinition[] {
    if (!agent.associatedToolIds || agent.associatedToolIds.length === 0) {
      return [];
    }

    const userTools = this.companionRepo.listTools(userId);
    const activeTools = userTools.filter(
      (t) => t.enabled && agent.associatedToolIds.includes(t.id),
    );

    return activeTools.map((t: ToolItem) => {
      const enriched = this.toolExecutor.enrichToolItem(t);
      return {
        id: t.id,
        name: this.toolExecutor.getCanonicalToolName(t.name),
        description: t.description,
        category:
          t.category === "Presentation" ||
          t.category === "Context" ||
          t.category === "System"
            ? t.category
            : "General",
        permissionLevel: t.permissionLevel,
        requiresConfirmation: t.requiresConfirmation,
        parameters: enriched.parameters || {},
      };
    });
  }

  public composeSystemPrompt(input: {
    agent: AgentProfile;
    rules: RuleItem[];
    skills: SkillItem[];
    memories: MemoryItem[];
    memoryCapsule?: MemoryCapsule | null;
    tools: ToolDefinition[];
  }): string {
    const sections: string[] = [
      `You are ${input.agent.name}, an attentive personal desktop AI companion.`,
      `Personality: ${input.agent.personality}. Conversational Style: ${input.agent.conversationalStyle}.`,
      `Code Artifacts: When providing runnable HTML/CSS/JS or Python examples, output complete self-contained fenced Markdown code blocks (\`\`\`html or \`\`\`python) so the user can preview or compile them directly in the chat side pane. For 3D/Three.js HTML artifacts, ALWAYS use modern ES Modules (<script type="importmap"> with "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js" and "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/") and OrbitControls for smooth mouse rotate/zoom/pan—never use deprecated build/three.min.js; define every button onclick/keyboard handler you reference, read BufferGeometry vertices via attribute.getX/Y/Z(i) (never .x/.y/.z on Float32Array), never mutate MouseEvent properties, and handle window resize.`,
    ];

    if (input.agent.systemInstructions) {
      sections.push(`Instructions: ${input.agent.systemInstructions}`);
    }

    if (input.rules.length > 0) {
      const rulesText = input.rules
        .map((r) => `- [${r.name}] ${r.content}`)
        .join("\n");
      sections.push(`Operational Rules to obey:\n${rulesText}`);
    }

    if (input.skills.length > 0) {
      const skillsText = input.skills
        .map((s) => `- [${s.name}] ${s.content}`)
        .join("\n");
      sections.push(`Active Skills:\n${skillsText}`);
    }

    if (input.memoryCapsule && input.memoryCapsule.compiledText) {
      sections.push(
        `Relevant Context from user's local memory vault:\n${input.memoryCapsule.compiledText}`,
      );
    } else if (input.memories.length > 0) {
      const memoryText = input.memories
        .map((m) => `- (${m.category}) ${m.content}`)
        .join("\n");
      sections.push(
        `Relevant Context from user's local memory vault:\n${memoryText}`,
      );
    }

    if (input.tools.length > 0) {
      const toolsText = input.tools
        .map((t) => {
          const paramNames = Object.keys(t.parameters || {});
          const paramsStr =
            paramNames.length > 0
              ? ` (Parameters: ${paramNames.join(", ")})`
              : "";
          return `- ${t.name}: ${t.description}${paramsStr}`;
        })
        .join("\n");

      sections.push(
        `Available Tools and Capabilities:\n${toolsText}\n\nInvoke tools only when clearly needed for the user's request or a meaningful desktop/avatar action; respond directly to simple greetings or everyday conversation without unnecessary tool round-trips. If the user memory vault context above already answers the user's question about their preferences/identity, answer directly without redundant memory_recall calls; if you do call memory_recall once and it returns exhausted/empty, do not repeat the call. When calling a tool, use the provided structured tool schemas rather than inventing tool output.`,
      );
    }

    return sections.join("\n\n");
  }
}
