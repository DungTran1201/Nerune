import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  MemoryChangeSetDTO,
  MemoryClaimDTO,
  MemorySynapseDTO,
} from "@vrm/platform-contracts";
import { resolveSubjectSlot } from "../domain.js";
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
} from "../indexers.js";
import { TOPIC_SPLIT_THRESHOLD } from "../tree-hierarchy.js";
import type { ClaimSynapseRepository } from "../repos/claim-synapse.repo.js";
import type { EvidenceVersionRepository } from "../repos/evidence-version.repo.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";
import type {
  ChangeSetValidator,
  ValidatedClaimOp,
} from "./changeset-validator.service.js";
import type { LocalIndexWorker } from "./local-index-worker.service.js";

export interface IntegrationResult {
  changesetId: string;
  idempotentReplay: boolean;
  claims: MemoryClaimDTO[];
  synapses: MemorySynapseDTO[];
  reinforcedCount: number;
  mergedCount: number;
  supersededCount: number;
  contestedCount: number;
  retractedCount: number;
  rejectedReasons: string[];
  tombstonedCount: number;
}

/**
 * Orchestrates novelty detection, deduplication/merge, topic expansion,
 * contradiction/supersession/retraction, and background graph consolidation.
 */
export class MemoryIntegrationService {
  private onTopicTreeChanged: ((userId: string) => void) | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly evVerRepo: EvidenceVersionRepository,
    private readonly synRepo: ClaimSynapseRepository,
    private readonly jobRepo: LearningJobRepository,
    private readonly validator: ChangeSetValidator,
    private readonly indexWorker: LocalIndexWorker,
  ) {}

  public setTopicTreeChangeListener(
    fn: ((userId: string) => void) | null,
  ): void {
    this.onTopicTreeChanged = fn;
  }

  private findNearDuplicateInTopic(
    userId: string,
    topicId: string,
    item: ValidatedClaimOp,
  ): MemoryClaimDTO | null {
    const peers = this.topicClaimRepo.listClaims(userId, {
      topicId,
      lifecycleState: "active",
      limit: 60,
    });
    if (peers.length === 0) return null;

    const candVec = computeDeterministicEmbedding(item.statement);
    const candSlot = resolveSubjectSlot(
      item.statement,
      item.domainKind === "episode" ? "episode" : item.domainKind,
    );

    for (const peer of peers) {
      if (peer.normalizedHash === item.normalizedHash) return peer;

      const peerSlot = resolveSubjectSlot(
        peer.statement,
        item.domainKind === "episode" ? "episode" : item.domainKind,
      );
      if (
        item.op.subjectSlot &&
        peer.subjectSlot === item.op.subjectSlot &&
        candSlot.valueHint &&
        peerSlot.valueHint &&
        candSlot.valueHint !== peerSlot.valueHint
      ) {
        // Distinct values or opposite polarity on same slot must NOT merge as duplicate
        continue;
      }

      const sim = cosineSimilarity(
        candVec,
        computeDeterministicEmbedding(peer.statement),
      );
      if (sim >= 0.92) {
        return peer;
      }
    }
    return null;
  }

  public integrateChangeSet(
    userId: string,
    changeSet: MemoryChangeSetDTO,
    context: {
      conversationId?: string | null;
      messageId?: string | null;
      agentId?: string | null;
      jobId?: string | null;
      documentId?: string | null;
      chunkId?: string | null;
      sourceLocator?: string | null;
      sourceKind?: string | null;
      sourceUtterance?: string | null;
      extractedSummary?: string | null;
    } = {},
  ): IntegrationResult {
    const plan = this.validator.validate(userId, changeSet, {
      agentId: context.agentId,
      jobId: context.jobId,
      sourceUtterance: context.sourceUtterance,
      extractedSummary: context.extractedSummary,
    });

    const firstIdem = `${plan.idempotencyKey}#0`;
    const priorEv =
      this.evVerRepo.findByIdempotencyKey(userId, firstIdem) ??
      this.evVerRepo.findByIdempotencyKey(
        userId,
        `${plan.idempotencyKey}:commit#0`,
      );
    if (priorEv) {
      const existing = this.topicClaimRepo.getClaimById(
        userId,
        priorEv.claimId,
      );
      return {
        changesetId: plan.changesetId,
        idempotentReplay: true,
        claims: existing ? [existing] : [],
        synapses: [],
        reinforcedCount: 0,
        mergedCount: 0,
        supersededCount: 0,
        contestedCount: 0,
        retractedCount: 0,
        rejectedReasons: plan.rejectedReasons,
        tombstonedCount: plan.tombstonedCount,
      };
    }

    const remainingOps: ValidatedClaimOp[] = [];
    const affectedClaims: MemoryClaimDTO[] = [];
    const createdSynapses: MemorySynapseDTO[] = [];
    let reinforcedCount = 0;
    let mergedCount = 0;
    let supersededCount = 0;
    let contestedCount = 0;
    let retractedCount = 0;

    const now = new Date().toISOString();
    const touchedRefreshTopics = new Set<string>();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (let i = 0; i < plan.acceptedOps.length; i++) {
        const item = plan.acceptedOps[i]!;
        const perOpIdem = `${plan.idempotencyKey}#${i}`;
        const topic = this.topicClaimRepo.upsertTopic({
          userId,
          canonicalKey: item.topicCanonicalKey,
          label: item.topicLabel,
          domainKind: item.domainKind,
        });

        // 1. Retract existing claim if operation is explicit 'retract'
        if (item.op.operation === "retract") {
          const targets = item.op.targetClaimId
            ? [
                this.topicClaimRepo.getClaimById(userId, item.op.targetClaimId),
              ].filter((c): c is MemoryClaimDTO => Boolean(c))
            : item.op.subjectSlot
              ? this.topicClaimRepo.findActiveBySlot(
                  userId,
                  item.op.subjectSlot,
                )
              : [];

          for (const target of targets) {
            if (target.lifecycleState !== "active") continue;
            const vers = this.evVerRepo.listVersionsByClaim(userId, target.id);
            const nextVer = (vers[0]?.versionNumber ?? 1) + 1;

            this.db
              .prepare(
                `UPDATE memory_claims
                 SET trust_state = 'retracted', lifecycle_state = 'archived', updated_at = ?
                 WHERE user_id = ? AND id = ?`,
              )
              .run(now, userId, target.id);

            this.topicClaimRepo.deleteFtsEntry(target.id);
            this.jobRepo.enqueueIndexOutbox({
              userId,
              claimId: target.id,
              action: "delete_index",
            });

            this.evVerRepo.appendEvidence({
              userId,
              claimId: target.id,
              conversationId: context.conversationId ?? null,
              messageId: context.messageId ?? null,
              agentId: context.agentId ?? null,
              documentId: context.documentId ?? null,
              chunkId: context.chunkId ?? null,
              sourceLocator: context.sourceLocator ?? null,
              provenanceSource: item.provenanceSource,
              sourceKind:
                context.sourceKind ||
                (item.provenanceSource === "tool_or_document"
                  ? "document"
                  : "conversation"),
              actor:
                item.provenanceSource === "user_direct"
                  ? "user"
                  : "ai_extractor",
              idempotencyKey: `${perOpIdem}:retract`,
              stance: "contradicts",
              excerpt: item.evidenceExcerpt,
              trustDelta: -0.4,
              capturedAt: now,
            });

            const evt = this.jobRepo.recordEvent({
              userId,
              jobId: context.jobId ?? null,
              eventType: "retracted",
              claimId: target.id,
              actorKind: "validator",
              provenanceSource: item.provenanceSource,
              summary: `Retracted claim '${target.statement.slice(0, 80)}'`,
            });

            this.evVerRepo.appendVersion({
              userId,
              claimId: target.id,
              versionNumber: nextVer,
              statementSnapshot: target.statement,
              trustStateSnapshot: "retracted",
              lifecycleStateSnapshot: "archived",
              changeReason: `retract:${plan.changesetId}`,
              learningEventId: evt.id,
              createdAt: now,
            });

            retractedCount += 1;
            touchedRefreshTopics.add(target.topicId);
            const reloaded = this.topicClaimRepo.getClaimById(
              userId,
              target.id,
            );
            if (reloaded) affectedClaims.push(reloaded);
          }
          continue;
        }

        // 2. Exact hash or near-duplicate merge/reinforce
        const exact = this.topicClaimRepo.findActiveByHash(
          userId,
          item.normalizedHash,
        );
        const dupTarget =
          exact ?? this.findNearDuplicateInTopic(userId, topic.id, item);

        if (dupTarget && item.op.operation !== "supersede") {
          const isExact = dupTarget.normalizedHash === item.normalizedHash;
          const nextConfidence = Math.min(
            1,
            Math.max(dupTarget.confidence, item.confidence) + 0.02,
          );
          const nextTrust =
            item.provenanceSource === "user_direct"
              ? "corroborated"
              : dupTarget.trustState;

          this.db
            .prepare(
              `UPDATE memory_claims
               SET confidence = ?, trust_state = ?, access_count = access_count + 1, updated_at = ?
               WHERE user_id = ? AND id = ?`,
            )
            .run(nextConfidence, nextTrust, now, userId, dupTarget.id);

          this.evVerRepo.appendEvidence({
            userId,
            claimId: dupTarget.id,
            conversationId: context.conversationId ?? null,
            messageId: context.messageId ?? null,
            agentId: context.agentId ?? null,
            documentId: context.documentId ?? null,
            chunkId: context.chunkId ?? null,
            sourceLocator: context.sourceLocator ?? null,
            provenanceSource: item.provenanceSource,
            sourceKind:
              context.sourceKind ||
              (item.provenanceSource === "tool_or_document"
                ? "document"
                : "conversation"),
            actor:
              item.provenanceSource === "user_direct" ? "user" : "ai_extractor",
            idempotencyKey: perOpIdem,
            stance: "supports",
            excerpt: item.evidenceExcerpt,
            trustDelta: 0.1,
            capturedAt: now,
          });

          this.jobRepo.recordEvent({
            userId,
            jobId: context.jobId ?? null,
            eventType: isExact ? "reinforced" : "merged",
            claimId: dupTarget.id,
            actorKind: "validator",
            provenanceSource: item.provenanceSource,
            summary: isExact
              ? `Reinforced existing claim under ${topic.canonicalKey}`
              : `Merged near-duplicate claim under ${topic.canonicalKey}`,
          });

          if (isExact) reinforcedCount += 1;
          else mergedCount += 1;

          const updated = this.topicClaimRepo.getClaimById(
            userId,
            dupTarget.id,
          );
          if (updated) affectedClaims.push(updated);
          continue;
        }

        remainingOps.push(item);
      }

      // 3. Commit genuinely new / expanding / superseding / contesting claims inside the SAME atomic transaction
      if (remainingOps.length > 0) {
        const committed = this.validator.commitPlan(
          {
            ...plan,
            idempotencyKey: `${plan.idempotencyKey}:commit`,
            acceptedOps: remainingOps,
          },
          {
            conversationId: context.conversationId,
            messageId: context.messageId,
            agentId: context.agentId,
            jobId: context.jobId,
            documentId: context.documentId,
            chunkId: context.chunkId,
            sourceLocator: context.sourceLocator,
            sourceKind: context.sourceKind,
            manageTransaction: false,
          },
        );

        affectedClaims.push(...committed.claims);
        createdSynapses.push(...committed.synapses);

        // Post-commit slot resolution, topic expansion links & O(d) hierarchical tree centroid/count updates
        const topicAdditions = new Map<
          string,
          { label: string; statements: string[]; vectors: number[][] }
        >();
        const topicLabelMap = new Map<string, string>();
        for (const newClaim of committed.claims) {
          let tLabel = topicLabelMap.get(newClaim.topicId);
          if (tLabel === undefined) {
            tLabel =
              this.topicClaimRepo.getTopicById(userId, newClaim.topicId)
                ?.label || "Memory";
            topicLabelMap.set(newClaim.topicId, tLabel);
          }
          let addBucket = topicAdditions.get(newClaim.topicId);
          if (!addBucket) {
            addBucket = { label: tLabel, statements: [], vectors: [] };
            topicAdditions.set(newClaim.topicId, addBucket);
          }
          addBucket.statements.push(newClaim.statement);
          addBucket.vectors.push(
            computeDeterministicEmbedding(
              [tLabel, newClaim.statement, newClaim.subjectSlot || ""]
                .filter(Boolean)
                .join(" "),
            ),
          );

          // Link complementary claims under the same Topic (`refines` / `temporal_next`)
          const topicPeers = this.topicClaimRepo
            .listClaims(userId, {
              topicId: newClaim.topicId,
              lifecycleState: "active",
              limit: 20,
            })
            .filter((p) => p.id !== newClaim.id);

          const matchingSlotPeers = newClaim.subjectSlot
            ? this.topicClaimRepo
                .findActiveBySlot(userId, newClaim.subjectSlot)
                .filter((p) => p.id !== newClaim.id)
            : [];

          if (matchingSlotPeers.length > 0) {
            for (const prior of matchingSlotPeers) {
              if (newClaim.provenanceSource === "user_direct") {
                const vers = this.evVerRepo.listVersionsByClaim(
                  userId,
                  prior.id,
                );
                const nextVer = (vers[0]?.versionNumber ?? 1) + 1;

                this.db
                  .prepare(
                    `UPDATE memory_claims
                     SET lifecycle_state = 'superseded', updated_at = ?
                     WHERE user_id = ? AND id = ?`,
                  )
                  .run(now, userId, prior.id);

                this.topicClaimRepo.deleteFtsEntry(prior.id);
                this.jobRepo.enqueueIndexOutbox({
                  userId,
                  claimId: prior.id,
                  action: "delete_index",
                });

                const evt = this.jobRepo.recordEvent({
                  userId,
                  jobId: context.jobId ?? null,
                  eventType: "superseded",
                  claimId: prior.id,
                  actorKind: "validator",
                  provenanceSource: newClaim.provenanceSource,
                  summary: `Superseded by claim ${newClaim.id} on slot ${newClaim.subjectSlot}`,
                });

                this.evVerRepo.appendVersion({
                  userId,
                  claimId: prior.id,
                  versionNumber: nextVer,
                  statementSnapshot: prior.statement,
                  trustStateSnapshot: prior.trustState,
                  lifecycleStateSnapshot: "superseded",
                  changeReason: `superseded_by:${newClaim.id}`,
                  learningEventId: evt.id,
                  createdAt: now,
                });

                createdSynapses.push(
                  this.synRepo.upsertSynapse({
                    userId,
                    sourceClaimId: newClaim.id,
                    targetClaimId: prior.id,
                    relType: "temporal_next",
                    weight: 0.95,
                    autoGenerated: true,
                  }),
                );
                supersededCount += 1;
                touchedRefreshTopics.add(prior.topicId);
              } else {
                // Non-user_direct conflict: keep both & mark contested
                this.db
                  .prepare(
                    `UPDATE memory_claims SET trust_state = 'contested', updated_at = ?
                     WHERE user_id = ? AND id = ?`,
                  )
                  .run(now, userId, newClaim.id);

                createdSynapses.push(
                  this.synRepo.upsertSynapse({
                    userId,
                    sourceClaimId: newClaim.id,
                    targetClaimId: prior.id,
                    relType: "contradicts",
                    weight: 0.85,
                    autoGenerated: true,
                  }),
                );

                this.jobRepo.recordEvent({
                  userId,
                  jobId: context.jobId ?? null,
                  eventType: "contested",
                  claimId: newClaim.id,
                  actorKind: "validator",
                  provenanceSource: newClaim.provenanceSource,
                  summary: `Detected conflict with active claim ${prior.id}`,
                });
                contestedCount += 1;
              }
            }
          } else if (topicPeers.length > 0) {
            // Same Topic complementary knowledge -> Expand via `refines` or `temporal_next`
            const anchor = topicPeers[0]!;
            const isTransition =
              newClaim.subjectSlot?.endsWith(":primary_use") ?? false;
            createdSynapses.push(
              this.synRepo.upsertSynapse({
                userId,
                sourceClaimId: newClaim.id,
                targetClaimId: anchor.id,
                relType: isTransition ? "temporal_next" : "refines",
                weight: 0.8,
                autoGenerated: true,
              }),
            );
            this.jobRepo.recordEvent({
              userId,
              jobId: context.jobId ?? null,
              eventType: "expanded",
              claimId: newClaim.id,
              actorKind: "validator",
              provenanceSource: newClaim.provenanceSource,
              summary: `Expanded topic knowledge linked to ${anchor.id}`,
            });
          }
        }
        // Apply batch-coalesced O(d) incremental updates for topics without supersessions,
        // and full authoritative refresh for any topic where a prior claim was superseded
        for (const tid of touchedRefreshTopics) {
          topicAdditions.delete(tid);
        }
        if (topicAdditions.size > 0) {
          this.topicClaimRepo.applyIncrementalTopicAdditions(
            userId,
            topicAdditions,
          );
        }
      }

      for (const tid of touchedRefreshTopics) {
        this.topicClaimRepo.refreshTopicTreeStats(userId, tid);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    this.onTopicTreeChanged?.(userId);

    // Drain local index outbox asynchronously/immediately after TX commit
    this.indexWorker.processPendingOutbox(userId, 100);

    return {
      changesetId: plan.changesetId,
      idempotentReplay: false,
      claims: affectedClaims,
      synapses: createdSynapses,
      reinforcedCount,
      mergedCount,
      supersededCount,
      contestedCount,
      retractedCount,
      rejectedReasons: plan.rejectedReasons,
      tombstonedCount: plan.tombstonedCount,
    };
  }

  /**
   * Consolidates unkeyed `needs_consolidation` legacy topics that share normalized subject slots
   * and links unlinked same-topic claims via `co_occurs` edges.
   */
  public consolidateUserGraph(userId: string): {
    consolidatedTopics: number;
    linkedSynapses: number;
    splitBranches?: number;
  } {
    const splitRes = this.topicClaimRepo.consolidateOvergrownTopics(userId, 6);
    const topics = this.topicClaimRepo.listTopics(userId, 1000);
    const legacyTopics = topics.filter(
      (t) =>
        t.needsConsolidation &&
        (t.canonicalKey.startsWith("legacy.") ||
          (t.activeClaimCount ?? 0) <= TOPIC_SPLIT_THRESHOLD),
    );
    let consolidatedTopics = splitRes.splitTopics;
    let linkedSynapses = 0;
    const now = new Date().toISOString();
    const touchedTopics = new Set<string>();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const t of legacyTopics) {
        const claims = this.topicClaimRepo.listClaims(userId, {
          topicId: t.id,
          lifecycleState: "active",
          limit: 50,
        });
        if (claims.length === 0) continue;

        for (const c of claims) {
          if (c.subjectSlot) {
            const canonical = c.subjectSlot.toLowerCase().replace(/:/g, ".");
            if (canonical !== t.canonicalKey) {
              const targetTopic = this.topicClaimRepo.upsertTopic({
                userId,
                canonicalKey: canonical,
                label: canonical,
                domainKind: t.domainKind,
                needsConsolidation: false,
              });
              this.db
                .prepare(
                  "UPDATE memory_claims SET topic_id = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                )
                .run(targetTopic.id, now, userId, c.id);
              touchedTopics.add(targetTopic.id);
              touchedTopics.add(t.id);
              consolidatedTopics += 1;
            }
          }
        }

        this.db
          .prepare(
            "UPDATE memory_topics SET needs_consolidation = 0, updated_at = ? WHERE user_id = ? AND id = ?",
          )
          .run(now, userId, t.id);
      }

      for (const tid of touchedTopics) {
        this.topicClaimRepo.refreshTopicTreeStats(userId, tid);
      }

      // Connect isolated active claims sharing identical domain_kind topics if >1 in topic
      for (const t of topics) {
        const claims = this.topicClaimRepo.listClaims(userId, {
          topicId: t.id,
          lifecycleState: "active",
          limit: 10,
        });
        if (claims.length >= 2) {
          const head = claims[0]!;
          for (const peer of claims.slice(1, 4)) {
            const existing = this.synRepo.listByClaim(userId, head.id);
            if (
              !existing.some(
                (s) =>
                  (s.sourceClaimId === head.id &&
                    s.targetClaimId === peer.id) ||
                  (s.sourceClaimId === peer.id && s.targetClaimId === head.id),
              )
            ) {
              const relType =
                t.domainKind === "constraint"
                  ? "depends_on"
                  : t.domainKind === "goal"
                    ? "supports"
                    : "refines";
              this.synRepo.upsertSynapse({
                userId,
                sourceClaimId: head.id,
                targetClaimId: peer.id,
                relType,
                weight: 0.74,
                autoGenerated: true,
              });
              linkedSynapses += 1;
            }
          }
        }
      }

      // Upgrade legacy auto-generated 'co_occurs' synapses into richer semantic types
      // when endpoints share a topic or involve constraint/goal dependencies (skipping collisions).
      this.db
        .prepare(
          `UPDATE OR IGNORE memory_claim_synapses
           SET rel_type = 'refines', weight = MAX(weight, 0.74), updated_at = ?
           WHERE user_id = ? AND auto_generated = 1 AND rel_type = 'co_occurs'
             AND EXISTS (
               SELECT 1 FROM memory_claims s, memory_claims t
               WHERE s.id = memory_claim_synapses.source_claim_id
                 AND t.id = memory_claim_synapses.target_claim_id
                 AND s.topic_id = t.topic_id
             )`,
        )
        .run(now, userId);

      this.db
        .prepare(
          `UPDATE OR IGNORE memory_claim_synapses
           SET rel_type = 'depends_on', weight = MAX(weight, 0.76), updated_at = ?
           WHERE user_id = ? AND auto_generated = 1 AND rel_type = 'co_occurs'
             AND EXISTS (
               SELECT 1 FROM memory_claims c
               JOIN memory_topics mt ON mt.id = c.topic_id
               WHERE (c.id = memory_claim_synapses.source_claim_id OR c.id = memory_claim_synapses.target_claim_id)
                 AND mt.domain_kind = 'constraint'
             )`,
        )
        .run(now, userId);

      this.topicClaimRepo.pruneOrphanTopics(userId);
      if (consolidatedTopics > 0 || linkedSynapses > 0) {
        this.jobRepo.recordEvent({
          userId,
          eventType: "consolidated",
          actorKind: "gc_worker",
          summary: `Consolidated ${consolidatedTopics} claim(s) and ${linkedSynapses} synapse(s).`,
        });
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    if (consolidatedTopics > 0 || splitRes.createdSubBranches > 0) {
      this.onTopicTreeChanged?.(userId);
      this.indexWorker.reconcile(userId);
    }

    return {
      consolidatedTopics,
      linkedSynapses,
      splitBranches: splitRes.createdSubBranches,
    };
  }

  /**
   * Links newly committed document claims to existing active claims from earlier chunks
   * of the same source document so multi-chunk documents form cohesive graph clusters.
   */
  public linkDocumentSiblingClaims(
    userId: string,
    documentId: string,
    newClaimIds: string[],
  ): number {
    if (!documentId || newClaimIds.length === 0) return 0;
    const rows = this.db
      .prepare(
        `SELECT DISTINCT c.id, c.topic_id, c.statement, t.domain_kind
         FROM memory_evidence e
         JOIN memory_claims c ON c.id = e.claim_id
         LEFT JOIN memory_topics t ON t.id = c.topic_id
         WHERE e.user_id = ? AND e.document_id = ? AND c.lifecycle_state = 'active'
         ORDER BY c.created_at ASC
         LIMIT 8`,
      )
      .all(userId, documentId) as Array<{
      id: string;
      topic_id: string;
      statement: string;
      domain_kind: string | null;
    }>;

    const anchor = rows[0];
    if (!anchor) return 0;

    let linked = 0;
    for (const targetId of newClaimIds) {
      if (!targetId || targetId === anchor.id) continue;
      const existing = this.synRepo.listByClaim(userId, targetId);
      const alreadyLinked = existing.some(
        (s) =>
          (s.sourceClaimId === targetId && s.targetClaimId === anchor.id) ||
          (s.sourceClaimId === anchor.id && s.targetClaimId === targetId),
      );
      if (!alreadyLinked) {
        const targetClaim = this.topicClaimRepo.getClaimById(userId, targetId);
        const targetTopic = targetClaim
          ? this.topicClaimRepo.getTopicById(userId, targetClaim.topicId)
          : null;
        let relType: "refines" | "depends_on" | "supports" | "co_occurs" =
          "co_occurs";
        let weight = 0.72;
        if (
          targetTopic?.domainKind === "constraint" ||
          anchor.domain_kind === "constraint" ||
          /\b(?:must|requires?|depends?\s+on|prerequisite|invariant)\b/iu.test(
            targetClaim?.statement || "",
          )
        ) {
          relType = "depends_on";
          weight = 0.78;
        } else if (targetClaim && targetClaim.topicId === anchor.topic_id) {
          relType = "refines";
          weight = 0.78;
        } else if (targetTopic?.domainKind === "goal") {
          relType = "supports";
          weight = 0.75;
        }

        this.synRepo.upsertSynapse({
          userId,
          sourceClaimId: targetId,
          targetClaimId: anchor.id,
          relType,
          weight,
          autoGenerated: true,
        });
        linked += 1;
      }
    }
    return linked;
  }
}

export function createDefaultChangeSetId(): string {
  return `cs_${crypto.randomUUID().slice(0, 12)}`;
}
