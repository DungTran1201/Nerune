import type {
  AgentProfile,
  AIProviderId,
  MemoryCapsule,
  MemoryItem,
  RuleItem,
  SkillItem,
  ToolDefinition,
  ToolItem,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import { HybridMemoryRetrievalService } from "../memory/retrieval.service.js";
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
    requestedProviderRaw === "anthropic"
  ) {
    return { provider: requestedProviderRaw, model };
  }

  let provider: AIProviderId = agent.preferredProvider;
  if (typeof requestedModelRaw === "string" && requestedModelRaw.trim()) {
    if (model.startsWith("gemini")) {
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

function mapNeuronCategoryToLegacy(cat: string): MemoryItem["category"] {
  if (
    cat === "preference" ||
    cat === "fact" ||
    cat === "habit" ||
    cat === "interaction"
  ) {
    return cat;
  }
  return "fact";
}

/**
 * Builds deterministic multi-layer system prompts and compiles provider-independent
 * Neural Memory Graph capsules (`F-MEM-03`, `F-MEM-04`, `F-MEM-06`).
 */
export class ContextComposerService {
  private readonly hybridRetrieval: HybridMemoryRetrievalService;

  constructor(
    private readonly companionRepo: CompanionRepository,
    private readonly toolExecutor: ToolExecutor,
  ) {
    this.hybridRetrieval = new HybridMemoryRetrievalService(
      companionRepo.neuralMemory,
    );
  }

  public prepareContext(
    userId: string,
    agent: AgentProfile,
    userMessage: string,
    options?: {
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

    const memoryCapsule = retentionEnabled
      ? this.hybridRetrieval.retrieve(userId, userMessage, {
          agentId: agent.id,
          topK: options?.memoryLimit ?? 6,
          maxChars: options?.maxCapsuleChars ?? 1600,
        })
      : null;

    const memories: MemoryItem[] = retentionEnabled
      ? memoryCapsule && memoryCapsule.scoredNeurons.length > 0
        ? memoryCapsule.scoredNeurons.map((sn) => ({
            id: sn.neuron.legacyMemoryId || sn.neuron.id,
            category: mapNeuronCategoryToLegacy(sn.neuron.category),
            content: sn.neuron.content,
            confidence: sn.neuron.confidence,
            lastRecalledAt: sn.neuron.lastAccessedAt || undefined,
            createdAt: sn.neuron.createdAt,
            agentId: sn.neuron.agentId || undefined,
          }))
        : this.companionRepo.searchRelevantMemories(
            userId,
            userMessage,
            agent.id,
            options?.memoryLimit ?? 4,
          )
      : [];

    const candidateMemories = retentionEnabled
      ? this.companionRepo.listMemories(userId, {
          agentId: agent.id,
          limit: options?.candidateMemoryLimit ?? 50,
        })
      : [];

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
      tools,
      systemPrompt,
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
        `Available Tools and Capabilities:\n${toolsText}\n\nInvoke tools only when clearly needed for the user's request or a meaningful desktop/avatar action; respond directly to simple greetings or everyday conversation without unnecessary tool round-trips. When calling a tool, use the provided structured tool schemas rather than inventing tool output.`,
      );
    }

    return sections.join("\n\n");
  }
}
