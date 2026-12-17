import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ForgetSourceResponseDTO,
  MemoryClaimDTO,
  MemoryClaimVersionDTO,
  MemoryEvidenceDTO,
  MemorySynapseDTO,
  MemoryTopicDTO,
  ProvenanceSource,
  VisibilityScope,
} from "@vrm/platform-contracts";
import { computeContentHash, MemoryDomainError } from "../domain.js";
import type { ClaimSynapseRepository } from "../repos/claim-synapse.repo.js";
import type { DocumentIngestionRepository } from "../repos/document-ingestion.repo.js";
import type { EvidenceVersionRepository } from "../repos/evidence-version.repo.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TombstoneRepository } from "../repos/tombstone.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";
import type { WorkingMemoryRepository } from "../repos/working-memory.repo.js";
import type { MemoryPolicyService } from "./memory-policy.service.js";

export interface VerifiedMemoryBundle {
  bundleVersion: "1.0";
  exportedAt: string;
  checksumSha256: string;
  payload: {
    userId: string;
    topics: MemoryTopicDTO[];
    claims: MemoryClaimDTO[];
    evidence: MemoryEvidenceDTO[];
    versions: MemoryClaimVersionDTO[];
    synapses: MemorySynapseDTO[];
  };
}

export class MemoryGovernanceService {
  private onTopicTreeChanged: ((userId: string) => void) | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly evVerRepo: EvidenceVersionRepository,
    private readonly synRepo: ClaimSynapseRepository,
    private readonly wmRepo: WorkingMemoryRepository,
    private readonly jobRepo: LearningJobRepository,
    private readonly tombRepo: TombstoneRepository,
    private readonly policyService: MemoryPolicyService,
    private readonly options: {
      isFileBacked?: boolean;
      docRepo?: DocumentIngestionRepository;
    } = {},
  ) {}

  public setTopicTreeChangeListener(
    fn: ((userId: string) => void) | null,
  ): void {
    this.onTopicTreeChanged = fn;
  }

  private getClaimOrThrow(userId: string, claimId: string): MemoryClaimDTO {
    const claim = this.topicClaimRepo.getClaimById(userId, claimId);
    if (!claim || claim.lifecycleState === "purged") {
      throw new MemoryDomainError(
        "claim_not_found",
        `Memory claim not found: ${claimId}`,
        404,
      );
    }
    return claim;
  }

  public submitFeedback(
    userId: string,
    claimId: string,
    input: { action: "corroborate" | "contest"; note?: string },
  ): MemoryClaimDTO {
    const claim = this.getClaimOrThrow(userId, claimId);
    if (claim.lifecycleState === "soft_forgotten") {
      throw new MemoryDomainError(
        "claim_soft_forgotten",
        "Cannot submit feedback on a soft-forgotten claim; restore it first.",
        409,
      );
    }

    const now = new Date().toISOString();
    const nextTrust =
      input.action === "corroborate" ? "corroborated" : "contested";
    const versions = this.evVerRepo.listVersionsByClaim(userId, claimId);
    const nextVersionNo =
      (versions.length > 0 ? versions[0]!.versionNumber : 1) + 1;
    const nextConfidence =
      input.action === "corroborate"
        ? Math.min(1, Math.max(claim.confidence, 0.92))
        : Math.max(0.2, Math.min(claim.confidence, 0.5));

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE memory_claims
           SET trust_state = ?, confidence = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(nextTrust, nextConfidence, now, userId, claimId);

      this.evVerRepo.appendEvidence({
        userId,
        claimId,
        provenanceSource: "user_direct",
        sourceKind: "observatory_feedback",
        actor: "user",
        stance: input.action === "corroborate" ? "supports" : "contradicts",
        excerpt: (
          input.note || `User ${input.action}d claim in Observatory`
        ).slice(0, 500),
        trustDelta: input.action === "corroborate" ? 0.3 : -0.3,
        capturedAt: now,
      });

      const evt = this.jobRepo.recordEvent({
        userId,
        eventType: input.action === "corroborate" ? "reinforced" : "contested",
        claimId,
        actorKind: "user_governance",
        provenanceSource: "user_direct",
        summary: `User ${input.action}d claim via Observatory feedback`,
      });

      this.evVerRepo.appendVersion({
        userId,
        claimId,
        versionNumber: nextVersionNo,
        statementSnapshot: claim.statement,
        trustStateSnapshot: nextTrust,
        lifecycleStateSnapshot: claim.lifecycleState,
        changeReason: `observatory_feedback:${input.action}`,
        learningEventId: evt.id,
        createdAt: now,
      });

      this.topicClaimRepo.refreshTopicTreeStats(userId, claim.topicId);

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);
    return this.getClaimOrThrow(userId, claimId);
  }

  public updateVisibility(
    userId: string,
    claimId: string,
    visibilityScope: VisibilityScope,
  ): MemoryClaimDTO {
    const claim = this.getClaimOrThrow(userId, claimId);
    if (
      visibilityScope !== "user_global" &&
      visibilityScope !== "agent_scoped" &&
      visibilityScope !== "user_private"
    ) {
      throw new MemoryDomainError(
        "invalid_visibility_scope",
        `Unsupported visibilityScope: ${visibilityScope}`,
        400,
      );
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE memory_claims SET visibility_scope = ?, updated_at = ? WHERE user_id = ? AND id = ?",
      )
      .run(visibilityScope, now, userId, claimId);

    this.jobRepo.recordEvent({
      userId,
      eventType: "consolidated",
      claimId,
      actorKind: "user_governance",
      provenanceSource: claim.provenanceSource,
      summary: `Updated visibility scope to ${visibilityScope}`,
    });

    return this.getClaimOrThrow(userId, claimId);
  }

  public softForget(
    userId: string,
    claimId: string,
    nowIso: string = new Date().toISOString(),
  ): MemoryClaimDTO {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.softForgetInsideTx(userId, claimId, nowIso);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    this.onTopicTreeChanged?.(userId);
    return this.getClaimOrThrow(userId, claimId);
  }

  private softForgetInsideTx(
    userId: string,
    claimId: string,
    nowIso: string = new Date().toISOString(),
  ): void {
    const claim = this.getClaimOrThrow(userId, claimId);
    if (
      claim.lifecycleState === "soft_forgotten" ||
      claim.lifecycleState === "purged"
    ) {
      return;
    }
    const profile = this.policyService.getGlobalProfile(userId);
    const retentionMs = profile.softForgetRetentionDays * 86_400_000;
    const purgeAfterAt = new Date(
      Date.parse(nowIso) + retentionMs,
    ).toISOString();
    const versions = this.evVerRepo.listVersionsByClaim(userId, claimId);
    const nextVersionNo =
      (versions.length > 0 ? versions[0]!.versionNumber : 1) + 1;

    this.db
      .prepare(
        `UPDATE memory_claims
         SET lifecycle_state = 'soft_forgotten',
             purge_after_at = ?,
             updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(purgeAfterAt, nowIso, userId, claimId);

    this.topicClaimRepo.deleteFtsEntry(claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);

    this.jobRepo.enqueueIndexOutbox({
      userId,
      claimId,
      action: "delete_index",
    });

    const evt = this.jobRepo.recordEvent({
      userId,
      eventType: "soft_forgot",
      claimId,
      actorKind: "user_governance",
      provenanceSource: "user_direct",
      summary: `Soft-forgotten claim scheduled for purge after ${purgeAfterAt}`,
    });

    this.evVerRepo.appendVersion({
      userId,
      claimId,
      versionNumber: nextVersionNo,
      statementSnapshot: claim.statement,
      trustStateSnapshot: claim.trustState,
      lifecycleStateSnapshot: "soft_forgotten",
      changeReason: "user_soft_forget",
      learningEventId: evt.id,
      createdAt: nowIso,
    });

    // Refresh branch summary/centroid/count from remaining active claims so soft-forgotten text leaves tree routing
    this.topicClaimRepo.refreshTopicTreeStats(userId, claim.topicId);
  }

  public restoreSoftForgotten(userId: string, claimId: string): MemoryClaimDTO {
    if (this.tombRepo.isTombstonedClaimId(userId, claimId)) {
      throw new MemoryDomainError(
        "claim_permanently_tombstoned",
        "Claim has already been permanently purged.",
        409,
      );
    }

    const claim = this.topicClaimRepo.getClaimById(userId, claimId);
    if (!claim || claim.lifecycleState === "purged") {
      throw new MemoryDomainError(
        "claim_not_found",
        `Memory claim not found or already purged: ${claimId}`,
        404,
      );
    }
    if (claim.lifecycleState !== "soft_forgotten") {
      return claim;
    }

    const topic = this.topicClaimRepo.getTopicById(userId, claim.topicId);
    const now = new Date().toISOString();
    const versions = this.evVerRepo.listVersionsByClaim(userId, claimId);
    const nextVersionNo =
      (versions.length > 0 ? versions[0]!.versionNumber : 1) + 1;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE memory_claims
           SET lifecycle_state = 'active',
               purge_after_at = NULL,
               updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(now, userId, claimId);

      this.topicClaimRepo.upsertFtsEntry({
        claimId,
        userId,
        topicLabel: topic?.label || "Memory",
        statement: claim.statement,
        subjectSlot: claim.subjectSlot,
      });

      this.jobRepo.enqueueIndexOutbox({
        userId,
        claimId,
        action: "upsert_index",
      });

      const evt = this.jobRepo.recordEvent({
        userId,
        eventType: "restored",
        claimId,
        actorKind: "user_governance",
        provenanceSource: "user_direct",
        summary: "Restored claim from Trash within grace window",
      });

      this.evVerRepo.appendVersion({
        userId,
        claimId,
        versionNumber: nextVersionNo,
        statementSnapshot: claim.statement,
        trustStateSnapshot: claim.trustState,
        lifecycleStateSnapshot: "active",
        changeReason: "user_restore_from_trash",
        learningEventId: evt.id,
        createdAt: now,
      });

      this.topicClaimRepo.refreshTopicTreeStats(userId, claim.topicId);

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);
    return this.getClaimOrThrow(userId, claimId);
  }

  /**
   * Executes an atomic multi-target Hard Forget leaving zero plaintext in SQLite
   * and recording a zero-plaintext SHA-256 tombstone.
   */
  public hardForget(
    userId: string,
    claimId: string,
    input: {
      confirmIrreversible: boolean;
      reasonKind?:
        "hard_forget" | "soft_forget_expired" | "conversational_forget";
      skipVacuum?: boolean;
    },
  ): { purged: boolean; tombstoneId: string } {
    if (!input.confirmIrreversible) {
      throw new MemoryDomainError(
        "hard_forget_confirmation_required",
        "Hard Forget requires confirmIrreversible=true.",
        400,
      );
    }

    let tombstoneId = "";
    this.db.exec("BEGIN IMMEDIATE");
    try {
      tombstoneId = this.hardForgetInsideTx(userId, claimId, {
        reasonKind: input.reasonKind ?? "hard_forget",
      });
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);

    if (!input.skipVacuum && this.shouldVacuumAndTruncateWal()) {
      try {
        this.db.exec("VACUUM;");
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        // Ignore checkpoint contention in concurrent tests
      }
    }

    return { purged: true, tombstoneId };
  }

  private hardForgetInsideTx(
    userId: string,
    claimId: string,
    input: {
      reasonKind:
        "hard_forget" | "soft_forget_expired" | "conversational_forget";
    },
  ): string {
    const claim = this.getClaimOrThrow(userId, claimId);
    const topic = this.topicClaimRepo.getTopicById(userId, claim.topicId);
    const reasonKind = input.reasonKind;

    const linkedEvRows = this.db
      .prepare(
        `SELECT DISTINCT conversation_id, message_id, chunk_id FROM memory_evidence
         WHERE user_id = ? AND claim_id = ?
           AND (message_id IS NOT NULL OR conversation_id IS NOT NULL OR chunk_id IS NOT NULL)`,
      )
      .all(userId, claimId) as Array<{
      conversation_id: string | null;
      message_id: string | null;
      chunk_id: string | null;
    }>;
    const linkedConvIds = new Set(
      linkedEvRows
        .map((r) => r.conversation_id)
        .filter((v): v is string => Boolean(v)),
    );
    const linkedMsgIds = Array.from(
      new Set(
        linkedEvRows
          .map((r) => r.message_id)
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const linkedChunkIds = Array.from(
      new Set(
        linkedEvRows
          .map((r) => r.chunk_id)
          .filter((v): v is string => Boolean(v)),
      ),
    );

    // 1-2. Versions & Evidence
    this.db
      .prepare(
        "DELETE FROM memory_claim_versions WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);
    this.db
      .prepare("DELETE FROM memory_evidence WHERE user_id = ? AND claim_id = ?")
      .run(userId, claimId);

    // 3. Incident Synapses
    this.db
      .prepare(
        `DELETE FROM memory_claim_synapses
         WHERE user_id = ? AND (source_claim_id = ? OR target_claim_id = ?)`,
      )
      .run(userId, claimId, claimId);

    // 4-6. FTS5, Embeddings & Index Outbox
    this.topicClaimRepo.deleteFtsEntry(claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_index_outbox WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);

    // 7. Working memory entries matching exact normalized hash, claim snippet, or linked conversation terms
    this.wmRepo.deleteMatchingHash(userId, claim.normalizedHash);
    const snippet = claim.statement.slice(0, 80);
    if (snippet.length >= 4) {
      this.db
        .prepare(
          "DELETE FROM working_memory_entries WHERE user_id = ? AND content LIKE ?",
        )
        .run(userId, `%${snippet}%`);
    }
    const claimTokens = claim.statement
      .toLowerCase()
      .split(/[^a-z0-9_\p{L}]+/u)
      .filter((t) => t.length >= 5);
    if (claimTokens.length > 0) {
      const wmRows = this.db
        .prepare(
          "SELECT id, conversation_id, content FROM working_memory_entries WHERE user_id = ?",
        )
        .all(userId) as Array<{
        id: string;
        conversation_id: string | null;
        content: string;
      }>;
      const delWm = this.db.prepare(
        "DELETE FROM working_memory_entries WHERE user_id = ? AND id = ?",
      );
      for (const row of wmRows) {
        const lower = row.content.toLowerCase();
        const inLinkedConv =
          Boolean(row.conversation_id) &&
          linkedConvIds.has(row.conversation_id!);
        const matched = claimTokens.some(
          (tok) =>
            (tok.length >= 10 && lower.includes(tok)) ||
            (inLinkedConv && lower.includes(tok)),
        );
        if (matched) {
          delWm.run(userId, row.id);
        }
      }
    }

    // 8. Redact learning event summaries referencing claim or snippet
    this.jobRepo.redactEventsForClaim(userId, claimId);
    if (snippet.length >= 4) {
      this.db
        .prepare(
          `UPDATE memory_learning_events
           SET summary = '[REDACTED_HARD_FORGET]', redacted_at = ?
           WHERE user_id = ? AND summary LIKE ?`,
        )
        .run(new Date().toISOString(), userId, `%${snippet}%`);
    }

    // 9. Cancel/redact queued and completed learning jobs referencing statement/claimId/messageId/chunkId
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memory_learning_jobs
         SET status = CASE WHEN status IN ('pending', 'failed_retry') THEN 'cancelled' ELSE status END,
             payload_json = '[REDACTED_HARD_FORGET]',
             last_error = NULL,
             updated_at = ?
         WHERE user_id = ?
           AND (payload_json LIKE ? OR payload_json LIKE ?)`,
      )
      .run(nowIso, userId, `%${claimId}%`, `%${snippet}%`);
    for (const msgId of linkedMsgIds) {
      this.db
        .prepare(
          `UPDATE memory_learning_jobs
           SET status = CASE WHEN status IN ('pending', 'failed_retry') THEN 'cancelled' ELSE status END,
               payload_json = '[REDACTED_HARD_FORGET]',
               last_error = NULL,
               updated_at = ?
           WHERE user_id = ? AND message_id = ?`,
        )
        .run(nowIso, userId, msgId);
    }
    for (const chunkId of linkedChunkIds) {
      this.db
        .prepare(
          `UPDATE memory_learning_jobs
           SET status = CASE WHEN status IN ('pending', 'failed_retry') THEN 'cancelled' ELSE status END,
               payload_json = '[REDACTED_HARD_FORGET]',
               last_error = NULL,
               updated_at = ?
           WHERE user_id = ? AND chunk_id = ?`,
        )
        .run(nowIso, userId, chunkId);
    }
    if (snippet.length >= 4) {
      this.db
        .prepare(
          `UPDATE memory_document_chunks
           SET excerpt_preview = '[REDACTED_HARD_FORGET]', updated_at = ?
           WHERE user_id = ? AND excerpt_preview LIKE ?`,
        )
        .run(nowIso, userId, `%${snippet}%`);
    }

    // Redact any audit_logs metadata mentioning claimId or snippet
    if (snippet.length >= 4) {
      this.db
        .prepare(
          `UPDATE audit_logs
           SET metadata = '{"redacted":"HARD_FORGET"}'
           WHERE user_id = ? AND (metadata LIKE ? OR metadata LIKE ?)`,
        )
        .run(userId, `%${claimId}%`, `%${snippet}%`);
    } else {
      this.db
        .prepare(
          `UPDATE audit_logs
           SET metadata = '{"redacted":"HARD_FORGET"}'
           WHERE user_id = ? AND metadata LIKE ?`,
        )
        .run(userId, `%${claimId}%`);
    }

    // 10. Delete authoritative Claim row
    this.db
      .prepare("DELETE FROM memory_claims WHERE user_id = ? AND id = ?")
      .run(userId, claimId);

    // 11. Recompute branch + ancestor summary/centroid strictly from remaining active claims (zero forgotten plaintext)
    // and prune orphan leaf/parent topics bottom-up
    this.topicClaimRepo.refreshTopicTreeStats(userId, claim.topicId);
    this.topicClaimRepo.pruneOrphanTopics(userId);

    // 12. Insert zero-plaintext Claim Tombstone + redacted audit event
    const tomb = this.tombRepo.recordTombstone({
      userId,
      claimId,
      topicCanonicalKey: topic?.canonicalKey ?? null,
      contentSha256: claim.normalizedHash,
      reasonKind,
    });

    this.jobRepo.recordEvent({
      userId,
      eventType: "hard_forgot",
      claimId,
      actorKind:
        reasonKind === "soft_forget_expired" ? "gc_worker" : "user_governance",
      provenanceSource: "user_direct",
      summary: "[REDACTED_HARD_FORGET]",
    });

    return tomb.id;
  }

  /**
   * BR-MEM-22 & BR-MEM-23: Soft or Hard Forgets a Source Document while preserving
   * any Claims that still have >= 1 independent active Evidence (e.g. user_direct or another document).
   */
  public forgetSourceDocument(
    userId: string,
    documentId: string,
    input: {
      mode: "soft" | "hard";
      confirmIrreversible?: boolean;
      nowIso?: string;
    },
  ): ForgetSourceResponseDTO {
    if (!this.options.docRepo) {
      throw new MemoryDomainError(
        "doc_repo_unavailable",
        "DocumentIngestionRepository is not configured.",
        500,
      );
    }
    if (input.mode === "hard" && !input.confirmIrreversible) {
      throw new MemoryDomainError(
        "hard_forget_confirmation_required",
        "Hard Forget Source requires confirmIrreversible=true.",
        400,
      );
    }

    const doc = this.options.docRepo.getDocumentById(userId, documentId);
    if (!doc || doc.status === "purged") {
      throw new MemoryDomainError(
        "source_document_not_found",
        `Source document not found: ${documentId}`,
        404,
      );
    }

    const nowIso = input.nowIso ?? new Date().toISOString();
    const linkedEv = this.evVerRepo.listEvidenceByDocument(userId, documentId);
    const affectedClaimIds = Array.from(
      new Set(linkedEv.map((e) => e.claimId)),
    );

    let preservedClaimsCount = 0;
    let purgedClaimsCount = 0;
    let sourceTombstoneId: string | undefined;

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.jobRepo.cancelAndRedactJobsForDocument(userId, documentId);

      if (input.mode === "soft") {
        const profile = this.policyService.getGlobalProfile(userId);
        const purgeAfterAt = new Date(
          Date.parse(nowIso) + profile.softForgetRetentionDays * 86_400_000,
        ).toISOString();
        this.options.docRepo.updateDocument(userId, documentId, {
          status: "soft_forgotten",
          purgeAfterAt,
        });

        // For each claim backed by this document, soft-forget only if no independent active evidence remains
        for (const cid of affectedClaimIds) {
          const claim = this.topicClaimRepo.getClaimById(userId, cid);
          if (!claim || claim.lifecycleState === "purged") continue;
          const remaining = this.countActiveIndependentEvidence(
            userId,
            cid,
            documentId,
          );
          if (remaining > 0) {
            preservedClaimsCount += 1;
          } else {
            this.softForgetInsideTx(userId, cid, nowIso);
          }
        }

        this.jobRepo.recordEvent({
          userId,
          eventType: "source_forgot",
          actorKind: "user_governance",
          provenanceSource: "user_direct",
          summary: `Soft-forgotten source document ${doc.displayName} (preserved=${preservedClaimsCount})`,
        });
      } else {
        // Hard Forget Source: delete evidence from this doc, check remaining independent evidence per claim
        this.evVerRepo.deleteEvidenceByDocument(userId, documentId);

        for (const cid of affectedClaimIds) {
          const claim = this.topicClaimRepo.getClaimById(userId, cid);
          if (!claim || claim.lifecycleState === "purged") continue;
          const remaining = this.evVerRepo.countRemainingEvidenceForClaim(
            userId,
            cid,
            documentId,
          );
          if (remaining.total > 0) {
            preservedClaimsCount += 1;
          } else {
            this.hardForgetInsideTx(userId, cid, {
              reasonKind: "hard_forget",
            });
            purgedClaimsCount += 1;
          }
        }

        // Delete chunks & authoritative source row so zero path/summary plaintext remains
        this.db
          .prepare(
            "DELETE FROM memory_document_chunks WHERE user_id = ? AND document_id = ?",
          )
          .run(userId, documentId);
        this.db
          .prepare(
            "DELETE FROM memory_learning_jobs WHERE user_id = ? AND document_id = ?",
          )
          .run(userId, documentId);
        this.db
          .prepare(
            "DELETE FROM memory_source_documents WHERE user_id = ? AND id = ?",
          )
          .run(userId, documentId);

        const st = this.options.docRepo.recordSourceTombstone({
          userId,
          documentId,
          contentSha256: doc.contentSha256,
          relativePath: doc.relativePath,
          reasonKind: "hard_forget_source",
        });
        sourceTombstoneId = st.id;

        this.jobRepo.recordEvent({
          userId,
          eventType: "source_forgot",
          actorKind: "user_governance",
          provenanceSource: "user_direct",
          summary: "[REDACTED_HARD_FORGET_SOURCE]",
        });
      }

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);

    if (input.mode === "hard" && this.shouldVacuumAndTruncateWal()) {
      try {
        this.db.exec("VACUUM;");
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        // Ignore checkpoint contention
      }
    }

    return {
      documentId,
      mode: input.mode,
      preservedClaimsCount,
      affectedClaimsCount: affectedClaimIds.length,
      purgedClaimsCount,
      ...(sourceTombstoneId ? { sourceTombstoneId } : {}),
    };
  }

  private countActiveIndependentEvidence(
    userId: string,
    claimId: string,
    excludedDocumentId: string,
  ): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM memory_evidence e
         LEFT JOIN memory_source_documents d ON d.id = e.document_id
         WHERE e.user_id = ? AND e.claim_id = ?
           AND (
             e.document_id IS NULL
             OR (e.document_id <> ? AND (d.status IS NULL OR d.status NOT IN ('soft_forgotten', 'purged')))
           )`,
      )
      .get(userId, claimId, excludedDocumentId) as { cnt?: number } | undefined;
    return Number(row?.cnt || 0);
  }

  private shouldVacuumAndTruncateWal(): boolean {
    if (typeof this.options.isFileBacked === "boolean") {
      return this.options.isFileBacked;
    }
    try {
      const dbs = this.db.prepare("PRAGMA database_list;").all() as Array<{
        name?: string;
        file?: string;
      }>;
      return dbs.some(
        (row) =>
          row.name === "main" &&
          typeof row.file === "string" &&
          row.file.length > 0,
      );
    } catch {
      return false;
    }
  }

  public purgeExpiredSoftForgotten(
    userId?: string,
    nowIso: string = new Date().toISOString(),
  ): number {
    const rows = userId
      ? (this.db
          .prepare(
            `SELECT id, user_id FROM memory_claims
             WHERE user_id = ? AND lifecycle_state = 'soft_forgotten'
               AND purge_after_at IS NOT NULL AND purge_after_at <= ?`,
          )
          .all(userId, nowIso) as Array<{ id: string; user_id: string }>)
      : (this.db
          .prepare(
            `SELECT id, user_id FROM memory_claims
             WHERE lifecycle_state = 'soft_forgotten'
               AND purge_after_at IS NOT NULL AND purge_after_at <= ?`,
          )
          .all(nowIso) as Array<{ id: string; user_id: string }>);

    let purged = 0;
    for (const r of rows) {
      this.hardForget(r.user_id, r.id, {
        confirmIrreversible: true,
        reasonKind: "soft_forget_expired",
        skipVacuum: true,
      });
      purged += 1;
    }
    if (purged > 0 && this.shouldVacuumAndTruncateWal()) {
      try {
        this.db.exec("VACUUM;");
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        // Ignore checkpoint contention in concurrent tests
      }
    }
    return purged;
  }

  /**
   * BR-MEM-08: Conversational Forget Guard.
   * Blocks untrusted inputs (tool_or_document, model_generated, inferred_unverified).
   */
  public handleConversationalForget(
    userId: string,
    input: {
      provenanceSource: ProvenanceSource;
      targetQuery: string;
      requestedMode?: "soft" | "hard";
    },
  ): {
    executed: boolean;
    blocked: boolean;
    reason?: string;
    affectedClaimIds: string[];
  } {
    if (input.provenanceSource !== "user_direct") {
      this.jobRepo.recordEvent({
        userId,
        eventType: "blocked_untrusted_forget",
        actorKind: "user_governance",
        provenanceSource: input.provenanceSource,
        summary: `Blocked conversational forget from untrusted provenance '${input.provenanceSource}'.`,
      });
      return {
        executed: false,
        blocked: true,
        reason: "conversational_forget_requires_user_direct",
        affectedClaimIds: [],
      };
    }

    const q = input.targetQuery.trim();
    if (!q) {
      return { executed: false, blocked: false, affectedClaimIds: [] };
    }

    const ftsMatches = this.topicClaimRepo.searchFts(userId, q, 20);
    const candidateIds = new Set(ftsMatches.map((m) => m.claimId));

    const likeMatches = this.topicClaimRepo.listClaims(userId, {
      lifecycleState: "active",
      query: q,
      limit: 20,
    });
    for (const c of likeMatches) {
      candidateIds.add(c.id);
    }

    const affectedClaimIds: string[] = [];
    for (const cid of candidateIds) {
      const claim = this.topicClaimRepo.getClaimById(userId, cid);
      if (!claim || claim.lifecycleState !== "active") continue;
      if (input.requestedMode === "hard") {
        this.hardForget(userId, cid, {
          confirmIrreversible: true,
          reasonKind: "conversational_forget",
        });
      } else {
        this.softForget(userId, cid);
      }
      affectedClaimIds.push(cid);
    }

    return {
      executed: affectedClaimIds.length > 0,
      blocked: false,
      affectedClaimIds,
    };
  }

  public exportVerifiedBundle(userId: string): VerifiedMemoryBundle {
    const topics = this.topicClaimRepo.listTopics(userId, 5000);
    // Paginate through all non-purged claims so backups never silently truncate above 2000 claims
    const pagedClaims: MemoryClaimDTO[] = [];
    const PAGE = 500;
    let offset = 0;
    while (true) {
      const batch = this.topicClaimRepo.listClaimsPage(userId, {
        lifecycleState: "all_non_purged",
        limit: PAGE,
        offset,
      });
      if (batch.length === 0) break;
      for (const c of batch) {
        if (
          c.lifecycleState !== "soft_forgotten" &&
          c.privacyClassification !== "restricted"
        ) {
          pagedClaims.push(c);
        }
      }
      if (batch.length < PAGE) break;
      offset += PAGE;
    }
    const allClaims = pagedClaims;

    const claimIdSet = new Set(allClaims.map((c) => c.id));
    const evidence: MemoryEvidenceDTO[] = [];
    const versions: MemoryClaimVersionDTO[] = [];
    for (const c of allClaims) {
      evidence.push(...this.evVerRepo.listEvidenceByClaim(userId, c.id));
      versions.push(...this.evVerRepo.listVersionsByClaim(userId, c.id));
    }

    const synapses = this.synRepo
      .listByUser(userId, 20000)
      .filter(
        (s) =>
          claimIdSet.has(s.sourceClaimId) && claimIdSet.has(s.targetClaimId),
      );

    const payload = {
      userId,
      topics,
      claims: allClaims,
      evidence,
      versions,
      synapses,
    };
    const checksumSha256 = crypto
      .createHash("sha256")
      .update(JSON.stringify(payload), "utf8")
      .digest("hex");

    return {
      bundleVersion: "1.0",
      exportedAt: new Date().toISOString(),
      checksumSha256,
      payload,
    };
  }

  public restoreVerifiedBundle(
    userId: string,
    bundle: VerifiedMemoryBundle,
  ): { restoredClaims: number; tombstonedSkipped: number } {
    if (!bundle || bundle.bundleVersion !== "1.0" || !bundle.payload) {
      throw new MemoryDomainError(
        "invalid_backup_bundle",
        "Unsupported memory backup bundleVersion; expected '1.0'.",
        422,
      );
    }

    const computedHash = crypto
      .createHash("sha256")
      .update(JSON.stringify(bundle.payload), "utf8")
      .digest("hex");
    if (computedHash !== bundle.checksumSha256) {
      throw new MemoryDomainError(
        "backup_checksum_mismatch",
        "Memory backup checksum verification failed.",
        422,
      );
    }

    let restoredClaims = 0;
    let tombstonedSkipped = 0;
    const topicIdRemap = new Map<string, string>();
    const claimIdRemap = new Map<string, string>();
    const now = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const t of bundle.payload.topics || []) {
        const upserted = this.topicClaimRepo.upsertTopic({
          userId,
          canonicalKey: t.canonicalKey,
          label: t.label,
          domainKind: t.domainKind,
          needsConsolidation: t.needsConsolidation,
        });
        topicIdRemap.set(t.id, upserted.id);
      }

      for (const c of bundle.payload.claims || []) {
        const stmtHash = c.normalizedHash || computeContentHash(c.statement);
        if (
          this.tombRepo.isTombstonedClaimId(userId, c.id) ||
          this.tombRepo.isTombstonedHash(userId, stmtHash)
        ) {
          tombstonedSkipped += 1;
          continue;
        }

        const existing = this.topicClaimRepo.findActiveByHash(userId, stmtHash);
        if (existing) {
          claimIdRemap.set(c.id, existing.id);
          continue;
        }

        const targetTopicId =
          topicIdRemap.get(c.topicId) ||
          this.topicClaimRepo.upsertTopic({
            userId,
            canonicalKey: `restored.${c.id.slice(0, 8)}`,
            label: "Restored Topic",
            domainKind: "fact",
            needsConsolidation: true,
          }).id;

        const inserted = this.topicClaimRepo.insertClaim({
          userId,
          topicId: targetTopicId,
          learnedByAgentId: null,
          statement: c.statement,
          normalizedHash: stmtHash,
          subjectSlot: c.subjectSlot,
          provenanceSource: c.provenanceSource,
          trustState: c.trustState,
          lifecycleState:
            c.lifecycleState === "soft_forgotten" ||
            c.lifecycleState === "purged"
              ? "active"
              : c.lifecycleState,
          visibilityScope: c.visibilityScope,
          privacyClassification: c.privacyClassification,
          confidence: c.confidence,
          importance: c.importance,
          salienceScore: c.salienceScore,
          validFrom: c.validFrom || now,
          validUntil: c.validUntil,
          purgeAfterAt: null,
          legacyNeuronId: null,
          legacyMemoryId: null,
          createdAt: now,
          updatedAt: now,
        });

        claimIdRemap.set(c.id, inserted.id);
        restoredClaims += 1;

        this.evVerRepo.appendEvidence({
          userId,
          claimId: inserted.id,
          provenanceSource: c.provenanceSource,
          sourceKind: "verified_restore",
          actor: "user",
          idempotencyKey: `restore:${bundle.checksumSha256.slice(0, 12)}:${c.id}`,
          stance: "supports",
          excerpt: c.statement.slice(0, 400),
          trustDelta: 0.1,
          capturedAt: now,
        });

        if (inserted.lifecycleState === "active") {
          const tObj = this.topicClaimRepo.getTopicById(userId, targetTopicId);
          this.topicClaimRepo.upsertFtsEntry({
            claimId: inserted.id,
            userId,
            topicLabel: tObj?.label || "Restored",
            statement: inserted.statement,
            subjectSlot: inserted.subjectSlot,
          });
          this.jobRepo.enqueueIndexOutbox({
            userId,
            claimId: inserted.id,
            action: "upsert_index",
          });
        }
      }

      for (const s of bundle.payload.synapses || []) {
        const src = claimIdRemap.get(s.sourceClaimId);
        const tgt = claimIdRemap.get(s.targetClaimId);
        if (!src || !tgt || src === tgt) continue;
        this.synRepo.upsertSynapse({
          userId,
          sourceClaimId: src,
          targetClaimId: tgt,
          relType: s.relType,
          weight: s.weight,
          autoGenerated: s.autoGenerated,
        });
      }

      this.topicClaimRepo.pruneOrphanTopics(userId);
      for (const remappedTopicId of new Set(topicIdRemap.values())) {
        this.topicClaimRepo.refreshTopicTreeStats(userId, remappedTopicId);
      }

      this.jobRepo.recordEvent({
        userId,
        eventType: "restored",
        actorKind: "user_governance",
        provenanceSource: "user_direct",
        summary: `Verified restore completed: restored=${restoredClaims}, tombstonedSkipped=${tombstonedSkipped}`,
      });

      this.db
        .prepare(
          `INSERT INTO audit_logs (
            id, user_id, event_type, status, ip_subnet, user_agent_summary, metadata, created_at
          ) VALUES (?, ?, 'memory_verified_restore', 'success', 'local', 'desktop', ?, ?)`,
        )
        .run(
          `aud_${crypto.randomUUID()}`,
          userId,
          JSON.stringify({
            restoredClaims,
            tombstonedSkipped,
            checksumSha256: bundle.checksumSha256,
          }),
          now,
        );

      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);
    return { restoredClaims, tombstonedSkipped };
  }
}
