import type {
  ChatAttachment,
  ContextManagementConfig,
  ContextManagementScope,
  ContextSnapshotItem,
  ContextTokenBreakdown,
  ContextTurnMetadata,
  MemoryCapsule,
  ToolDefinition,
} from "@vrm/platform-contracts";
import { estimateContextTokens } from "@vrm/shared";
import type { ContextCompressorService } from "./context-compressor.service.js";
import type { ContextSnapshotService } from "./context-snapshot.service.js";
import type {
  ConversationExtractorService,
  ExtractedMessage,
} from "./conversation-extractor.service.js";

export interface ContextAssemblyInput {
  userId: string;
  conversationId: string;
  config: ContextManagementConfig;
  activeSource: ContextManagementScope;
  baseSystemPrompt: string;
  tools: ToolDefinition[];
  memoryCapsule: MemoryCapsule | null;
  modelContextLimit?: number;
  excludeMessageId?: string;
}

export interface AssembledContextPackage {
  history: Array<{
    role: "user" | "assistant" | "system";
    content: string;
    attachments?: ChatAttachment[];
  }>;
  contextBlock: string | null;
  systemPrompt: string;
  sourceMessageIds: string[];
  metadata: ContextTurnMetadata;
}

const DEFAULT_MODEL_CONTEXT_LIMIT = 8192;
const ADAPTIVE_RECENT_TURNS = 4;

function toChatHistoryItem(msg: ExtractedMessage) {
  return {
    role: msg.role,
    content: msg.content,
    ...(msg.attachments && msg.attachments.length > 0
      ? { attachments: msg.attachments }
      : {}),
  };
}

function fitRawMessagesToBudget(
  messages: ExtractedMessage[],
  budgetTokens: number,
): { kept: ExtractedMessage[]; usedTokens: number; truncated: boolean } {
  const kept: ExtractedMessage[] = [];
  let usedTokens = 0;
  let truncated = false;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    const msgTokens = estimateContextTokens(msg.content) + 4;
    if (kept.length > 0 && usedTokens + msgTokens > budgetTokens) {
      truncated = true;
      break;
    }
    if (usedTokens + msgTokens > budgetTokens && kept.length === 0) {
      const maxChars = Math.max(80, budgetTokens * 3);
      kept.unshift({
        ...msg,
        content: msg.content.slice(0, maxChars),
      });
      usedTokens += budgetTokens;
      truncated = true;
      break;
    }
    kept.unshift(msg);
    usedTokens += msgTokens;
  }

  return { kept, usedTokens, truncated };
}

/**
 * Assembles the final context package (history + structured context block)
 * within the effective token budget, accounting for system prompt, tools,
 * and Graph Memory tokens without modifying Graph Memory Networks.
 */
export class ContextAssemblerService {
  constructor(
    private readonly extractor: ConversationExtractorService,
    private readonly compressor: ContextCompressorService,
    private readonly snapshots: ContextSnapshotService,
  ) {}

