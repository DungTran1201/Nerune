import type {
  AgentProfile,
  AIProviderId,
  ChatMessage,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";

/**
 * Owns conversation lookup, sliding history windows, and message persistence.
 */
export class ConversationService {
  constructor(private readonly companionRepo: CompanionRepository) {}

  public resolveConversationId(
    userId: string,
    agentId: string,
    requestedConversationId?: string,
  ): string {
    if (requestedConversationId && requestedConversationId.trim()) {
      return requestedConversationId.trim();
    }
    return this.companionRepo.getOrCreateDefaultConversation(userId, agentId)
      .conversationId;
  }

  public recordUserMessage(
    userId: string,
    conversationId: string,
    agentId: string,
    content: string,
  ): ChatMessage {
    return this.companionRepo.addMessage(userId, conversationId, {
      role: "user",
      content,
      agentId,
      status: "complete",
    });
  }

  public recordAssistantMessage(
    userId: string,
    conversationId: string,
    agentId: string,
    content: string,
    status: ChatMessage["status"] = "complete",
  ): ChatMessage {
    return this.companionRepo.addMessage(userId, conversationId, {
      role: "assistant",
      content,
      agentId,
      status,
    });
  }

  public getHistoryWindow(
    userId: string,
    conversationId: string,
    limit = 12,
  ): Array<{ role: "user" | "assistant" | "system"; content: string }> {
    return this.companionRepo
      .listMessages(userId, conversationId, limit)
      .map((m) => ({
        role: m.role,
        content: m.content,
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
