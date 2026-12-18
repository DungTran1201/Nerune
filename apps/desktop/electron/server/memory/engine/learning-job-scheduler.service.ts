import type {
  IngestionBatchDTO,
  IngestionSourceKind,
  MemoryIngestResultPayload,
  MemoryLearningJobDTO,
  MemoryRouteLlmConfigDTO,
  MemoryRouteResultPayload,
  ProvenanceSource,
} from "@vrm/platform-contracts";
import type { AIRuntimeGateway } from "../../runtime/ai-runtime-gateway.js";
import { createLogger } from "../../services/logger.js";
import type { DocumentIngestionRepository } from "../repos/document-ingestion.repo.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";
import { redactSensitiveText } from "./changeset-validator.service.js";
import {
  extractDocumentAssetLocal,
  routeMemoryTurnLocal,
} from "./local-attention-router.js";
import type { MemoryGovernanceService } from "./memory-governance.service.js";
import type { MemoryIntegrationService } from "./memory-integration.service.js";
import type { MemoryPolicyService } from "./memory-policy.service.js";
import type { WorkingMemoryService } from "./working-memory.service.js";

const logger = createLogger("LearningJobScheduler");

export type EphemeralLlmConfigResolver = (
  userId: string,
  agentId?: string | null,
) => MemoryRouteLlmConfigDTO | null;

function shouldAttemptEphemeralLlm(
  utterance: string,
  localDecision: MemoryRouteResultPayload,
): boolean {
  if (localDecision.decision !== "discard") return false;
  if (localDecision.discardReason === "greeting_filler") return false;
  const trimmed = utterance.trim();
  if (trimmed.length < 10) return false;
  // Pure single-sentence question ("Sở thích của tôi là gì?") is a query, not new knowledge
  if (trimmed.endsWith("?") && !/[.!;\n]/.test(trimmed.slice(0, -1))) {
    return false;
  }
  return true;
}

export interface EnqueueTurnLearningInput {
  userId: string;
  conversationId: string;
  messageId: string;
  agentId?: string | null;
  provenanceSource: ProvenanceSource;
  userUtterance: string;
  assistantReply?: string | null;
  incognito?: boolean;
  llmConfig?: MemoryRouteLlmConfigDTO | null;
}

