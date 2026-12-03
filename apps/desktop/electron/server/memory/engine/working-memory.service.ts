import type {
  WorkingMemoryEntryDTO,
  WorkingMemoryProposalDTO,
} from "@vrm/platform-contracts";
import type { DatabaseSync } from "node:sqlite";
import type { LearningJobRepository } from "../repos/learning-job.repo.js";
import type { WorkingMemoryRepository } from "../repos/working-memory.repo.js";

const MAX_ACTIVE_PER_CONVERSATION = 15;

export class WorkingMemoryService {
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: DatabaseSync,
    private readonly wmRepo: WorkingMemoryRepository,
    private readonly jobRepo: LearningJobRepository,
  ) {}

  public startPeriodicSweep(intervalMs: number = 15 * 60_000): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      try {
        this.sweepExpired();
      } catch {
        // Ignore transient sweep contention
      }
    }, intervalMs);
    this.sweepTimer.unref?.();
  }

  public stop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  public upsertProposals(
    userId: string,
    conversationId: string,
    agentId: string | null,
    proposals: WorkingMemoryProposalDTO[],
    jobId?: string | null,
  ): WorkingMemoryEntryDTO[] {
    if (!proposals || proposals.length === 0) return [];

    const saved: WorkingMemoryEntryDTO[] = [];
    for (const prop of proposals) {
      if (!prop.content || !prop.content.trim()) continue;
      const entry = this.wmRepo.upsertEntry({
        userId,
        conversationId,
        agentId,
        scopeKind: prop.scopeKind,
        content: prop.content,
        salienceScore: prop.salienceScore,
        ttlSeconds: prop.ttlSeconds,
      });
      saved.push(entry);
    }

    // Evict lowest-salience/oldest rows if conversation exceeds cap
    const active = this.wmRepo.listActive(
      userId,
      conversationId,
      new Date().toISOString(),
      100,
    );
    if (active.length > MAX_ACTIVE_PER_CONVERSATION) {
      const toDelete = active.slice(MAX_ACTIVE_PER_CONVERSATION);
      const delStmt = this.db.prepare(
        "DELETE FROM working_memory_entries WHERE user_id = ? AND id = ?",
      );
      for (const extra of toDelete) {
        delStmt.run(userId, extra.id);
      }
    }

    if (saved.length > 0) {
      this.jobRepo.recordEvent({
        userId,
        jobId: jobId ?? null,
        eventType: "working_mem_updated",
        actorKind: "router",
        summary: `Updated ${saved.length} working memory entry(ies) for session.`,
      });
    }

    return saved;
  }

  public listActiveForContext(
    userId: string,
    conversationId?: string,
    nowIso?: string,
    limit: number = 8,
  ): WorkingMemoryEntryDTO[] {
    return this.wmRepo.listActive(userId, conversationId, nowIso, limit);
  }

  public sweepExpired(nowIso?: string): number {
    return this.wmRepo.purgeExpired(nowIso);
  }
}
