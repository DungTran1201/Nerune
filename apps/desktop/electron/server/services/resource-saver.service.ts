import type {
  ChatAttachment,
  MemoryItem,
  ModelParameters,
  ResourceSaverConfig,
  ResourceSaverProfile,
} from "@vrm/platform-contracts";
import { sanitizeResourceSaverConfig } from "@vrm/shared";
import type { ChatCompletionMessage } from "../provider-adapters.js";

export interface ResourceOptimizationInput {
  config: ResourceSaverConfig;
  history: ChatCompletionMessage[];
  memories: MemoryItem[];
  candidateMemories: MemoryItem[];
  attachments: ChatAttachment[];
  parameters: ModelParameters;
}

export interface ResourceOptimizationResult {
  applied: boolean;
  mode: ResourceSaverProfile;
  history: ChatCompletionMessage[];
  memories: MemoryItem[];
  candidateMemories: MemoryItem[];
  attachments: ChatAttachment[];
  parameters: ModelParameters;
  savedTokensEst: number;
  turnsTrimmed: number;
  memoriesTrimmed: number;
  attachmentsCompacted: number;
}

export interface LocalUnloadTracker {
  localModelsUnloaded: number;
  estimatedRamSavedMb: number;
}

const COMPACT_TEXT_ATTACHMENT_CHARS = 2400;
const COMPACT_URL_EXCERPT_CHARS = 900;

function estimateTokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.ceil(chars / 4));
}

function estimateMessagesChars(messages: ChatCompletionMessage[]): number {
  return messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
}

function estimateMemoriesChars(items: MemoryItem[]): number {
  return items.reduce((sum, m) => sum + (m.content?.length || 0), 0);
}

/**
 * Applies deterministic Cloud + Local resource-saving policies (history windowing,
 * memory item budgeting, output/context clamping, attachment compaction) and tracks
 * local GGUF RAM reclamation.
 */
export class ResourceSaverService {
  private readonly userStats = new Map<
    string,
    {
      turnsTrimmedCount: number;
      localModelsUnloaded: number;
      estimatedRamSavedMb: number;
    }
  >();

  private getOrCreateStats(userId: string) {
    let entry = this.userStats.get(userId);
    if (!entry) {
      entry = {
        turnsTrimmedCount: 0,
        localModelsUnloaded: 0,
        estimatedRamSavedMb: 0,
      };
      this.userStats.set(userId, entry);
    }
    return entry;
  }