export class LearningJobScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private activeDrainPromise: Promise<void> | null = null;
  private stopping = false;
  private consecutiveChatTurns = 0;
  private readonly activeJobControllers = new Map<
    string,
    { batchId: string | null; controller: AbortController }
  >();
  private readonly llmCooldownUntilMs = new Map<string, number>();
  private readonly lastQuotaEventAtMs = new Map<string, number>();
  private onTopicTreeChanged: ((userId: string) => void) | null = null;
  private docJobPacingMs =
    process.env.VITEST || process.env.NODE_ENV === "test" ? 0 : 350;

  constructor(
    private readonly jobRepo: LearningJobRepository,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly policyService: MemoryPolicyService,
    private readonly workingMemory: WorkingMemoryService,
    private readonly integration: MemoryIntegrationService,
    private readonly governance: MemoryGovernanceService,
    private runtimeGateway?: AIRuntimeGateway,
    private llmConfigResolver?: EphemeralLlmConfigResolver,
    private readonly docRepo?: DocumentIngestionRepository,
    private progressListener?: (batch: IngestionBatchDTO) => void,
  ) {}

  public setDocJobPacingMs(ms: number): void {
    this.docJobPacingMs = Math.max(0, Math.min(10000, ms));
  }

  public getUserLlmCooldownUntil(userId: string): number | null {
    const until = this.llmCooldownUntilMs.get(userId);
    if (!until || Date.now() >= until) return null;
    return until;
  }

  public setProgressListener(
    listener?: (batch: IngestionBatchDTO) => void,
  ): void {
    this.progressListener = listener;
  }

  public cancelActiveBatchJobs(batchId: string): number {
    let aborted = 0;
    for (const entry of this.activeJobControllers.values()) {
      if (entry.batchId === batchId) {
        entry.controller.abort();
        aborted += 1;
      }
    }
    return aborted;
  }

  public setRuntimeGateway(gateway?: AIRuntimeGateway): void {
    this.runtimeGateway = gateway;
  }

  public setLlmConfigResolver(resolver?: EphemeralLlmConfigResolver): void {
    this.llmConfigResolver = resolver;
  }

  public setTopicTreeChangeListener(
    fn: ((userId: string) => void) | null,
  ): void {
    this.onTopicTreeChanged = fn;
  }

  public enqueueTurn(input: EnqueueTurnLearningInput): {
    enqueued: boolean;
    jobId?: string;
    skippedReason?: string;
  } {
    const policy = this.policyService.getEffectivePolicy(
      input.userId,
      input.agentId,
      { incognito: input.incognito },
    );
    if (!policy.effectiveLearning) {
      return { enqueued: false, skippedReason: "learning_policy_disabled" };
    }
    if (!input.userUtterance || !input.userUtterance.trim()) {
      return { enqueued: false, skippedReason: "empty_utterance" };
    }

    const payloadJson = JSON.stringify({
      userUtterance: input.userUtterance.slice(0, 16000),
      assistantReply: input.assistantReply
        ? input.assistantReply.slice(0, 16000)
        : null,
      // Ephemeral hint only; never persisted if null
      llmConfig: input.llmConfig ?? null,
    });

    const { job, created } = this.jobRepo.enqueueJob({
      userId: input.userId,
      conversationId: input.conversationId,
      messageId: input.messageId,
      agentId: input.agentId ?? null,
      provenanceSource: input.provenanceSource,
      payloadJson,
      idempotencyKey: `turn:${input.messageId}`,
    });

    if (created && !this.stopping && this.timer) {
      setImmediate(() => {
        void this.drainOnce();
      });
    }

    return { enqueued: created, jobId: job.id };
  }

  public start(pollIntervalMs: number = 2500): void {
    this.stopping = false;
    this.jobRepo.reclaimExpiredLeases();
    this.workingMemory.startPeriodicSweep();

    if (!this.timer) {
      this.timer = setInterval(() => {
        void this.drainOnce();
      }, pollIntervalMs);
      this.timer.unref?.();
    }
  }

  public async stop(drainTimeoutMs: number = 3000): Promise<void> {
    this.stopping = true;
    this.workingMemory.stop();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const active of this.activeJobControllers.values()) {
      try {
        active.controller.abort();
      } catch {
        // Ignore abort errors during shutdown
      }
    }
    this.activeJobControllers.clear();
    if (this.activeDrainPromise) {
      await Promise.race([
        this.activeDrainPromise,
        new Promise<void>((resolve) => setTimeout(resolve, drainTimeoutMs)),
      ]);
    }
  }

  private lastLeaseReclaimAtMs = 0;

  public async drainOnce(maxJobs: number = 25): Promise<number> {
    if (this.stopping) return 0;
    if (this.activeDrainPromise) {
      await this.activeDrainPromise;
      return 0;
    }

    const nowMs = Date.now();
    if (nowMs - this.lastLeaseReclaimAtMs >= 30_000) {
      this.lastLeaseReclaimAtMs = nowMs;
      this.jobRepo.reclaimExpiredLeases();
      // Bound cooldown/event maps against long-session drift
      if (this.llmCooldownUntilMs.size > 128) {
        for (const [uid, until] of this.llmCooldownUntilMs.entries()) {
          if (until <= nowMs) this.llmCooldownUntilMs.delete(uid);
        }
      }
      if (this.lastQuotaEventAtMs.size > 128) {
        for (const [uid, ts] of this.lastQuotaEventAtMs.entries()) {
          if (nowMs - ts > 600_000) this.lastQuotaEventAtMs.delete(uid);
        }
      }
    }

    let processed = 0;
    const touchedUsers = new Set<string>();
    const run = async () => {
      for (let i = 0; i < maxJobs; i++) {
        if (this.stopping) break;
        // Anti-starvation fairness: after 5 consecutive chat_turn jobs, allow 1 queued ingest job if present
        let job: MemoryLearningJobDTO | null = null;
        if (this.consecutiveChatTurns >= 5) {
          job = this.jobRepo.acquireNextJob(60, undefined, {
            jobKinds: ["document_chunk", "media_asset"],
          });
          if (job) {
            this.consecutiveChatTurns = 0;
          }
        }
        if (!job) {
          job = this.jobRepo.acquireNextJob(60);
        }
        if (!job) break;
        if (job.jobKind === "chat_turn") {
          this.consecutiveChatTurns += 1;
        } else {
          this.consecutiveChatTurns = 0;
        }
        touchedUsers.add(job.userId);
        await this.executeJob(job);
        processed += 1;
        if (
          this.docJobPacingMs > 0 &&
          job.jobKind !== "chat_turn" &&
          !this.stopping
        ) {
          await new Promise<void>((resolve) =>
            setTimeout(resolve, this.docJobPacingMs),
          );
        }
      }
    };

    this.activeDrainPromise = run().finally(() => {
      this.activeDrainPromise = null;
    });
    await this.activeDrainPromise;

    if (touchedUsers.size > 0 && !this.stopping) {
      for (const uid of touchedUsers) {
        try {
          const split = this.topicClaimRepo.consolidateOvergrownTopics(uid, 2);
          if (split.splitTopics > 0) {
            this.jobRepo.recordEvent({
              userId: uid,
              eventType: "consolidated",
              actorKind: "gc_worker",
              summary: `Auto-split ${split.splitTopics} overgrown tree branch(es) into ${split.createdSubBranches} sub-branches (${split.movedClaims} claims).`,
            });
            this.onTopicTreeChanged?.(uid);
          }
        } catch {
          // Best-effort background branch split
        }
      }
    }

    if (processed >= maxJobs && !this.stopping && this.timer) {
      setImmediate(() => {
        void this.drainOnce(maxJobs);
      });
    }
    return processed;
  }

  public async executeJob(job: MemoryLearningJobDTO): Promise<void> {
    if (job.jobKind === "document_chunk" || job.jobKind === "media_asset") {
      await this.executeDocumentJob(job);
      return;
    }
    const jobStartMs = performance.now();
    try {
      const parsed = JSON.parse(job.payloadJson || "{}") as {
        userUtterance?: string;
        assistantReply?: string | null;
        llmConfig?: MemoryRouteLlmConfigDTO | null;
      };

      const policy = this.policyService.getEffectivePolicy(
        job.userId,
        job.agentId,
      );
      if (!policy.effectiveLearning) {
        this.jobRepo.markJobCompleted(job.id);
        return;
      }

      const activeTopicsSummary = this.topicClaimRepo
        .listTopics(job.userId, 30)
        .map((t) => ({ canonicalKey: t.canonicalKey, label: t.label }));

      const utterance = parsed.userUtterance || "";
      const convId = job.conversationId || `doc:${job.documentId || job.id}`;
      const msgId = job.messageId || job.chunkId || job.id;
      const baseRouteReq = {
        userId: job.userId,
        agentId: job.agentId,
        conversationId: convId,
        messageId: msgId,
        provenanceSource: job.provenanceSource,
        sensitiveMemoryPolicy: policy.sensitiveMemoryPolicy,
        userUtterance: utterance,
        assistantReply: parsed.assistantReply ?? null,
        activeTopicsSummary,
      };

      const localDet = routeMemoryTurnLocal({
        ...baseRouteReq,
        requestId: job.id,
      });

      const resolvedLlmConfig =
        parsed.llmConfig ??
        (this.runtimeGateway?.routeMemoryTurn &&
        shouldAttemptEphemeralLlm(utterance, localDet)
          ? (this.llmConfigResolver?.(job.userId, job.agentId) ?? null)
          : null);

      const routeReq = {
        ...baseRouteReq,
        llmConfig: resolvedLlmConfig,
      };

      const routeStartMs = performance.now();
      let routed: MemoryRouteResultPayload;
      if (this.runtimeGateway?.routeMemoryTurn) {
        try {
          routed = await this.runtimeGateway.routeMemoryTurn(routeReq);
        } catch (sidecarErr: any) {
          logger.warn("learning_job_sidecar_fallback", {
            meta: {
              jobId: job.id,
              reason: sidecarErr?.message || "Sidecar routeMemoryTurn failed",
            },
          });
          routed = localDet;
        }
      } else {
        routed = localDet;
      }
      const routeMs = performance.now() - routeStartMs;

      if (this.stopping) {
        this.jobRepo.releaseJobToPending(job.id);
        return;
      }

      if (routed.decision === "discard") {
        this.jobRepo.recordEvent({
          userId: job.userId,
          jobId: job.id,
          eventType: "discarded_noise",
          actorKind: "router",
          provenanceSource: job.provenanceSource,
          summary: `Discarded turn (${routed.discardReason || "low_salience"})`,
        });
        this.jobRepo.markJobCompleted(job.id);
        return;
      }

      if (routed.decision === "working_memory") {
        this.workingMemory.upsertProposals(
          job.userId,
          convId,
          job.agentId,
          routed.workingMemoryProposals || [],
          job.id,
        );
        this.jobRepo.markJobCompleted(job.id);
        return;
      }

      if (routed.decision === "conversational_forget" && routed.forgetHint) {
        this.governance.handleConversationalForget(job.userId, {
          provenanceSource: job.provenanceSource,
          targetQuery: routed.forgetHint.targetQuery,
          requestedMode: routed.forgetHint.requestedMode,
        });
        this.jobRepo.markJobCompleted(job.id);
        return;
      }

      let integrateMs = 0;
      if (routed.decision === "changeset" && routed.changeSet) {
        const integrateStartMs = performance.now();
        this.integration.integrateChangeSet(
          job.userId,
          {
            ...routed.changeSet,
            idempotencyKey: `job:${job.idempotencyKey}`,
          },
          {
            conversationId: job.conversationId,
            messageId: job.messageId,
            agentId: job.agentId,
            jobId: job.id,
            sourceUtterance: parsed.userUtterance || "",
          },
        );
        integrateMs = performance.now() - integrateStartMs;
      }

      this.jobRepo.markJobCompleted(job.id);
      logger.info("learning_job_completed", {
        service: "MemoryEngine.LearningScheduler",
        durationMs: performance.now() - jobStartMs,
        output: {
          jobId: job.id,
          decision: routed.decision,
          claimOps: routed.changeSet?.claimOps.length ?? 0,
          routeMs: Math.round(routeMs),
          integrateMs: Math.round(integrateMs),
        },
      });
    } catch (err: any) {
      const msg = String(err?.message || "Learning job failed");
      const delaySec = Math.min(300, Math.pow(2, job.attempts) * 5);
      const nextStatus = this.jobRepo.markJobRetryOrDeadLetter(
        job.id,
        msg,
        delaySec,
      );
      logger.warn("learning_job_failed", {
        meta: {
          jobId: job.id,
          attempts: job.attempts,
          nextStatus,
          error: msg.slice(0, 200),
        },
      });
    }
  }

  private async executeDocumentJob(job: MemoryLearningJobDTO): Promise<void> {
    const controller = new AbortController();
    this.activeJobControllers.set(job.id, {
      batchId: job.batchId ?? null,
      controller,
    });

    try {
      if (job.batchId && this.docRepo) {
        const batch = this.docRepo.getBatchById(job.userId, job.batchId);
        if (!batch || batch.status === "cancelled") {
          this.jobRepo.redactJobPayload(job.id, "[REDACTED_CANCELLED]");
          return;
        }
      }

      const policy = this.policyService.getEffectivePolicy(
        job.userId,
        job.agentId,
      );
      if (!policy.effectiveLearning) {
        this.jobRepo.markJobCompleted(job.id);
        this.jobRepo.redactJobPayload(job.id, "[REDACTED_POLICY_DISABLED]");
        return;
      }

      const parsed = JSON.parse(job.payloadJson || "{}") as {
        sourceKind?: IngestionSourceKind;
        content?: string | null;
        mediaBase64?: string | null;
        mimeType?: string | null;
        allowExternalProvider?: boolean;
        metadata?: {
          displayName: string;
          relativePath: string;
          locator: string;
          headingPath?: string | null;
          totalChunks?: number;
          chunkIndex?: number;
        };
      };

      const doc =
        job.documentId && this.docRepo
          ? this.docRepo.getDocumentById(job.userId, job.documentId)
          : null;
      if (
        job.documentId &&
        (!doc || doc.status === "soft_forgotten" || doc.status === "purged")
      ) {
        this.jobRepo.redactJobPayload(job.id, "[REDACTED_FORGOTTEN]");
        return;
      }

      if (doc && doc.status === "pending" && this.docRepo) {
        this.docRepo.updateDocument(job.userId, doc.id, {
          status: "processing",
        });
      }

      const activeTopicsSummary = this.topicClaimRepo
        .listTopics(job.userId, 30)
        .map((t) => ({ canonicalKey: t.canonicalKey, label: t.label }));
      const inQuotaCooldown =
        Date.now() < (this.llmCooldownUntilMs.get(job.userId) ?? 0);
      const llmConfig =
        parsed.allowExternalProvider !== false && !inQuotaCooldown
          ? (this.llmConfigResolver?.(job.userId, job.agentId) ?? null)
          : null;

      const reqPayload = {
        userId: job.userId,
        agentId: job.agentId,
        batchId: job.batchId || "batch_direct",
        documentId: job.documentId || job.id,
        chunkId: job.chunkId ?? null,
        provenanceSource: "tool_or_document" as const,
        sourceKind: parsed.sourceKind || "text",
        content: parsed.content ?? null,
        mediaBase64: parsed.mediaBase64 ?? null,
        mimeType: parsed.mimeType ?? null,
        metadata: parsed.metadata || {
          displayName: doc?.displayName || "document",
          relativePath: doc?.relativePath || "document",
          locator: "document",
        },
        capabilities: {
          allowExternalProvider: parsed.allowExternalProvider !== false,
          sensitiveMemoryPolicy: policy.sensitiveMemoryPolicy,
        },
        activeTopicsSummary,
        llmConfig,
      };

      let result: MemoryIngestResultPayload;
      if (this.runtimeGateway?.ingestMemoryAsset) {
        result = await this.runtimeGateway.ingestMemoryAsset(
          { ...reqPayload, requestId: job.id },
          controller.signal,
        );
      } else if (
        reqPayload.sourceKind === "markdown" ||
        reqPayload.sourceKind === "text"
      ) {
        result = extractDocumentAssetLocal({
          requestId: job.id,
          userId: reqPayload.userId,
          agentId: reqPayload.agentId,
          documentId: reqPayload.documentId,
          chunkId: reqPayload.chunkId,
          content: reqPayload.content,
          sensitiveMemoryPolicy: policy.sensitiveMemoryPolicy,
          displayName: reqPayload.metadata.displayName,
          headingPath: reqPayload.metadata.headingPath,
          chunkIndex: reqPayload.metadata.chunkIndex,
          activeTopicsSummary,
        });
      } else {
        result = {
          type: "memory_ingest_result",
          requestId: job.id,
          status: "unsupported_capability",
          errorCode: "gateway_missing_ingest",
          errorMessage:
            "Configured AI runtime gateway does not implement ingestMemoryAsset.",
        };
      }

      // Race-condition guard: if batch was cancelled or doc forgotten while sidecar was running, NEVER commit
      if (controller.signal.aborted) {
        this.jobRepo.redactJobPayload(job.id, "[REDACTED_CANCELLED]");
        if (job.chunkId && this.docRepo) {
          this.docRepo.updateChunkStatus(job.userId, job.chunkId, "cancelled");
        }
        return;
      }
      if (job.batchId && this.docRepo) {
        const latestBatch = this.docRepo.getBatchById(job.userId, job.batchId);
        if (!latestBatch || latestBatch.status === "cancelled") {
          this.jobRepo.redactJobPayload(job.id, "[REDACTED_CANCELLED]");
          return;
        }
      }

      if (
        result.rateLimitedRetryAfterSec &&
        result.rateLimitedRetryAfterSec > 0
      ) {
        const nowMs = Date.now();
        const cooldownMs =
          Math.max(5, Math.min(120, result.rateLimitedRetryAfterSec)) * 1000;
        this.llmCooldownUntilMs.set(job.userId, nowMs + cooldownMs);
        const lastLog = this.lastQuotaEventAtMs.get(job.userId) ?? 0;
        if (nowMs - lastLog >= 15000) {
          this.lastQuotaEventAtMs.set(job.userId, nowMs);
          this.jobRepo.recordEvent({
            userId: job.userId,
            jobId: job.id,
            eventType: "ingest_quota_cooldown",
            actorKind: "router",
            provenanceSource: "tool_or_document",
            summary: `Provider quota 429 encountered on '${reqPayload.metadata.displayName}'; using deterministic fallback for ${Math.round(cooldownMs / 1000)}s.`,
          });
        }
      }

      if (result.blockedUntrustedForget) {
        this.jobRepo.recordEvent({
          userId: job.userId,
          jobId: job.id,
          eventType: "blocked_untrusted_forget",
          actorKind: "validator",
          provenanceSource: "tool_or_document",
          summary: `Blocked untrusted forget directive inside '${reqPayload.metadata.displayName}'`,
        });
      }

      let createdDelta = 0;
      let reinforcedDelta = 0;
      const safeSummary = result.extractedSummary
        ? redactSensitiveText(result.extractedSummary).slice(0, 2000)
        : null;

      if (result.status === "extracted" && result.changeSet) {
        const integrated = this.integration.integrateChangeSet(
          job.userId,
          {
            ...result.changeSet,
            idempotencyKey: `job:${job.idempotencyKey}`,
          },
          {
            agentId: job.agentId,
            jobId: job.id,
            documentId: job.documentId ?? null,
            chunkId: job.chunkId ?? null,
            sourceLocator: reqPayload.metadata.locator,
            sourceKind:
              parsed.sourceKind === "image"
                ? "image_ocr"
                : parsed.sourceKind === "audio"
                  ? "audio_transcript"
                  : parsed.sourceKind === "code_py"
                    ? "code_summary"
                    : "document",
            sourceUtterance: parsed.content ?? "",
            extractedSummary: safeSummary,
          },
        );
        createdDelta =
          integrated.claims.length -
          integrated.reinforcedCount -
          integrated.mergedCount;
        reinforcedDelta = integrated.reinforcedCount + integrated.mergedCount;
        if (job.documentId && integrated.claims.length > 0) {
          this.integration.linkDocumentSiblingClaims(
            job.userId,
            job.documentId,
            integrated.claims.map((c) => c.id),
          );
        }
      }

      if (
        result.status === "failed" ||
        result.status === "unsupported_capability"
      ) {
        const errText = redactSensitiveText(
          result.errorMessage || result.errorCode || result.status,
        ).slice(0, 500);
        if (job.chunkId && this.docRepo) {
          this.docRepo.updateChunkStatus(job.userId, job.chunkId, "failed");
        }
        if (result.status === "unsupported_capability") {
          // Mark dead_letter immediately so redacted payload is never retried
          this.jobRepo.markJobDeadLetter(job.id, errText);
          this.jobRepo.redactJobPayload(job.id, "[REDACTED_UNSUPPORTED]");
        } else {
          this.jobRepo.markJobRetryOrDeadLetter(
            job.id,
            errText,
            Math.min(300, Math.pow(2, job.attempts) * 5),
          );
        }
        if (job.documentId && this.docRepo) {
          this.docRepo.updateDocument(job.userId, job.documentId, {
            status:
              result.status === "unsupported_capability"
                ? "skipped_unsupported"
                : "failed",
            errorMessage: errText,
          });
        }
      } else {
        if (job.chunkId && this.docRepo) {
          this.docRepo.updateChunkStatus(job.userId, job.chunkId, "completed");
        }
        this.jobRepo.markJobCompleted(job.id);
        this.jobRepo.redactJobPayload(job.id, "[REDACTED_COMPLETED]");
        if (job.documentId && this.docRepo && safeSummary) {
          this.docRepo.updateDocument(job.userId, job.documentId, {
            extractedSummary: safeSummary,
          });
        }
      }

      this.reconcileDocumentAndBatchProgress(
        job.userId,
        job.documentId ?? null,
        job.batchId ?? null,
        createdDelta,
        reinforcedDelta,
      );
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === "AbortError") {
        this.jobRepo.redactJobPayload(job.id, "[REDACTED_CANCELLED]");
        if (job.chunkId && this.docRepo) {
          this.docRepo.updateChunkStatus(job.userId, job.chunkId, "cancelled");
        }
        return;
      }
      const msg = redactSensitiveText(
        String(err?.message || "Document ingestion job failed"),
      );
      const delaySec = Math.min(300, Math.pow(2, job.attempts) * 5);
      const nextStatus = this.jobRepo.markJobRetryOrDeadLetter(
        job.id,
        msg,
        delaySec,
      );
      if (nextStatus === "dead_letter") {
        if (job.chunkId && this.docRepo) {
          this.docRepo.updateChunkStatus(job.userId, job.chunkId, "failed");
        }
        if (job.documentId && this.docRepo) {
          this.docRepo.updateDocument(job.userId, job.documentId, {
            status: "failed",
            errorMessage: msg.slice(0, 500),
          });
        }
        this.reconcileDocumentAndBatchProgress(
          job.userId,
          job.documentId ?? null,
          job.batchId ?? null,
          0,
          0,
        );
      }
    } finally {
      this.activeJobControllers.delete(job.id);
    }
  }

  private reconcileDocumentAndBatchProgress(
    userId: string,
    documentId: string | null,
    batchId: string | null,
    createdDelta: number,
    reinforcedDelta: number,
  ): void {
    if (!this.docRepo) return;

    if (documentId) {
      const chunks = this.docRepo.listChunksByDocument(userId, documentId);
      const doc = this.docRepo.getDocumentById(userId, documentId);
      if (
        doc &&
        doc.status !== "soft_forgotten" &&
        doc.status !== "purged" &&
        chunks.length > 0
      ) {
        const allDone = chunks.every(
          (c) =>
            c.status === "completed" ||
            c.status === "failed" ||
            c.status === "cancelled",
        );
        if (allDone) {
          const anyCompleted = chunks.some((c) => c.status === "completed");
          const anyFailed = chunks.some((c) => c.status === "failed");
          this.docRepo.updateDocument(userId, documentId, {
            status: anyCompleted ? "indexed" : anyFailed ? "failed" : "failed",
            lastIngestedAt: anyCompleted ? new Date().toISOString() : null,
          });
        }
      }
    }

    if (batchId) {
      const batch = this.docRepo.getBatchById(userId, batchId);
      if (!batch || batch.status === "cancelled") return;
      const docs = this.docRepo.listDocumentsByBatch(userId, batchId);
      const processedFiles = docs.filter((d) => d.status === "indexed").length;
      const failedFiles = docs.filter((d) => d.status === "failed").length;
      const skippedFiles = docs.filter((d) =>
        d.status.startsWith("skipped_"),
      ).length;
      const unfinished = docs.some(
        (d) => d.status === "pending" || d.status === "processing",
      );
      const nextStatus = unfinished
        ? batch.status === "paused"
          ? "paused"
          : "running"
        : failedFiles > 0
          ? "completed_with_errors"
          : "completed";
      const updatedBatch = this.docRepo.updateBatch(userId, batchId, {
        status: nextStatus,
        processedFiles,
        failedFiles,
        skippedFiles,
        claimsCreated: batch.claimsCreated + Math.max(0, createdDelta),
        claimsReinforced: batch.claimsReinforced + Math.max(0, reinforcedDelta),
        completedAt: unfinished ? null : new Date().toISOString(),
      });
      if (updatedBatch && this.progressListener) {
        try {
          this.progressListener(updatedBatch);
        } catch {
          // Ignore UI notification listener errors
        }
      }
    }
  }
}
