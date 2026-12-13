import type { DatabaseSync } from "node:sqlite";
import type { ChatAttachment } from "@vrm/platform-contracts";

export interface ExtractedMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: ChatAttachment[];
  createdAt: string;
  rowid: number;
}

interface RawMessageRow {
  rowid: number;
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  attachments_json: string | null;
  created_at: string;
}

function parseAttachments(raw: string | null): ChatAttachment[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0
      ? (parsed as ChatAttachment[])
      : undefined;
  } catch {
    return undefined;
  }
}

function mapRow(row: RawMessageRow): ExtractedMessage {
  const attachments = parseAttachments(row.attachments_json);
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    ...(attachments ? { attachments } : {}),
    createdAt: row.created_at,
    rowid: Number(row.rowid),
  };
}

/**
 * Extracts raw conversation steps from SQLite `chat_messages` without modifying
 * or deleting the original history. Supports both bounded window extraction
 * and incremental delta extraction after a known anchor message.
 */
export class ConversationExtractorService {
  constructor(private readonly db: DatabaseSync) {}

  public countMessages(userId: string, conversationId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM chat_messages
         WHERE user_id = ? AND conversation_id = ?`,
      )
      .get(userId, conversationId) as { cnt: number } | undefined;
    return Number(row?.cnt || 0);
  }

  public extractRecentSteps(
    userId: string,
    conversationId: string,
    steps: number,
  ): ExtractedMessage[] {
    const limit = Math.max(1, Math.min(200, Math.round(steps)));
    const rows = this.db
      .prepare(
        `SELECT rowid, id, role, content, attachments_json, created_at
         FROM chat_messages
         WHERE user_id = ? AND conversation_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(userId, conversationId, limit) as unknown as RawMessageRow[];

    return rows.reverse().map(mapRow);
  }

  public extractIncremental(
    userId: string,
    conversationId: string,
    anchorMessageId: string,
  ): { validAnchor: boolean; messages: ExtractedMessage[] } {
    const anchor = this.db
      .prepare(
        `SELECT rowid, created_at FROM chat_messages
         WHERE user_id = ? AND conversation_id = ? AND id = ?`,
      )
      .get(userId, conversationId, anchorMessageId) as
      { rowid: number; created_at: string } | undefined;

    if (!anchor) {
      return { validAnchor: false, messages: [] };
    }

    const rows = this.db
      .prepare(
        `SELECT rowid, id, role, content, attachments_json, created_at
         FROM chat_messages
         WHERE user_id = ? AND conversation_id = ?
           AND (created_at > ? OR (created_at = ? AND rowid > ?))
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(
        userId,
        conversationId,
        anchor.created_at,
        anchor.created_at,
        anchor.rowid,
      ) as unknown as RawMessageRow[];

    return {
      validAnchor: true,
      messages: rows.map(mapRow),
    };
  }
}
