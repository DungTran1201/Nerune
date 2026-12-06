import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
} from "@vrm/platform-contracts";

export class ConversationRepository {
  constructor(private readonly db: DatabaseSync) {}

  private mapConversationRow(r: any): ConversationSummary {
    return {
      id: r.id,
      agentId: r.agent_id || undefined,
      title: r.title || "New Conversation",
      isPinned: Boolean(r.is_pinned),
      titleCustomized: Boolean(r.title_customized),
      messageCount: Number(r.message_count ?? 0),
      lastMessagePreview: r.last_message_preview || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  public listConversations(userId: string): ConversationSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count,
                (SELECT SUBSTR(m.content, 1, 90) FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM conversations c
         WHERE c.user_id = ?
         ORDER BY c.is_pinned DESC, c.updated_at DESC`,
      )
      .all(userId) as any[];

    return rows.map((r) => this.mapConversationRow(r));
  }

  public getConversationById(
    userId: string,
    conversationId: string,
  ): ConversationSummary | null {
    const row = this.db
      .prepare(
        `SELECT c.id, c.agent_id, c.title, c.is_pinned, c.title_customized, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS message_count,
                (SELECT SUBSTR(m.content, 1, 90) FROM chat_messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM conversations c
         WHERE c.user_id = ? AND c.id = ?`,
      )
      .get(userId, conversationId) as any;

    return row ? this.mapConversationRow(row) : null;
  }

  public createConversation(
    userId: string,
    input?: { agentId?: string; title?: string; isPinned?: boolean },
  ): ConversationSummary {
    const id = `conv_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const rawTitle = input?.title?.trim();
    const title = rawTitle || "New Conversation";
    const titleCustomized =
      Boolean(rawTitle) &&
      rawTitle !== "New Conversation" &&
      rawTitle !== "Default Conversation"
        ? 1
        : 0;
    const isPinned = input?.isPinned ? 1 : 0;

    this.db
      .prepare(
        `INSERT INTO conversations (id, user_id, agent_id, title, is_pinned, title_customized, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        input?.agentId || null,
        title,
        isPinned,
        titleCustomized,
        now,
        now,
      );

    return {
      id,
      agentId: input?.agentId || undefined,
      title,
      isPinned: Boolean(isPinned),
      titleCustomized: Boolean(titleCustomized),
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
  }

  public updateConversation(
    userId: string,
    conversationId: string,
    patch: { title?: string; isPinned?: boolean; agentId?: string },
  ): ConversationSummary | null {
    const existing = this.getConversationById(userId, conversationId);
    if (!existing) return null;

    const nextTitle =
      typeof patch.title === "string" && patch.title.trim()
        ? patch.title.trim().slice(0, 120)
        : existing.title;
    const nextTitleCustomized =
      typeof patch.title === "string" && patch.title.trim()
        ? 1
        : existing.titleCustomized
          ? 1
          : 0;
    const nextPinned =
      typeof patch.isPinned === "boolean"
        ? patch.isPinned
          ? 1
          : 0
        : existing.isPinned
          ? 1
          : 0;
    const nextAgentId =
      patch.agentId !== undefined
        ? patch.agentId || null
        : existing.agentId || null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, title_customized = ?, is_pinned = ?, agent_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(
        nextTitle,
        nextTitleCustomized,
        nextPinned,
        nextAgentId,
        now,
        conversationId,
        userId,
      );

    return this.getConversationById(userId, conversationId);
  }

  public autoTitleConversationIfDefault(
    userId: string,
    conversationId: string,
    title: string,
  ): void {
    const cleaned = title.trim().slice(0, 120);
    if (!cleaned) return;
    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?
         WHERE id = ? AND user_id = ? AND title_customized = 0 AND title IN ('Default Conversation', 'New Conversation')`,
      )
      .run(cleaned, conversationId, userId);
  }

  public deleteConversation(userId: string, conversationId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?")
      .run(conversationId, userId);
    return Number(res.changes || 0) > 0;
  }

  public getOrCreateDefaultConversation(
    userId: string,
    agentId?: string,
  ): { conversationId: string } {
    const row = this.db
      .prepare(
        "SELECT id FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1",
      )
      .get(userId) as { id: string } | undefined;

    if (row) {
      return { conversationId: row.id };
    }

    const created = this.createConversation(userId, {
      agentId,
      title: "New Conversation",
    });
    return { conversationId: created.id };
  }

  public listMessages(
    userId: string,
    conversationId?: string,
    limit: number = 50,
  ): ChatMessage[] {
    let sql =
      "SELECT id, conversation_id, role, content, status, agent_id, attachments_json, created_at FROM chat_messages WHERE user_id = ?";
    const params: any[] = [userId];

    if (conversationId) {
      sql += " AND conversation_id = ?";
      params.push(conversationId);
    }

    let rows: any[];
    if (limit > 0) {
      rows = this.db
        .prepare(`${sql} ORDER BY created_at DESC LIMIT ?`)
        .all(...params, limit) as any[];
      rows.reverse();
    } else {
      rows = this.db
        .prepare(`${sql} ORDER BY created_at ASC`)
        .all(...params) as any[];
    }

    return rows.map((r) => {
      let attachments: ChatAttachment[] | undefined;
      if (typeof r.attachments_json === "string" && r.attachments_json.trim()) {
        try {
          const parsed = JSON.parse(r.attachments_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            attachments = parsed;
          }
        } catch {
          // Ignore malformed attachments JSON
        }
      }
      return {
        id: r.id,
        conversationId: r.conversation_id || undefined,
        role: r.role,
        content: r.content,
        status: r.status,
        agentId: r.agent_id || undefined,
        attachments,
        timestamp: r.created_at,
      };
    });
  }

  public addMessage(
    userId: string,
    conversationId: string,
    message: {
      role: ChatMessage["role"];
      content: string;
      agentId?: string;
      status?: ChatMessage["status"];
      attachments?: ChatAttachment[];
      id?: string;
      timestamp?: string;
    },
  ): ChatMessage {
    const id = message.id || `msg_${crypto.randomUUID()}`;
    const now = message.timestamp || new Date().toISOString();
    const persistedAttachments = message.attachments?.map((att) => ({
      ...att,
      dataBase64:
        att.dataBase64 && att.dataBase64.length <= 750_000
          ? att.dataBase64
          : undefined,
    }));
    const attachmentsJson =
      persistedAttachments && persistedAttachments.length > 0
        ? JSON.stringify(persistedAttachments)
        : null;

    this.db
      .prepare(
        `INSERT INTO chat_messages (id, conversation_id, user_id, agent_id, role, content, status, attachments_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        conversationId,
        userId,
        message.agentId || null,
        message.role,
        message.content,
        message.status || "complete",
        attachmentsJson,
        now,
      );

    this.db
      .prepare(
        "UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?",
      )
      .run(now, conversationId, userId);

    return {
      id,
      conversationId,
      role: message.role,
      content: message.content,
      status: message.status || "complete",
      agentId: message.agentId,
      attachments: message.attachments,
      timestamp: now,
    };
  }

  public clearMessages(userId: string, conversationId?: string): void {
    if (conversationId) {
      this.db
        .prepare(
          "DELETE FROM chat_messages WHERE user_id = ? AND conversation_id = ?",
        )
        .run(userId, conversationId);
    } else {
      this.db
        .prepare("DELETE FROM chat_messages WHERE user_id = ?")
        .run(userId);
    }
  }
}