  public optimizeChatContext(
    input: ResourceOptimizationInput,
    userId?: string,
  ): ResourceOptimizationResult {
    const cfg = sanitizeResourceSaverConfig(input.config);
    if (!cfg.enabled || cfg.profile === "off") {
      return {
        applied: false,
        mode: "off",
        history: input.history,
        memories: input.memories,
        candidateMemories: input.candidateMemories,
        attachments: input.attachments,
        parameters: { ...input.parameters },
        savedTokensEst: 0,
        turnsTrimmed: 0,
        memoriesTrimmed: 0,
        attachmentsCompacted: 0,
      };
    }

    let savedChars = 0;

    // 1. Trim older conversation turns beyond maxHistoryTurns
    const trimmedHistory =
      input.history.length > cfg.maxHistoryTurns
        ? input.history.slice(-cfg.maxHistoryTurns)
        : input.history;
    const turnsTrimmed = Math.max(
      0,
      input.history.length - trimmedHistory.length,
    );
    if (turnsTrimmed > 0) {
      const dropped = input.history.slice(0, turnsTrimmed);
      savedChars += estimateMessagesChars(dropped);
    }

    // 2. Budget retrieved memories + candidate memories
    const trimmedMemories =
      input.memories.length > cfg.maxMemoryItems
        ? input.memories.slice(0, cfg.maxMemoryItems)
        : input.memories;
    const trimmedCandidates =
      input.candidateMemories.length > cfg.maxMemoryItems
        ? input.candidateMemories.slice(0, cfg.maxMemoryItems)
        : input.candidateMemories;

    const memoriesTrimmed =
      Math.max(0, input.memories.length - trimmedMemories.length) +
      Math.max(0, input.candidateMemories.length - trimmedCandidates.length);
    if (input.memories.length > trimmedMemories.length) {
      savedChars += estimateMemoriesChars(
        input.memories.slice(cfg.maxMemoryItems),
      );
    }
    if (input.candidateMemories.length > trimmedCandidates.length) {
      savedChars += estimateMemoriesChars(
        input.candidateMemories.slice(cfg.maxMemoryItems),
      );
    }

    // 3. Compact large inline text attachments / URL excerpts if enabled
    let attachmentsCompacted = 0;
    const nextAttachments = cfg.compactAttachments
      ? input.attachments.map((att) => {
          if (
            att.kind === "text" &&
            typeof att.textContent === "string" &&
            att.textContent.length > COMPACT_TEXT_ATTACHMENT_CHARS
          ) {
            const clipped = att.textContent.slice(
              0,
              COMPACT_TEXT_ATTACHMENT_CHARS,
            );
            savedChars += att.textContent.length - clipped.length;
            attachmentsCompacted++;
            return {
              ...att,
              textContent: `${clipped}\n...[compacted by Resource Saver]`,
            };
          }
          if (
            att.kind === "url" &&
            typeof att.excerpt === "string" &&
            att.excerpt.length > COMPACT_URL_EXCERPT_CHARS
          ) {
            const clipped = att.excerpt.slice(0, COMPACT_URL_EXCERPT_CHARS);
            savedChars += att.excerpt.length - clipped.length;
            attachmentsCompacted++;
            return {
              ...att,
              excerpt: `${clipped}...`,
            };
          }
          return att;
        })
      : input.attachments;

    // 4. Clamp output token ceiling and context window length
    const nextMaxTokens = Math.min(
      input.parameters.maxTokens,
      cfg.maxOutputTokensCap,
    );
    const baseCtx = input.parameters.contextLength ?? cfg.maxContextLengthCap;
    const nextContextLength = Math.min(baseCtx, cfg.maxContextLengthCap);
    const paramsClamped =
      nextMaxTokens < input.parameters.maxTokens ||
      (input.parameters.contextLength !== undefined &&
        nextContextLength < input.parameters.contextLength);

    const savedTokensEst = estimateTokensFromChars(savedChars);
    const applied =
      turnsTrimmed > 0 ||
      memoriesTrimmed > 0 ||
      attachmentsCompacted > 0 ||
      paramsClamped;

    if (userId && turnsTrimmed > 0) {
      this.getOrCreateStats(userId).turnsTrimmedCount += turnsTrimmed;
    }

    return {
      applied,
      mode: cfg.profile,
      history: trimmedHistory,
      memories: trimmedMemories,
      candidateMemories: trimmedCandidates,
      attachments: nextAttachments,
      parameters: {
        ...input.parameters,
        maxTokens: nextMaxTokens,
        contextLength: nextContextLength,
      },
      savedTokensEst,
      turnsTrimmed,
      memoriesTrimmed,
      attachmentsCompacted,
    };
  }

  public recordLocalModelUnload(
    userId: string,
    unloadedCount: number,
    estimatedRamSavedMb = 0,
  ): void {
    if (unloadedCount <= 0) return;
    const entry = this.getOrCreateStats(userId);
    entry.localModelsUnloaded += unloadedCount;
    entry.estimatedRamSavedMb += Math.max(0, Math.round(estimatedRamSavedMb));
  }

  public getRuntimeStats(userId: string): {
    turnsTrimmedCount: number;
    localModelsUnloaded: number;
    estimatedRamSavedMb: number;
  } {
    const entry = this.userStats.get(userId);
    return entry
      ? { ...entry }
      : {
          turnsTrimmedCount: 0,
          localModelsUnloaded: 0,
          estimatedRamSavedMb: 0,
        };
  }
}
