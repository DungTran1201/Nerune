import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { MemoryItem } from "@vrm/platform-contracts";
import {
  coerceLegacyCategory,
  computeContentHash,
  normalizeMemoryContent,
} from "../memory/domain.js";
import type { AutonomousMemoryEngine } from "../memory/engine/index.js";
import type { NeuralMemoryFoundation } from "../memory/services.js";

export interface CreateMemoryInput {
  category: MemoryItem["category"];
  content: string;
  agentId?: string;
  confidence?: number;
}

/**
 * Legacy Migration 002/004 Memory compatibility repository.
 * Retained for internal/test bridges while direct `/api/v1/memories` CRUD stays 410-frozen.
 */
export class LegacyMemoryRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly neuralMemory: NeuralMemoryFoundation,
    private readonly autonomousMemory: AutonomousMemoryEngine,
    private readonly hasMigration005Tables: () => boolean,
  ) {}

  public listMemories(
    userId: string,
    options: {
      agentId?: string;
      category?: string;
      query?: string;
      limit?: number;
    } = {},
  ): MemoryItem[] {
    let sql =
      "SELECT id, category, content, confidence, last_recalled_at, created_at, agent_id FROM memories WHERE user_id = ?";
    const params: any[] = [userId];

    if (options.agentId) {
      sql += " AND (agent_id IS NULL OR agent_id = ?)";
      params.push(options.agentId);
    }
    if (options.category) {
      sql += " AND category = ?";
      params.push(options.category);
    }
    if (options.query) {
      sql += " AND content LIKE ?";
      params.push(`%${options.query}%`);
    }

    sql += " ORDER BY created_at DESC";
    if (options.limit && options.limit > 0) {
      sql += " LIMIT ?";
      params.push(options.limit);
    }

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapMemory(r));
  }

  public getMemoryById(userId: string, id: string): MemoryItem | null {
    const r = this.db
      .prepare(
        "SELECT id, category, content, confidence, last_recalled_at, created_at, agent_id FROM memories WHERE user_id = ? AND id = ?",
      )
      .get(userId, id) as any;
    return r ? this.mapMemory(r) : null;
  }

  public createMemory(userId: string, data: CreateMemoryInput): MemoryItem {
    const id = `mem_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const content = data.content.trim();
    if (!content) throw new Error("Memory content cannot be empty");

    const confidence =
      typeof data.confidence === "number" ? data.confidence : 1.0;

    this.db
      .prepare(
        `INSERT INTO memories (id, user_id, agent_id, category, content, confidence, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.agentId || null,
        data.category || "fact",
        content,
        confidence,
        now,
        now,
      );

    this.neuralMemory.neuronService.createOrReinforce(
      userId,
      {
        content,
        category: coerceLegacyCategory(data.category),
        confidence,
        epistemicStatus: "confirmed",
        agentId: data.agentId || null,
        legacyMemoryId: id,
        sourceKind: "manual_user",
        actor: "user",
        idempotencyKey: `legacy_create:${id}`,
      },
      { skipLegacySync: true },
    );

    this.syncLegacyMemoryCreateTo005(userId, id, {
      content,
      category: data.category || "fact",
      agentId: data.agentId || null,
      confidence,
      now,
    });

    return this.getMemoryById(userId, id)!;
  }

  private syncLegacyMemoryCreateTo005(
    userId: string,
    legacyMemoryId: string,
    input: {
      content: string;
      category: string;
      agentId: string | null;
      confidence: number;
      now: string;
    },
  ): void {
    if (!this.hasMigration005Tables()) return;
    const hash = computeContentHash(input.content);
    const domainKind =
      input.category === "preference" ||
      input.category === "habit" ||
      input.category === "fact"
        ? input.category
        : "fact";
    const topic = this.autonomousMemory.topicClaimRepo.upsertTopic({
      userId,
      canonicalKey: `legacy.${domainKind}.${hash.slice(0, 8)}`,
      label: `Legacy ${domainKind} (${hash.slice(0, 8)})`,
      domainKind,
      needsConsolidation: true,
    });
    const claim = this.autonomousMemory.topicClaimRepo.insertClaim({
      userId,
      topicId: topic.id,
      learnedByAgentId: input.agentId,
      statement: input.content,
      normalizedHash: hash,
      subjectSlot: null,
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: input.agentId ? "agent_scoped" : "user_global",
      privacyClassification: "standard",
      confidence: input.confidence,
      importance: 0.78,
      salienceScore: 0.78,
      validFrom: input.now,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId,
      createdAt: input.now,
      updatedAt: input.now,
    });
    this.autonomousMemory.evVerRepo.appendEvidence({
      userId,
      claimId: claim.id,
      provenanceSource: "user_direct",
      sourceKind: "manual_user",
      actor: "user",
      idempotencyKey: `legacy_mem_create:${legacyMemoryId}`,
      stance: "supports",
      excerpt: input.content.slice(0, 400),
      trustDelta: 0.2,
      capturedAt: input.now,
    });
    this.autonomousMemory.topicClaimRepo.upsertFtsEntry({
      claimId: claim.id,
      userId,
      topicLabel: topic.label,
      statement: claim.statement,
      subjectSlot: claim.subjectSlot,
    });
    this.autonomousMemory.indexWorker.upsertClaimEmbedding(claim, topic.label);
  }

  public updateMemory(
    userId: string,
    id: string,
    partial: Partial<MemoryItem>,
  ): MemoryItem {
    const existing = this.getMemoryById(userId, id);
    if (!existing) throw new Error(`Memory not found: ${id}`);

    const now = new Date().toISOString();
    const content =
      partial.content !== undefined ? partial.content.trim() : existing.content;
    const category =
      partial.category !== undefined ? partial.category : existing.category;
    const confidence =
      partial.confidence !== undefined
        ? partial.confidence
        : existing.confidence;

    this.db
      .prepare(
        `UPDATE memories SET content = ?, category = ?, confidence = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(content, category, confidence, now, userId, id);

    const linkedNeuron = this.neuralMemory.neuronRepo.getByLegacyMemoryId(
      userId,
      id,
    );
    if (linkedNeuron && linkedNeuron.lifecycleStatus !== "deleted") {
      this.neuralMemory.neuronService.updateNeuron(
        userId,
        linkedNeuron.id,
        {
          content,
          category: coerceLegacyCategory(category),
          confidence,
          actor: "user",
          changeReason: "legacy_api_update",
        },
        { skipLegacySync: true },
      );
    }

    const linkedClaimRow = this.hasMigration005Tables()
      ? (this.db
          .prepare(
            "SELECT id, topic_id FROM memory_claims WHERE user_id = ? AND legacy_memory_id = ?",
          )
          .get(userId, id) as { id: string; topic_id: string } | undefined)
      : undefined;
    if (linkedClaimRow) {
      const nextHash = computeContentHash(normalizeMemoryContent(content));
      this.db
        .prepare(
          `UPDATE memory_claims
           SET statement = ?, normalized_hash = ?, confidence = ?, updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(content, nextHash, confidence, now, userId, linkedClaimRow.id);
      const updatedClaim = this.autonomousMemory.topicClaimRepo.getClaimById(
        userId,
        linkedClaimRow.id,
      );
      const topic = this.autonomousMemory.topicClaimRepo.getTopicById(
        userId,
        linkedClaimRow.topic_id,
      );
      if (updatedClaim) {
        this.autonomousMemory.topicClaimRepo.upsertFtsEntry({
          claimId: updatedClaim.id,
          userId,
          topicLabel: topic?.label || "Memory",
          statement: updatedClaim.statement,
          subjectSlot: updatedClaim.subjectSlot,
        });
        this.autonomousMemory.indexWorker.upsertClaimEmbedding(
          updatedClaim,
          topic?.label || "Memory",
        );
      }
    }

    return this.getMemoryById(userId, id)!;
  }

  public deleteMemory(userId: string, id: string): void {
    const existing = this.getMemoryById(userId, id);
    if (!existing) throw new Error(`Memory not found: ${id}`);

    const linkedNeuron = this.neuralMemory.neuronRepo.getByLegacyMemoryId(
      userId,
      id,
    );
    if (linkedNeuron) {
      this.neuralMemory.lifecycleService.deleteNeuron(userId, linkedNeuron.id, {
        hard: true,
        skipLegacySync: true,
      });
    }

    const linkedClaimRow = this.hasMigration005Tables()
      ? (this.db
          .prepare(
            "SELECT id FROM memory_claims WHERE user_id = ? AND legacy_memory_id = ?",
          )
          .get(userId, id) as { id: string } | undefined)
      : undefined;
    if (linkedClaimRow) {
      this.deleteClaim005Row(userId, linkedClaimRow.id);
      this.autonomousMemory.topicClaimRepo.pruneOrphanTopics(userId);
    }

    this.db
      .prepare("DELETE FROM memories WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  public clearAllMemories(userId: string, agentId?: string): void {
    this.neuralMemory.lifecycleService.clearVault(userId, agentId, {
      skipLegacySync: true,
    });
    if (this.hasMigration005Tables()) {
      const claimRows = (
        agentId
          ? this.db
              .prepare(
                "SELECT id FROM memory_claims WHERE user_id = ? AND learned_by_agent_id = ?",
              )
              .all(userId, agentId)
          : this.db
              .prepare("SELECT id FROM memory_claims WHERE user_id = ?")
              .all(userId)
      ) as Array<{ id: string }>;

      for (const row of claimRows) {
        this.deleteClaim005Row(userId, row.id);
      }
      this.autonomousMemory.topicClaimRepo.pruneOrphanTopics(userId);
    }

    if (agentId) {
      this.db
        .prepare("DELETE FROM memories WHERE user_id = ? AND agent_id = ?")
        .run(userId, agentId);
    } else {
      this.db.prepare("DELETE FROM memories WHERE user_id = ?").run(userId);
    }
  }

  public searchRelevantMemories(
    userId: string,
    query: string,
    agentId?: string,
    limit: number = 5,
  ): MemoryItem[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 2);

    if (terms.length === 0) {
      return this.listMemories(userId, { agentId, limit });
    }

    const all = this.listMemories(userId, { agentId });
    const scored = all.map((item) => {
      let score = 0;
      const lower = item.content.toLowerCase();
      for (const term of terms) {
        if (lower.includes(term)) score += 1;
      }
      return { item, score };
    });

    const relevant = scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.item);

    if (relevant.length > 0) {
      const now = new Date().toISOString();
      const stmt = this.db.prepare(
        "UPDATE memories SET last_recalled_at = ? WHERE user_id = ? AND id = ?",
      );
      for (const item of relevant) {
        stmt.run(now, userId, item.id);
        item.lastRecalledAt = now;
      }
    }

    return relevant;
  }

  private deleteClaim005Row(userId: string, claimId: string): void {
    this.autonomousMemory.topicClaimRepo.deleteFtsEntry(claimId);
    this.db
      .prepare(
        "DELETE FROM memory_claim_embeddings WHERE user_id = ? AND claim_id = ?",
      )
      .run(userId, claimId);
    this.db
      .prepare("DELETE FROM memory_claims WHERE user_id = ? AND id = ?")
      .run(userId, claimId);
  }

  private mapMemory(r: any): MemoryItem {
    return {
      id: r.id,
      category: r.category,
      content: r.content,
      confidence: r.confidence,
      lastRecalledAt: r.last_recalled_at || undefined,
      createdAt: r.created_at,
      agentId: r.agent_id || undefined,
    };
  }
}
