import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  WorkingMemoryEntryDTO,
  WorkingMemoryScopeKind,
} from "@vrm/platform-contracts";
import { computeContentHash, normalizeMemoryContent } from "../domain.js";

function mapWorkingRow(r: any): WorkingMemoryEntryDTO {
  return {
    id: r.id,
    userId: r.user_id,
    conversationId: r.conversation_id,
    agentId: r.agent_id ?? null,
    scopeKind: r.scope_kind as WorkingMemoryScopeKind,
    content: r.content,
    normalizedHash: r.normalized_hash,
    salienceScore: Number(r.salience_score),
    ttlExpiresAt: r.ttl_expires_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class WorkingMemoryRepository {
  constructor(private readonly db: DatabaseSync) {}

  public upsertEntry(input: {
    userId: string;
    conversationId: string;
    agentId?: string | null;
    scopeKind: WorkingMemoryScopeKind;
    content: string;
    salienceScore: number;
    ttlSeconds: number;
  }): WorkingMemoryEntryDTO {
    const clean = normalizeMemoryContent(input.content);
    const hash = computeContentHash(clean);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const clampedTtl = Math.max(
      60,
      Math.min(86400, Math.floor(input.ttlSeconds)),
    );
    const ttlExpiresAt = new Date(nowMs + clampedTtl * 1000).toISOString();
    const salience = Math.max(0, Math.min(1, input.salienceScore));

    const existing = this.db
      .prepare(
        `SELECT * FROM working_memory_entries
         WHERE user_id = ? AND conversation_id = ? AND normalized_hash = ?
         LIMIT 1`,
      )
      .get(input.userId, input.conversationId, hash) as any;

    if (existing) {
      this.db
        .prepare(
          `UPDATE working_memory_entries
           SET salience_score = ?, ttl_expires_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          Math.max(Number(existing.salience_score), salience),
          ttlExpiresAt,
          now,
          existing.id,
        );
      const row = this.db
        .prepare("SELECT * FROM working_memory_entries WHERE id = ?")
        .get(existing.id) as any;
      return mapWorkingRow(row);
    }

    const id = `wm_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO working_memory_entries (
          id, user_id, conversation_id, agent_id, scope_kind, content,
          normalized_hash, salience_score, ttl_expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.conversationId,
        input.agentId ?? null,
        input.scopeKind,
        clean,
        hash,
        salience,
        ttlExpiresAt,
        now,
        now,
      );

    const row = this.db
      .prepare("SELECT * FROM working_memory_entries WHERE id = ?")
      .get(id) as any;
    return mapWorkingRow(row);
  }

  public listActive(
    userId: string,
    conversationId?: string,
    nowIso: string = new Date().toISOString(),
    limit: number = 15,
  ): WorkingMemoryEntryDTO[] {
    const rows = conversationId
      ? (this.db
          .prepare(
            `SELECT * FROM working_memory_entries
             WHERE user_id = ? AND (conversation_id = ? OR scope_kind = 'task_24h')
               AND ttl_expires_at > ?
             ORDER BY salience_score DESC, updated_at DESC LIMIT ?`,
          )
          .all(userId, conversationId, nowIso, limit) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM working_memory_entries
             WHERE user_id = ? AND ttl_expires_at > ?
             ORDER BY salience_score DESC, updated_at DESC LIMIT ?`,
          )
          .all(userId, nowIso, limit) as any[]);
    return rows.map(mapWorkingRow);
  }

  public purgeExpired(nowIso: string = new Date().toISOString()): number {
    const info = this.db
      .prepare("DELETE FROM working_memory_entries WHERE ttl_expires_at <= ?")
      .run(nowIso);
    return Number(info.changes || 0);
  }

  public deleteByConversation(userId: string, conversationId: string): number {
    const info = this.db
      .prepare(
        "DELETE FROM working_memory_entries WHERE user_id = ? AND conversation_id = ?",
      )
      .run(userId, conversationId);
    return Number(info.changes || 0);
  }

  public deleteMatchingHash(userId: string, normalizedHash: string): number {
    const info = this.db
      .prepare(
        "DELETE FROM working_memory_entries WHERE user_id = ? AND normalized_hash = ?",
      )
      .run(userId, normalizedHash);
    return Number(info.changes || 0);
  }
}
