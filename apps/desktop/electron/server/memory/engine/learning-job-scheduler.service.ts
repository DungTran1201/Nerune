import type {
  MemoryLearningJobDTO,
  MemoryRouteLlmConfigDTO,
  MemoryRouteResultPayload,
  ProvenanceSource,
} from "@vrm/platform-contracts";
import type { AIRuntimeGateway } from "../../runtime/ai-runtime-gateway.js";
import { createLogger } from "../../services/logger.js";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { TopicClaimRepository } from "../repos/topic-claim.repo.js";
import { routeMemoryTurnLocal } from "./local-attention-router.js";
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

  constructor(
    private readonly jobRepo: LearningJobRepository,
    private readonly topicClaimRepo: TopicClaimRepository,
    private readonly policyService: MemoryPolicyService,
    private readonly workingMemory: WorkingMemoryService,
    private readonly integration: MemoryIntegrationService,
    private readonly governance: MemoryGovernanceService,
    private runtimeGateway?: AIRuntimeGateway,
    private llmConfigResolver?: EphemeralLlmConfigResolver,
  ) {}

  public setRuntimeGateway(gateway?: AIRuntimeGateway): void {
    this.runtimeGateway = gateway;
  }

  public setLlmConfigResolver(resolver?: EphemeralLlmConfigResolver): void {
    this.llmConfigResolver = resolver;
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
    if (this.activeDrainPromise) {
      await Promise.race([
        this.activeDrainPromise,
        new Promise<void>((resolve) => setTimeout(resolve, drainTimeoutMs)),
      ]);
    }
  }

  public async drainOnce(maxJobs: number = 25): Promise<number> {
    if (this.stopping) return 0;
    if (this.activeDrainPromise) {
      await this.activeDrainPromise;
      return 0;
    }

    let processed = 0;
    const run = async () => {
      for (let i = 0; i < maxJobs; i++) {
        if (this.stopping) break;
        const job = this.jobRepo.acquireNextJob(60);
        if (!job) break;
        await this.executeJob(job);
        processed += 1;
      }
    };

    this.activeDrainPromise = run().finally(() => {
      this.activeDrainPromise = null;
    });
    await this.activeDrainPromise;
    return processed;
  }

  public async executeJob(job: MemoryLearningJobDTO): Promise<void> {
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
      const baseRouteReq = {
        userId: job.userId,
        agentId: job.agentId,
        conversationId: job.conversationId,
        messageId: job.messageId,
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

      if (this.stopping) return;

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
          job.conversationId,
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

      if (routed.decision === "changeset" && routed.changeSet) {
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
      }

      this.jobRepo.markJobCompleted(job.id);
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
}
