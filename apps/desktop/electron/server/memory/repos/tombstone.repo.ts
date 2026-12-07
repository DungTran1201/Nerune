import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { MemoryTombstoneDTO } from "@vrm/platform-contracts";
import type { SqliteRow } from "../../db-tx.js";

function mapTombstoneRow(r: SqliteRow): MemoryTombstoneDTO {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    claimId: String(r.claim_id),
    topicCanonicalKey:
      typeof r.topic_canonical_key === "string" ? r.topic_canonical_key : null,
    contentSha256: String(r.content_sha256),
    reasonKind: r.reason_kind as MemoryTombstoneDTO["reasonKind"],
    hardDeletedAt: String(r.hard_deleted_at),
  };
}

export class TombstoneRepository {
  constructor(private readonly db: DatabaseSync) {}

  public recordTombstone(input: {
    userId: string;
    claimId: string;
    topicCanonicalKey?: string | null;
    contentSha256: string;
    reasonKind: MemoryTombstoneDTO["reasonKind"];
  }): MemoryTombstoneDTO {
    const now = new Date().toISOString();
    const id = `tmb_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO memory_tombstones (
          id, user_id, claim_id, topic_canonical_key, content_sha256, reason_kind, hard_deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.claimId,
        input.topicCanonicalKey ?? null,
        input.contentSha256,
        input.reasonKind,
        now,
      );

    const row = this.db
      .prepare(
        "SELECT * FROM memory_tombstones WHERE user_id = ? AND claim_id = ?",
      )
      .get(input.userId, input.claimId) as SqliteRow;
    return mapTombstoneRow(row);
  }

  public isTombstonedHash(userId: string, contentSha256: string): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 AS found FROM memory_tombstones WHERE user_id = ? AND content_sha256 = ? LIMIT 1",
      )
      .get(userId, contentSha256) as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  public isTombstonedClaimId(userId: string, claimId: string): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 AS found FROM memory_tombstones WHERE user_id = ? AND claim_id = ? LIMIT 1",
      )
      .get(userId, claimId) as { found?: number } | undefined;
    return Boolean(row?.found);
  }

  public listByUser(userId: string): MemoryTombstoneDTO[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_tombstones WHERE user_id = ? ORDER BY hard_deleted_at DESC",
      )
      .all(userId) as SqliteRow[];
    return rows.map(mapTombstoneRow);
  }
}
