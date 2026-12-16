import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ContextManagementConfig,
  ContextSnapshotRecord,
  StructuredContextPayload,
} from "@vrm/platform-contracts";
import { estimateContextTokens } from "@vrm/shared";
import {
  ContextCompressorService,
  emptyStructuredContext,
} from "./context-compressor.service.js";
import type { ConversationExtractorService } from "./conversation-extractor.service.js";

interface SnapshotRow {
  id: string;
  user_id: string;
  conversation_id: string;
  version: number;
  strategy: "raw" | "structured" | "adaptive";
  config_hash: string;
  last_message_id: string | null;
  last_message_created_at: string | null;
  message_count: number;
  source_message_ids_json: string;
  structured_context_json: string;
  compressed_text: string;
  token_count: number;
  is_stale: number;
  created_at: string;
  updated_at: string;
}

function parseSnapshotRow(row: SnapshotRow): ContextSnapshotRecord | null {
  try {
    const structured = JSON.parse(
      row.structured_context_json,
    ) as StructuredContextPayload;
    const sourceMessageIds = JSON.parse(
      row.source_message_ids_json,
    ) as string[];
    if (
      !structured ||
      !Array.isArray(structured.goals) ||
      !Array.isArray(structured.decisions) ||
      !Array.isArray(structured.constraints) ||
      !Array.isArray(structured.facts) ||
      !Array.isArray(sourceMessageIds)
    ) {
      return null;
    }
    return {
      id: row.id,
      userId: row.user_id,
      conversationId: row.conversation_id,
      version: Number(row.version),
      strategy: row.strategy,
      configHash: row.config_hash,
      lastMessageId: row.last_message_id,
      lastMessageCreatedAt: row.last_message_created_at,
      messageCount: Number(row.message_count),
      sourceMessageIds,
      structuredContext: structured,
      compressedText: row.compressed_text,
      tokenCount: Number(row.token_count),
      isStale: Boolean(row.is_stale),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

/**
 * Persists versioned conversation context snapshots in SQLite, detects stale
 * snapshots, performs incremental updates, and recovers from corrupted entries.
 */
const MAX_SNAPSHOTS_PER_CONVERSATION = 10;

export class ContextSnapshotService {
  private tableExistsCached = false;

  constructor(private readonly db: DatabaseSync) {}

  private hasTable(): boolean {
    if (this.tableExistsCached) return true;
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_context_snapshots'",
      )
      .get();
    if (row) {
      this.tableExistsCached = true;
      return true;
    }
    return false;
  }

  public getLatestValidSnapshot(
    userId: string,
    conversationId: string,
  ): ContextSnapshotRecord | null {
    if (!this.hasTable()) return null;
    const rows = this.db
      .prepare(
        `SELECT * FROM conversation_context_snapshots
         WHERE user_id = ? AND conversation_id = ?
         ORDER BY version DESC
         LIMIT 5`,
      )
      .all(userId, conversationId) as unknown as SnapshotRow[];

    for (const row of rows) {
      const parsed = parseSnapshotRow(row);
      if (parsed) return parsed;
      // Mark corrupted row stale so future reads skip or rebuild cleanly
      this.db
        .prepare(
          `UPDATE conversation_context_snapshots SET is_stale = 1, updated_at = ? WHERE id = ?`,
        )
        .run(new Date().toISOString(), row.id);
    }
    return null;
  }

  public listSnapshots(
    userId: string,
    conversationId: string,
    limit = 10,
  ): ContextSnapshotRecord[] {
    if (!this.hasTable()) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM conversation_context_snapshots
         WHERE user_id = ? AND conversation_id = ?
         ORDER BY version DESC
         LIMIT ?`,
      )
      .all(
        userId,
        conversationId,
        Math.max(1, Math.min(50, limit)),
      ) as unknown as SnapshotRow[];
    return rows
      .map(parseSnapshotRow)
      .filter((r): r is ContextSnapshotRecord => r !== null);
  }

  public markConversationStale(userId: string, conversationId: string): void {
    if (!this.hasTable()) return;
    this.db
      .prepare(
        `UPDATE conversation_context_snapshots
         SET is_stale = 1, updated_at = ?
         WHERE user_id = ? AND conversation_id = ? AND is_stale = 0`,
      )
      .run(new Date().toISOString(), userId, conversationId);
  }

  public saveSnapshot(
    userId: string,
    conversationId: string,
    input: {
      strategy: ContextManagementConfig["compressionStrategy"];
      configHash: string;
      lastMessageId: string | null;
      lastMessageCreatedAt: string | null;
      messageCount: number;
      sourceMessageIds: string[];
      structuredContext: StructuredContextPayload;
      compressedText: string;
    },
  ): ContextSnapshotRecord {
    const maxRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(version), 0) AS max_ver
         FROM conversation_context_snapshots
         WHERE user_id = ? AND conversation_id = ?`,
      )
      .get(userId, conversationId) as { max_ver: number } | undefined;

    const nextVersion = Number(maxRow?.max_ver || 0) + 1;
    const id = `ctx_snap_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const tokenCount = estimateContextTokens(input.compressedText);

    this.db
      .prepare(
        `INSERT INTO conversation_context_snapshots (
          id, user_id, conversation_id, version, strategy, config_hash,
          last_message_id, last_message_created_at, message_count,
          source_message_ids_json, structured_context_json, compressed_text,
          token_count, is_stale, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        id,
        userId,
        conversationId,
        nextVersion,
        input.strategy,
        input.configHash,
        input.lastMessageId,
        input.lastMessageCreatedAt,
        input.messageCount,
        JSON.stringify([...new Set(input.sourceMessageIds)]),
        JSON.stringify(input.structuredContext),
        input.compressedText,
        tokenCount,
        now,
        now,
      );

    // Prune older snapshots beyond bounded retention window to prevent unbounded SQLite growth
    this.db
      .prepare(
        `DELETE FROM conversation_context_snapshots
         WHERE user_id = ? AND conversation_id = ? AND version <= ?`,
      )
      .run(
        userId,
        conversationId,
        nextVersion - MAX_SNAPSHOTS_PER_CONVERSATION,
      );

    return {
      id,
      userId,
      conversationId,
      version: nextVersion,
      strategy: input.strategy,
      configHash: input.configHash,
      lastMessageId: input.lastMessageId,
      lastMessageCreatedAt: input.lastMessageCreatedAt,
      messageCount: input.messageCount,
      sourceMessageIds: [...new Set(input.sourceMessageIds)],
      structuredContext: input.structuredContext,
      compressedText: input.compressedText,
      tokenCount,
      isStale: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  public getOrUpdateSnapshot(
    userId: string,
    conversationId: string,
    config: ContextManagementConfig,
    extractor: ConversationExtractorService,
    compressor: ContextCompressorService,
    forceRebuild = false,
  ): {
    snapshot: ContextSnapshotRecord;
    incrementalUsed: boolean;
    rebuilt: boolean;
  } {
    const configHash = compressor.computeConfigHash(config);
    const totalCount = extractor.countMessages(userId, conversationId);
    const latest = this.getLatestValidSnapshot(userId, conversationId);

    const canTryIncremental =
      !forceRebuild &&
      config.incrementalCompression &&
      config.compressionStrategy !== "raw" &&
      latest !== null &&
      !latest.isStale &&
      latest.configHash === configHash &&
      latest.lastMessageId !== null &&
      totalCount >= latest.messageCount;

    if (canTryIncremental && latest && latest.lastMessageId) {
      const inc = extractor.extractIncremental(
        userId,
        conversationId,
        latest.lastMessageId,
      );
      if (inc.validAnchor) {
        if (inc.messages.length === 0) {
          return { snapshot: latest, incrementalUsed: true, rebuilt: false };
        }
        const merged = compressor.compressMessages(
          inc.messages,
          config,
          latest.structuredContext,
        );
        const lastMsg = inc.messages[inc.messages.length - 1]!;
        const updated = this.saveSnapshot(userId, conversationId, {
          strategy: config.compressionStrategy,
          configHash,
          lastMessageId: lastMsg.id,
          lastMessageCreatedAt: lastMsg.createdAt,
          messageCount: totalCount,
          sourceMessageIds: [
            ...latest.sourceMessageIds,
            ...merged.sourceMessageIds,
          ],
          structuredContext: merged.structuredContext,
          compressedText: merged.compressedText,
        });
        return { snapshot: updated, incrementalUsed: true, rebuilt: false };
      }
      // Anchor was deleted/mutated -> mark stale and fall through to full rebuild
      this.markConversationStale(userId, conversationId);
    }

    const extracted = extractor.extractRecentSteps(
      userId,
      conversationId,
      config.conversationSteps,
    );
    if (extracted.length === 0) {
      const empty = this.saveSnapshot(userId, conversationId, {
        strategy: config.compressionStrategy,
        configHash,
        lastMessageId: null,
        lastMessageCreatedAt: null,
        messageCount: 0,
        sourceMessageIds: [],
        structuredContext: emptyStructuredContext(),
        compressedText: "",
      });
      return { snapshot: empty, incrementalUsed: false, rebuilt: true };
    }

    const compressed = compressor.compressMessages(extracted, config);
    const lastMsg = extracted[extracted.length - 1]!;
    const rebuiltSnap = this.saveSnapshot(userId, conversationId, {
      strategy: config.compressionStrategy,
      configHash,
      lastMessageId: lastMsg.id,
      lastMessageCreatedAt: lastMsg.createdAt,
      messageCount: totalCount,
      sourceMessageIds: compressed.sourceMessageIds,
      structuredContext: compressed.structuredContext,
      compressedText: compressed.compressedText,
    });
    return { snapshot: rebuiltSnap, incrementalUsed: false, rebuilt: true };
  }
}
