import type {
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
} from "@vrm/platform-contracts";
import type { StoreActionContext } from "./store-types.js";

/** Derives a compact conversation title from prompt text or first attachment. */
export function deriveLocalTitle(
  prompt: string,
  attachments: ChatAttachment[] = [],
  maxLength = 52,
): string {
  const cleaned = prompt.replace(/\s+/g, " ").trim();
  if (cleaned) {
    return cleaned.length <= maxLength
      ? cleaned
      : `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
  }
  if (attachments.length > 0) {
    const first = attachments[0]!;
    return attachments.length === 1
      ? first.name
      : `${first.name} (+${attachments.length - 1})`;
  }
  return "New Conversation";
}

/** Creates conversation CRUD, attachment queue, and URL attachment actions. */
export function createConversationActions(
  ctx: StoreActionContext,
  localConversationMessages: Map<string, ChatMessage[]>,
) {
  const { state, apiRequest } = ctx;

  function upsertConversationSummary(conv: ConversationSummary): void {
    const idx = state.conversations.findIndex((c) => c.id === conv.id);
    if (idx === -1) {
      state.conversations.unshift(conv);
    } else {
      state.conversations[idx] = { ...state.conversations[idx], ...conv };
    }
  }

  function toggleConversationSidebar(open?: boolean): void {
    state.conversationSidebarOpen =
      typeof open === "boolean" ? open : !state.conversationSidebarOpen;
  }

  async function createConversation(options?: {
    title?: string;
    isPinned?: boolean;
  }): Promise<ConversationSummary> {
    if (state.activeConversationId) {
      localConversationMessages.set(state.activeConversationId, [
        ...state.messages,
      ]);
    }
    const now = new Date().toISOString();
    let created: ConversationSummary = {
      id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      agentId: state.activeAgentId,
      title: options?.title?.trim() || "New Conversation",
      isPinned: Boolean(options?.isPinned),
      titleCustomized: Boolean(options?.title?.trim()),
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest("/api/v1/conversations", {
          method: "POST",
          body: JSON.stringify({
            agentId: state.activeAgentId,
            title: options?.title,
            isPinned: options?.isPinned,
          }),
        });
        if (res?.conversation) {
          created = res.conversation;
        }
      } catch {
        // Fallback to local thread if offline/test
      }
    }

    upsertConversationSummary(created);
    state.activeConversationId = created.id;
    state.messages = [];
    localConversationMessages.set(created.id, []);
    state.chatError = null;
    state.pendingToolConfirmations = [];
    return created;
  }

  async function selectConversation(conversationId: string): Promise<void> {
    if (!conversationId) return;
    if (state.activeConversationId) {
      localConversationMessages.set(state.activeConversationId, [
        ...state.messages,
      ]);
    }
    state.activeConversationId = conversationId;
    state.chatError = null;
    state.pendingToolConfirmations = [];

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/chat/messages?conversationId=${encodeURIComponent(conversationId)}`,
        );
        if (Array.isArray(res?.messages)) {
          state.messages = res.messages;
          localConversationMessages.set(conversationId, [...res.messages]);
          return;
        }
      } catch {
        // Fall through to local cache
      }
    }

    state.messages = [...(localConversationMessages.get(conversationId) || [])];
  }

  async function renameConversation(
    conversationId: string,
    title: string,
  ): Promise<void> {
    const clean = title.trim();
    if (!clean) return;
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (conv) {
      conv.title = clean;
      conv.titleCustomized = true;
      conv.updatedAt = new Date().toISOString();
    }

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ title: clean }),
          },
        );
        if (res?.conversation) {
          upsertConversationSummary(res.conversation);
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  async function togglePinConversation(conversationId: string): Promise<void> {
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const nextPinned = !conv.isPinned;
    conv.isPinned = nextPinned;
    conv.updatedAt = new Date().toISOString();

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ isPinned: nextPinned }),
          },
        );
        if (res?.conversation) {
          upsertConversationSummary(res.conversation);
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  async function deleteConversation(conversationId: string): Promise<void> {
    state.conversations = state.conversations.filter(
      (c) => c.id !== conversationId,
    );
    localConversationMessages.delete(conversationId);

    if (state.isAuthenticated && !state.isGuest) {
      await apiRequest(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
        { method: "DELETE" },
      ).catch(() => undefined);
    }

    if (state.activeConversationId === conversationId) {
      const next = state.conversations[0];
      if (next) {
        await selectConversation(next.id);
      } else {
        await createConversation();
      }
    }
  }

  function addChatAttachment(att: ChatAttachment): void {
    if (state.pendingAttachments.length >= 6) {
      state.chatError = "Maximum 6 attachments per message.";
      return;
    }
    state.pendingAttachments.push(att);
  }

  function removeChatAttachment(id: string): void {
    state.pendingAttachments = state.pendingAttachments.filter(
      (a) => a.id !== id,
    );
  }

  function clearChatAttachments(): void {
    state.pendingAttachments = [];
  }

  async function attachWebsiteUrl(rawUrl: string): Promise<ChatAttachment> {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      throw new Error("Website URL cannot be empty");
    }
    let normalized = trimmed;
    if (!/^https?:\/\//i.test(normalized)) {
      normalized = `https://${normalized}`;
    }

    if (state.isAuthenticated && !state.isGuest) {
      const res = await apiRequest("/api/v1/chat/fetch-url", {
        method: "POST",
        body: JSON.stringify({ url: normalized }),
      });
      if (res?.attachment) {
        addChatAttachment(res.attachment);
        return res.attachment;
      }
    }

    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only http:// and https:// URLs are supported");
    }
    const fallbackAtt: ChatAttachment = {
      id: `att_url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: "url",
      name: parsed.hostname,
      url: parsed.toString(),
      mimeType: "text/html",
    };
    addChatAttachment(fallbackAtt);
    return fallbackAtt;
  }

  return {
    upsertConversationSummary,
    toggleConversationSidebar,
    createConversation,
    selectConversation,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    addChatAttachment,
    removeChatAttachment,
    clearChatAttachments,
    attachWebsiteUrl,
  };
}
