import type { DatabaseSync } from "node:sqlite";
import type { MemoryClaimDTO } from "@vrm/platform-contracts";
import { withImmediateTx } from "../../db-tx.js";
import {
  computeDeterministicEmbedding,
  DEFAULT_EMBEDDING_MODEL,
} from "../indexers.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";

const RECONCILE_BATCH_SIZE = 250;

export class LocalIndexWorker {
  public reconcileCount = 0;
  private failureInjector: ((claimId: string) => void) | null = null;
  private onClaimIndexChanged: ((claimId: string) => void) | null = null;
  private onTopicTreeChanged: ((userId: string) => void) | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly jobRepo: LearningJobRepository,
  ) {}

  public setFailureInjectorForTesting(
    fn: ((claimId: string) => void) | null,
  ): void {
    this.failureInjector = fn;
  }

  public setIndexChangeListener(fn: ((claimId: string) => void) | null): void {
    this.onClaimIndexChanged = fn;
  }

  public setTopicTreeChangeListener(
    fn: ((userId: string) => void) | null,
  ): void {
    this.onTopicTreeChanged = fn;
  }

  private getClaimEmbeddingHashMap(userId: string): Map<string, string> {
    const rows = this.db
      .prepare(
        `SELECT claim_id, content_hash FROM memory_claim_embeddings WHERE user_id = ?`,
      )
      .all(userId) as Array<{ claim_id: string; content_hash: string }>;
    return new Map(rows.map((r) => [r.claim_id, r.content_hash]));
  }

  public upsertClaimEmbedding(claim: MemoryClaimDTO, topicLabel: string): void {
    this.failureInjector?.(claim.id);
    const vec = computeDeterministicEmbedding(
      [topicLabel, claim.statement, claim.subjectSlot || ""]
        .filter(Boolean)
        .join(" "),
    );
    this.db
      .prepare(
        `INSERT OR REPLACE INTO memory_claim_embeddings (
          claim_id, user_id, model_id, dimensions, embedding_json, content_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        claim.id,
        claim.userId,
        DEFAULT_EMBEDDING_MODEL,
        vec.length,
        JSON.stringify(vec),
        claim.normalizedHash,
        new Date().toISOString(),
      );
    this.onClaimIndexChanged?.(claim.id);
  }

  public removeClaimIndexes(userId: string, claimId: string): void {
    this.topicClaimRepo.deleteFtsEntry(claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);
    this.onClaimIndexChanged?.(claimId);
  }

  public processPendingOutbox(
    userId?: string,
    limit: number = 200,
  ): { completed: number; failed: number } {
    const items = this.jobRepo.listUnresolvedIndexOutbox(userId, limit);
    if (items.length === 0) {
      return { completed: 0, failed: 0 };
    }
    let completed = 0;
    let failed = 0;
    const now = new Date().toISOString();
    const markCompletedStmt = this.db.prepare(
      `UPDATE memory_claim_index_outbox
       SET status = 'completed', attempts = attempts + 1, last_error = NULL, updated_at = ?
       WHERE id = ?`,
    );
    const markFailedStmt = this.db.prepare(
      `UPDATE memory_claim_index_outbox
       SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ?
       WHERE id = ?`,
    );
    const topicLabelCache = new Map<string, string>();
    const rebuildUsers = new Set<string>();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const item of items) {
        this.db.exec("SAVEPOINT idx_item");
        try {
          if (item.action === "rebuild_all") {
            rebuildUsers.add(item.userId);
          } else {
            const claim = this.topicClaimRepo.getClaimById(
              item.userId,
              item.claimId,
            );
            if (
              item.action === "delete_index" ||
              !claim ||
              claim.lifecycleState !== "active"
            ) {
              this.removeClaimIndexes(item.userId, item.claimId);
            } else {
              let topicLabel = topicLabelCache.get(claim.topicId);
              if (topicLabel === undefined) {
                const topic = this.topicClaimRepo.getTopicById(
                  claim.userId,
                  claim.topicId,
                );
                topicLabel = topic?.label || "Memory";
                topicLabelCache.set(claim.topicId, topicLabel);
              }
              this.topicClaimRepo.upsertFtsEntry({
                claimId: claim.id,
                userId: claim.userId,
                topicLabel,
                statement: claim.statement,
                subjectSlot: claim.subjectSlot,
              });
              this.upsertClaimEmbedding(claim, topicLabel);
            }
          }

          this.db.exec("RELEASE SAVEPOINT idx_item");
          markCompletedStmt.run(now, item.id);
          completed += 1;
        } catch (err: any) {
          this.db.exec("ROLLBACK TO SAVEPOINT idx_item");
          this.db.exec("RELEASE SAVEPOINT idx_item");
          const msg = String(err?.message || "Local index update failed").slice(
            0,
            500,
          );
          markFailedStmt.run(msg, now, item.id);
          failed += 1;
        }
      }
      this.db.exec("COMMIT");
    } catch (outerErr) {
      this.db.exec("ROLLBACK");
      throw outerErr;
    }

    for (const targetUid of rebuildUsers) {
      this.reconcileUserBatched(targetUid);
    }

    return { completed, failed };
  }

  private reconcileUserBatched(targetUserId: string): {
    rebuiltIndexes: number;
    failedCount: number;
  } {
    let rebuiltIndexes = 0;
    let failedCount = 0;

    // Phase 2 Tree Maintenance: split overgrown branches (>64 active claims) and repair missing centroids
    const splitRes = this.topicClaimRepo.consolidateOvergrownTopics(
      targetUserId,
      6,
    );
    const allTopics = this.topicClaimRepo.listTopicsForTreeRouting(
      targetUserId,
      2500,
    );
    let refreshedTopics = 0;
    for (const t of allTopics) {
      if ((t.activeClaimCount ?? 0) === 0 || !t.centroidVec) {
        this.topicClaimRepo.refreshTopicTreeStats(targetUserId, t.id);
        refreshedTopics += 1;
      }
    }
    if (splitRes.splitTopics > 0 || refreshedTopics > 0) {
      this.onTopicTreeChanged?.(targetUserId);
    }

    const embeddingHashes = this.getClaimEmbeddingHashMap(targetUserId);
    const ftsClaimIds =
      this.topicClaimRepo.listIndexedFtsClaimIds(targetUserId);
    const topicLabelCache = new Map<string, string>(
      this.topicClaimRepo
        .listTopics(targetUserId, 2500)
        .map((t) => [t.id, t.label]),
    );

    let offset = 0;
    while (true) {
      const page = this.topicClaimRepo.listClaimsPage(targetUserId, {
        lifecycleState: "active",
        limit: RECONCILE_BATCH_SIZE,
        offset,
      });
      if (page.length === 0) break;

      const staleBatch = page.filter(
        (claim) =>
          embeddingHashes.get(claim.id) !== claim.normalizedHash ||
          !ftsClaimIds.has(claim.id),
      );

      if (staleBatch.length > 0) {
        withImmediateTx(this.db, () => {
          for (const claim of staleBatch) {
            try {
              const topicLabel = topicLabelCache.get(claim.topicId) || "Memory";
              this.topicClaimRepo.upsertFtsEntry({
                claimId: claim.id,
                userId: claim.userId,
                topicLabel,
                statement: claim.statement,
                subjectSlot: claim.subjectSlot,
              });
              this.upsertClaimEmbedding(claim, topicLabel);
              rebuiltIndexes += 1;
            } catch {
              failedCount += 1;
            }
          }
        });
      }

      if (page.length < RECONCILE_BATCH_SIZE) break;
      offset += RECONCILE_BATCH_SIZE;
    }

    return { rebuiltIndexes, failedCount };
  }

  /**
   * Replays unresolved outbox entries AND repairs missing/stale FTS5 + embedding records
   * directly from authoritative `memory_claims` + `memory_topics` in paginated batches.
   */
  public reconcile(userId?: string): {
    processedOutbox: number;
    rebuiltIndexes: number;
    failedCount: number;
  } {
    this.reconcileCount += 1;
    const outboxRes = this.processPendingOutbox(userId, 500);
    let rebuiltIndexes = 0;
    let failedCount = outboxRes.failed;

    const userIds = userId ? [userId] : this.listActiveUserIds();
    for (const uid of userIds) {
      const res = this.reconcileUserBatched(uid);
      rebuiltIndexes += res.rebuiltIndexes;
      failedCount += res.failedCount;
    }

    // Prune completed outbox rows older than 7 days to keep outbox table compact
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    try {
      this.jobRepo.purgeCompletedIndexOutbox(cutoff);
    } catch {
      // Non-fatal housekeeping
    }

    return {
      processedOutbox: outboxRes.completed,
      rebuiltIndexes,
      failedCount,
    };
  }

  /**
   * Asynchronous event-loop-friendly reconciliation that yields via `setImmediate`
   * between user/claim batches so Electron UI & HTTP requests stay responsive.
   */
  public async reconcileAsync(userId?: string): Promise<{
    processedOutbox: number;
    rebuiltIndexes: number;
    failedCount: number;
  }> {
    this.reconcileCount += 1;
    const outboxRes = this.processPendingOutbox(userId, 500);
    let rebuiltIndexes = 0;
    let failedCount = outboxRes.failed;

    const userIds = userId ? [userId] : this.listActiveUserIds();
    for (const uid of userIds) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      const res = this.reconcileUserBatched(uid);
      rebuiltIndexes += res.rebuiltIndexes;
      failedCount += res.failedCount;
    }

    return {
      processedOutbox: outboxRes.completed,
      rebuiltIndexes,
      failedCount,
    };
  }

  private listActiveUserIds(): string[] {
    const users = this.db
      .prepare(
        "SELECT DISTINCT user_id FROM memory_claims WHERE lifecycle_state = 'active'",
      )
      .all() as Array<{ user_id: string }>;
    return users.map((u) => u.user_id);
  }
}
