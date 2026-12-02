import type { DatabaseSync } from "node:sqlite";
import type { MemoryClaimDTO } from "@vrm/platform-contracts";
import {
  computeDeterministicEmbedding,
  DEFAULT_EMBEDDING_MODEL,
} from "../indexers.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";

export class LocalIndexWorker {
  public reconcileCount = 0;
  private failureInjector: ((claimId: string) => void) | null = null;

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

  private getClaimEmbeddingHash(
    userId: string,
    claimId: string,
  ): string | null {
    const row = this.db
      .prepare(
        `SELECT content_hash FROM memory_claim_embeddings
         WHERE user_id = ? AND claim_id = ?`,
      )
      .get(userId, claimId) as { content_hash?: string } | undefined;
    return row?.content_hash ?? null;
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
  }

  public removeClaimIndexes(userId: string, claimId: string): void {
    this.topicClaimRepo.deleteFtsEntry(claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);
  }

  public processPendingOutbox(
    userId?: string,
    limit: number = 200,
  ): { completed: number; failed: number } {
    const items = this.jobRepo.listUnresolvedIndexOutbox(userId, limit);
    let completed = 0;
    let failed = 0;
    const now = new Date().toISOString();

    for (const item of items) {
      try {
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
          const topic = this.topicClaimRepo.getTopicById(
            claim.userId,
            claim.topicId,
          );
          const topicLabel = topic?.label || "Memory";
          this.topicClaimRepo.upsertFtsEntry({
            claimId: claim.id,
            userId: claim.userId,
            topicLabel,
            statement: claim.statement,
            subjectSlot: claim.subjectSlot,
          });
          this.upsertClaimEmbedding(claim, topicLabel);
        }

        this.db
          .prepare(
            `UPDATE memory_claim_index_outbox
             SET status = 'completed', attempts = attempts + 1, last_error = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(now, item.id);
        completed += 1;
      } catch (err: any) {
        const msg = String(err?.message || "Local index update failed").slice(
          0,
          500,
        );
        this.db
          .prepare(
            `UPDATE memory_claim_index_outbox
             SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(msg, now, item.id);
        failed += 1;
      }
    }

    return { completed, failed };
  }

  /**
   * Replays unresolved outbox entries AND repairs missing/stale FTS5 + embedding records
   * directly from authoritative `memory_claims` + `memory_topics`.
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

    const activeClaims = userId
      ? this.topicClaimRepo.listClaims(userId, {
          lifecycleState: "active",
          limit: 5000,
        })
      : this.listAllActiveClaimsGlobal();

    for (const claim of activeClaims) {
      const existingHash = this.getClaimEmbeddingHash(claim.userId, claim.id);
      if (existingHash !== claim.normalizedHash) {
        try {
          const topic = this.topicClaimRepo.getTopicById(
            claim.userId,
            claim.topicId,
          );
          const topicLabel = topic?.label || "Memory";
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
    }

    return {
      processedOutbox: outboxRes.completed,
      rebuiltIndexes,
      failedCount,
    };
  }

  private listAllActiveClaimsGlobal(): MemoryClaimDTO[] {
    const users = this.db
      .prepare(
        "SELECT DISTINCT user_id FROM memory_claims WHERE lifecycle_state = 'active'",
      )
      .all() as Array<{ user_id: string }>;
    const all: MemoryClaimDTO[] = [];
    for (const u of users) {
      all.push(
        ...this.topicClaimRepo.listClaims(u.user_id, {
          lifecycleState: "active",
          limit: 5000,
        }),
      );
    }
    return all;
  }
}
