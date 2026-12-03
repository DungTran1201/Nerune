import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  LearningEventActorKind,
  LearningEventType,
  LearningJobStatus,
  MemoryIndexOutboxItemDTO,
  MemoryLearningEventDTO,
  MemoryLearningJobDTO,
  ProvenanceSource,
} from "@vrm/platform-contracts";

function mapJobRow(r: any): MemoryLearningJobDTO {
  return {
    id: r.id,
    userId: r.user_id,
    conversationId: r.conversation_id,
    messageId: r.message_id,
    agentId: r.agent_id ?? null,
    provenanceSource: r.provenance_source as ProvenanceSource,
    payloadJson: r.payload_json,
    idempotencyKey: r.idempotency_key,
    status: r.status as LearningJobStatus,
    attempts: Number(r.attempts || 0),
    maxAttempts: Number(r.max_attempts || 3),
    lockedUntil: r.locked_until ?? null,
    nextRetryAt: r.next_retry_at ?? null,
    lastError: r.last_error ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapEventRow(r: any): MemoryLearningEventDTO {
  return {
    id: r.id,
    userId: r.user_id,
    jobId: r.job_id ?? null,
    eventType: r.event_type as LearningEventType,
    claimId: r.claim_id ?? null,
    actorKind: r.actor_kind as LearningEventActorKind,
    provenanceSource: (r.provenance_source ?? null) as ProvenanceSource | null,
    summary: r.summary,
    redactedAt: r.redacted_at ?? null,
    createdAt: r.created_at,
  };
}

function mapOutboxRow(r: any): MemoryIndexOutboxItemDTO {
  return {
    id: r.id,
    userId: r.user_id,
    claimId: r.claim_id,
    action: r.action as MemoryIndexOutboxItemDTO["action"],
    status: r.status as MemoryIndexOutboxItemDTO["status"],
    attempts: Number(r.attempts || 0),
    lastError: r.last_error ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class LearningJobRepository {
  constructor(private readonly db: DatabaseSync) {}

  public enqueueJob(input: {
    userId: string;
    conversationId: string;
    messageId: string;
    agentId?: string | null;
    provenanceSource: ProvenanceSource;
    payloadJson: string;
    idempotencyKey: string;
    maxAttempts?: number;
  }): { job: MemoryLearningJobDTO; created: boolean } {
    const existing = this.db
      .prepare("SELECT * FROM memory_learning_jobs WHERE idempotency_key = ?")
      .get(input.idempotencyKey) as any;
    if (existing) {
      return { job: mapJobRow(existing), created: false };
    }

    const id = `ljob_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_learning_jobs (
          id, user_id, conversation_id, message_id, agent_id, provenance_source,
          payload_json, idempotency_key, status, attempts, max_attempts,
          locked_until, next_retry_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL, NULL, NULL, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.conversationId,
        input.messageId,
        input.agentId ?? null,
        input.provenanceSource,
        input.payloadJson,
        input.idempotencyKey,
        input.maxAttempts ?? 3,
        now,
        now,
      );

    const row = this.db
      .prepare("SELECT * FROM memory_learning_jobs WHERE id = ?")
      .get(id) as any;
    return { job: mapJobRow(row), created: true };
  }

  public reclaimExpiredLeases(
    nowIso: string = new Date().toISOString(),
  ): number {
    const info = this.db
      .prepare(
        `UPDATE memory_learning_jobs
         SET status = CASE WHEN attempts >= max_attempts THEN 'dead_letter' ELSE 'pending' END,
             locked_until = NULL,
             updated_at = ?
         WHERE status = 'processing' AND locked_until IS NOT NULL AND locked_until <= ?`,
      )
      .run(nowIso, nowIso);
    return Number(info.changes || 0);
  }

  public acquireNextJob(
    leaseSeconds: number = 60,
    nowIso: string = new Date().toISOString(),
  ): MemoryLearningJobDTO | null {
    const leaseUntil = new Date(
      Date.parse(nowIso) + leaseSeconds * 1000,
    ).toISOString();

    const candidate = this.db
      .prepare(
        `SELECT * FROM memory_learning_jobs
         WHERE status IN ('pending', 'failed_retry')
           AND (next_retry_at IS NULL OR next_retry_at <= ?)
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get(nowIso) as any;

    if (!candidate) return null;

    const info = this.db
      .prepare(
        `UPDATE memory_learning_jobs
         SET status = 'processing',
             attempts = attempts + 1,
             locked_until = ?,
             updated_at = ?
         WHERE id = ? AND status IN ('pending', 'failed_retry')`,
      )
      .run(leaseUntil, nowIso, candidate.id);

    if (Number(info.changes || 0) === 0) return null;
    const locked = this.db
      .prepare("SELECT * FROM memory_learning_jobs WHERE id = ?")
      .get(candidate.id) as any;
    return locked ? mapJobRow(locked) : null;
  }

  public markJobCompleted(jobId: string): void {
    this.db
      .prepare(
        `UPDATE memory_learning_jobs
         SET status = 'completed', locked_until = NULL, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(new Date().toISOString(), jobId);
  }

  public markJobRetryOrDeadLetter(
    jobId: string,
    errorMessage: string,
    retryDelaySeconds: number = 15,
  ): LearningJobStatus {
    const row = this.db
      .prepare(
        "SELECT attempts, max_attempts FROM memory_learning_jobs WHERE id = ?",
      )
      .get(jobId) as { attempts: number; max_attempts: number } | undefined;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const exhausted = !row || row.attempts >= row.max_attempts;
    const nextStatus: LearningJobStatus = exhausted
      ? "dead_letter"
      : "failed_retry";
    const nextRetryAt = exhausted
      ? null
      : new Date(nowMs + retryDelaySeconds * 1000).toISOString();

    this.db
      .prepare(
        `UPDATE memory_learning_jobs
         SET status = ?, locked_until = NULL, next_retry_at = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextStatus, nextRetryAt, errorMessage.slice(0, 500), now, jobId);

    return nextStatus;
  }

  public recordEvent(input: {
    userId: string;
    jobId?: string | null;
    eventType: LearningEventType;
    claimId?: string | null;
    actorKind: LearningEventActorKind;
    provenanceSource?: ProvenanceSource | null;
    summary: string;
  }): MemoryLearningEventDTO {
    const id = `mevt_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_learning_events (
          id, user_id, job_id, event_type, claim_id, actor_kind,
          provenance_source, summary, redacted_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.userId,
        input.jobId ?? null,
        input.eventType,
        input.claimId ?? null,
        input.actorKind,
        input.provenanceSource ?? null,
        input.summary.slice(0, 500),
        now,
      );
    const row = this.db
      .prepare("SELECT * FROM memory_learning_events WHERE id = ?")
      .get(id) as any;
    return mapEventRow(row);
  }

  public listEvents(
    userId: string,
    limit: number = 100,
  ): MemoryLearningEventDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_learning_events
         WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(userId, limit) as any[];
    return rows.map(mapEventRow);
  }

  public redactEventsForClaim(userId: string, claimId: string): number {
    const now = new Date().toISOString();
    const info = this.db
      .prepare(
        `UPDATE memory_learning_events
         SET summary = '[REDACTED_HARD_FORGET]', redacted_at = ?
         WHERE user_id = ? AND claim_id = ?`,
      )
      .run(now, userId, claimId);
    return Number(info.changes || 0);
  }

  public enqueueIndexOutbox(input: {
    userId: string;
    claimId: string;
    action: "upsert_index" | "delete_index" | "rebuild_all";
  }): MemoryIndexOutboxItemDTO {
    const id = `cobx_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_claim_index_outbox (
          id, user_id, claim_id, action, status, attempts, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, NULL, ?, ?)`,
      )
      .run(id, input.userId, input.claimId, input.action, now, now);
    const row = this.db
      .prepare("SELECT * FROM memory_claim_index_outbox WHERE id = ?")
      .get(id) as any;
    return mapOutboxRow(row);
  }

  public listUnresolvedIndexOutbox(
    userId?: string,
    limit: number = 200,
  ): MemoryIndexOutboxItemDTO[] {
    const rows = userId
      ? (this.db
          .prepare(
            `SELECT * FROM memory_claim_index_outbox
             WHERE user_id = ? AND status IN ('pending', 'failed')
             ORDER BY created_at ASC LIMIT ?`,
          )
          .all(userId, limit) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM memory_claim_index_outbox
             WHERE status IN ('pending', 'failed')
             ORDER BY created_at ASC LIMIT ?`,
          )
          .all(limit) as any[]);
    return rows.map(mapOutboxRow);
  }
}