  public assembleForTurn(input: ContextAssemblyInput): AssembledContextPackage {
    const modelLimit = Math.max(
      1024,
      input.modelContextLimit || DEFAULT_MODEL_CONTEXT_LIMIT,
    );
    const graphMemoryTokens = input.memoryCapsule?.tokenEstimate ?? 0;
    const toolsTokens =
      input.tools.length > 0
        ? estimateContextTokens(
            input.tools
              .map(
                (t) =>
                  `${t.name}:${t.description}:${JSON.stringify(t.parameters || {})}`,
              )
              .join("\n"),
          )
        : 0;
    const systemPromptTokens = Math.max(
      0,
      estimateContextTokens(input.baseSystemPrompt) - graphMemoryTokens,
    );
    const reservedHeadroom = Math.min(1024, Math.floor(modelLimit * 0.15));
    const availableForContext = Math.max(
      256,
      modelLimit -
        systemPromptTokens -
        toolsTokens -
        graphMemoryTokens -
        reservedHeadroom,
    );
    const budgetAllocated = Math.min(
      input.config.tokenBudget,
      availableForContext,
    );

    const allExtracted = this.extractor.extractRecentSteps(
      input.userId,
      input.conversationId,
      input.config.conversationSteps,
    );
    const eligibleMessages = input.excludeMessageId
      ? allExtracted.filter((m) => m.id !== input.excludeMessageId)
      : allExtracted;

    if (input.config.compressionStrategy === "raw") {
      const fitted = fitRawMessagesToBudget(eligibleMessages, budgetAllocated);
      const tokenBreakdown: ContextTokenBreakdown = {
        systemPromptTokens,
        toolsTokens,
        graphMemoryTokens,
        contextTokens: fitted.usedTokens,
        totalInputTokens:
          systemPromptTokens +
          toolsTokens +
          graphMemoryTokens +
          fitted.usedTokens,
        modelContextLimit: modelLimit,
        budgetAllocated,
        budgetUsed: fitted.usedTokens,
        truncated: fitted.truncated,
      };
      return {
        history: fitted.kept.map(toChatHistoryItem),
        contextBlock: null,
        systemPrompt: input.baseSystemPrompt,
        sourceMessageIds: fitted.kept.map((m) => m.id),
        metadata: {
          enabled: true,
          strategy: "raw",
          source: input.activeSource,
          snapshotId: null,
          snapshotVersion: null,
          incrementalUsed: false,
          sourceMessageCount: fitted.kept.length,
          tokenBreakdown,
        },
      };
    }

    const { snapshot, incrementalUsed } = this.snapshots.getOrUpdateSnapshot(
      input.userId,
      input.conversationId,
      input.config,
      this.extractor,
      this.compressor,
    );

    const recentMessages =
      input.config.compressionStrategy === "adaptive"
        ? eligibleMessages.slice(-ADAPTIVE_RECENT_TURNS)
        : eligibleMessages.slice(-1);

    const recentBudget =
      input.config.compressionStrategy === "adaptive"
        ? Math.floor(budgetAllocated * 0.45)
        : Math.floor(budgetAllocated * 0.25);

    const fittedRecent = fitRawMessagesToBudget(recentMessages, recentBudget);
    const structuredBudget = Math.max(
      128,
      budgetAllocated - fittedRecent.usedTokens,
    );

    const prioritizedBlock = this.buildPrioritizedStructuredBlock(
      snapshot.structuredContext,
      input.config,
      structuredBudget,
    );

    const contextBlock = prioritizedBlock.text || null;
    const systemPrompt = contextBlock
      ? `${input.baseSystemPrompt}\n\n${contextBlock}`
      : input.baseSystemPrompt;

    const contextTokens = fittedRecent.usedTokens + prioritizedBlock.usedTokens;
    const tokenBreakdown: ContextTokenBreakdown = {
      systemPromptTokens,
      toolsTokens,
      graphMemoryTokens,
      contextTokens,
      totalInputTokens:
        systemPromptTokens + toolsTokens + graphMemoryTokens + contextTokens,
      modelContextLimit: modelLimit,
      budgetAllocated,
      budgetUsed: contextTokens,
      truncated: fittedRecent.truncated || prioritizedBlock.truncated,
    };

    return {
      history: fittedRecent.kept.map(toChatHistoryItem),
      contextBlock,
      systemPrompt,
      sourceMessageIds: snapshot.sourceMessageIds,
      metadata: {
        enabled: true,
        strategy: input.config.compressionStrategy,
        source: input.activeSource,
        snapshotId: snapshot.id,
        snapshotVersion: snapshot.version,
        incrementalUsed,
        sourceMessageCount: snapshot.sourceMessageIds.length,
        tokenBreakdown,
      },
    };
  }

  private buildPrioritizedStructuredBlock(
    structured: {
      goals: ContextSnapshotItem[];
      decisions: ContextSnapshotItem[];
      constraints: ContextSnapshotItem[];
      facts: ContextSnapshotItem[];
      summary: string;
    },
    config: ContextManagementConfig,
    budgetTokens: number,
  ): { text: string; usedTokens: number; truncated: boolean } {
    const header = "Compressed Conversation Context (preserve provenance):";
    let usedTokens = estimateContextTokens(header);
    let truncated = false;
    const lines: string[] = [header];

    const groups: Array<{
      label: string;
      enabled: boolean;
      items: ContextSnapshotItem[];
    }> = [
      {
        label: "Constraints",
        enabled: config.preserveConstraints,
        items: structured.constraints,
      },
      {
        label: "Goals",
        enabled: config.preserveGoals,
        items: structured.goals,
      },
      {
        label: "Decisions",
        enabled: config.preserveDecisions,
        items: structured.decisions,
      },
      {
        label: "Facts",
        enabled: config.preserveFacts,
        items: structured.facts,
      },
    ];

    for (const group of groups) {
      if (!group.enabled || group.items.length === 0) continue;
      const groupHeader = `[${group.label}]`;
      const headerTokens = estimateContextTokens(groupHeader);
      if (usedTokens + headerTokens > budgetTokens) {
        truncated = true;
        break;
      }
      lines.push(groupHeader);
      usedTokens += headerTokens;

      for (const item of group.items) {
        const line = `- ${item.text} [src:${item.sourceMessageIds.slice(0, 2).join(",")}]`;
        const lineTokens = estimateContextTokens(line);
        if (usedTokens + lineTokens > budgetTokens) {
          truncated = true;
          break;
        }
        lines.push(line);
        usedTokens += lineTokens;
      }
    }

    if (!truncated && structured.summary) {
      const summaryBlock = `[Summary]\n${structured.summary}`;
      const summaryTokens = estimateContextTokens(summaryBlock);
      if (usedTokens + summaryTokens <= budgetTokens) {
        lines.push(summaryBlock);
        usedTokens += summaryTokens;
      } else {
        truncated = true;
      }
    }

    if (lines.length === 1) {
      return { text: "", usedTokens: 0, truncated };
    }

    return { text: lines.join("\n"), usedTokens, truncated };
  }
}
