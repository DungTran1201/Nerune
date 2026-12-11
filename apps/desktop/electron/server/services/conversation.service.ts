import type {
  AgentProfile,
  AIProviderId,
  ChatAttachment,
  ChatMessage,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";

/**
 * Derives a readable, concise conversation title from the user's opening question or attachments.
 */
export function deriveConversationTitle(
  prompt: string,
  attachments: ChatAttachment[] = [],
  maxLength = 52,
): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (cleaned) {
    if (cleaned.length <= maxLength) {
      return cleaned;
    }
    return `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
  }

  if (attachments.length > 0) {
    const first = attachments[0]!;
    const label =
      attachments.length === 1
        ? first.name
        : `${first.name} (+${attachments.length - 1})`;
    return label.length <= maxLength
      ? label
      : `${label.slice(0, maxLength - 3).trimEnd()}...`;
  }

  return "New Conversation";
}

export class ConversationAgentMismatchError extends Error {
  public readonly code = "conversation_agent_mismatch";
  public readonly httpStatus = 409;
  constructor(message: string) {
    super(message);
    this.name = "ConversationAgentMismatchError";
  }
}

/**
 * Owns conversation lookup, agent binding enforcement, auto-titling, sliding history windows, and message persistence.
 */
export class ConversationService {
  constructor(private readonly companionRepo: CompanionRepository) {}

  public resolveConversationAndAgent(
    userId: string,
    requestedConversationId?: string,
    requestedAgentId?: string,
  ): { conversationId: string; agent: AgentProfile } | null {
    const cleanConvId = requestedConversationId?.trim();
    const cleanAgentId = requestedAgentId?.trim();

    if (cleanConvId) {
      const existing = this.companionRepo.getConversationById(
        userId,
        cleanConvId,
      );
      if (existing) {
        if (existing.agentId) {
          const boundAgent = this.companionRepo.getAgentById(
            userId,
            existing.agentId,
          );
          if (boundAgent) {
            if (cleanAgentId && cleanAgentId !== boundAgent.id) {
              throw new ConversationAgentMismatchError(
                `Conversation '${existing.id}' is bound to Agent '${boundAgent.name}'. Start a new conversation to chat with a different Agent.`,
              );
            }
            return { conversationId: existing.id, agent: boundAgent };
          }
        }
        const fallbackAgent = cleanAgentId
          ? this.companionRepo.getAgentById(userId, cleanAgentId)
          : this.companionRepo.getActiveAgent(userId);
        if (!fallbackAgent) return null;
        this.companionRepo.updateConversation(userId, existing.id, {
          agentId: fallbackAgent.id,
        });
        return { conversationId: existing.id, agent: fallbackAgent };
      }
    }

    const agent = cleanAgentId
      ? this.companionRepo.getAgentById(userId, cleanAgentId)
      : this.companionRepo.getActiveAgent(userId);
    if (!agent) return null;

    const convId = this.companionRepo.getOrCreateDefaultConversation(
      userId,
      agent.id,
    ).conversationId;
    return { conversationId: convId, agent };
  }

  public resolveConversationId(
    userId: string,
    agentId: string,
    requestedConversationId?: string,
  ): string {
    if (requestedConversationId && requestedConversationId.trim()) {
      const existing = this.companionRepo.getConversationById(
        userId,
        requestedConversationId.trim(),
      );
      if (existing) {
        return existing.id;
      }
    }
    return this.companionRepo.getOrCreateDefaultConversation(userId, agentId)
      .conversationId;
  }

  public recordUserMessage(
    userId: string,
    conversationId: string,
    agentId: string,
    content: string,
    attachments?: ChatAttachment[],
  ): ChatMessage {
    const msg = this.companionRepo.addMessage(userId, conversationId, {
      role: "user",
      content,
      agentId,
      status: "complete",
      attachments,
    });

    const conv = this.companionRepo.getConversationById(userId, conversationId);
    if (conv && !conv.titleCustomized) {
      const nextTitle = deriveConversationTitle(content, attachments);
      this.companionRepo.autoTitleConversationIfDefault(
        userId,
        conversationId,
        nextTitle,
      );
    }
    return msg;
  }

  public recordAssistantMessage(
    userId: string,
    conversationId: string,
    agentId: string,
    content: string,
    status: ChatMessage["status"] = "complete",
    tokenCount?: number,
  ): ChatMessage {
    return this.companionRepo.addMessage(userId, conversationId, {
      role: "assistant",
      content,
      agentId,
      status,
      tokenCount,
    });
  }

  public getHistoryWindow(
    userId: string,
    conversationId: string,
    limit = 12,
  ): Array<{
    role: "user" | "assistant" | "system";
    content: string;
    attachments?: ChatAttachment[];
  }> {
    return this.companionRepo
      .listMessages(userId, conversationId, limit)
      .map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.attachments && m.attachments.length > 0
          ? { attachments: m.attachments }
          : {}),
      }));
  }

  public syncAgentModelPreference(
    userId: string,
    agent: AgentProfile,
    model: string,
    provider: AIProviderId,
  ): void {
    if (
      model === agent.preferredModel &&
      provider === agent.preferredProvider
    ) {
      return;
    }
    try {
      this.companionRepo.updateAgent(userId, agent.id, {
        preferredModel: model,
        preferredProvider: provider,
      });
    } catch {
      // Non-critical persistence fallback
    }
  }
}
