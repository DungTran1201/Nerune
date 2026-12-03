import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  EpistemicStatus,
  IndexOutboxEntry,
  MemoryProvenance,
  Neuron,
  NeuronCategory,
  NeuronLifecycleStatus,
  NeuronVersionRecord,
  PrivacyClassification,
  ProvenanceSourceKind,
  Synapse,
  SynapseDirection,
  SynapseRelationshipType,
} from "@vrm/platform-contracts";

function mapNeuronRow(r: any): Neuron {
  let tags: string[] = [];
  try {
    tags = JSON.parse(r.topic_tags_json || "[]");
    if (!Array.isArray(tags)) tags = [];
  } catch {
    tags = [];
  }
  return {
    id: r.id,
    userId: r.user_id,
    agentId: r.agent_id ?? null,
    legacyMemoryId: r.legacy_memory_id ?? null,
    content: r.content,
    normalizedContent: r.normalized_content,
    contentHash: r.content_hash,
    summary: r.summary,
    contentType: (r.content_type || "text") as "text" | "structured_fact",
    category: r.category as NeuronCategory,
    subjectKey: r.subject_key ?? null,
    topicTags: tags,
    confidence: Number(r.confidence),
    importance: Number(r.importance),
    epistemicStatus: r.epistemic_status as EpistemicStatus,
    lifecycleStatus: r.lifecycle_status as NeuronLifecycleStatus,
    privacyClassification: r.privacy_classification as PrivacyClassification,
    sourceType: r.source_type || "manual",
    version: Number(r.version),
    accessCount: Number(r.access_count || 0),
    validFrom: r.valid_from,
    validUntil: r.valid_until ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastAccessedAt: r.last_accessed_at ?? null,
    deletedAt: r.deleted_at ?? null,
  };
}

function mapSynapseRow(r: any): Synapse {
  return {
    id: r.id,
    userId: r.user_id,
    sourceNeuronId: r.source_neuron_id,
    targetNeuronId: r.target_neuron_id,
    relationshipType: r.relationship_type as SynapseRelationshipType,
    direction: (r.direction || "directed") as SynapseDirection,
    weight: Number(r.weight),
    confidence: Number(r.confidence),
    provenanceSummary: r.provenance_summary || "",
    lifecycleStatus: r.lifecycle_status as "active" | "archived" | "deleted",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface NeuronListFilter {
  agentId?: string;
  strictAgentOnly?: boolean;
  category?: NeuronCategory;
  epistemicStatus?: EpistemicStatus;
  lifecycleStatus?: NeuronLifecycleStatus | "all_non_deleted";
  query?: string;
  limit?: number;
  offset?: number;
}

export class NeuronRepository {
  constructor(private readonly db: DatabaseSync) {}

  public getById(userId: string, id: string): Neuron | null {
    const row = this.db
      .prepare("SELECT * FROM memory_neurons WHERE user_id = ? AND id = ?")
      .get(userId, id) as any;
    return row ? mapNeuronRow(row) : null;
  }

  public getByLegacyMemoryId(
    userId: string,
    legacyMemoryId: string,
  ): Neuron | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_neurons WHERE user_id = ? AND legacy_memory_id = ?",
      )
      .get(userId, legacyMemoryId) as any;
    return row ? mapNeuronRow(row) : null;
  }

  public getByIds(userId: string, ids: string[]): Neuron[] {
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_neurons WHERE user_id = ? AND id IN (${placeholders})`,
      )
      .all(userId, ...ids) as any[];
    return rows.map(mapNeuronRow);
  }

  public findActiveByHash(
    userId: string,
    contentHash: string,
    agentId?: string | null,
  ): Neuron | null {
    const row = agentId
      ? (this.db
          .prepare(
            `SELECT * FROM memory_neurons
             WHERE user_id = ? AND content_hash = ? AND lifecycle_status = 'active'
               AND (agent_id IS NULL OR agent_id = ?)
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(userId, contentHash, agentId) as any)
      : (this.db
          .prepare(
            `SELECT * FROM memory_neurons
             WHERE user_id = ? AND content_hash = ? AND lifecycle_status = 'active' AND agent_id IS NULL
             ORDER BY updated_at DESC LIMIT 1`,
          )
          .get(userId, contentHash) as any);
    return row ? mapNeuronRow(row) : null;
  }

  public findActiveBySubjectKey(
    userId: string,
    subjectKey: string,
    agentId?: string | null,
  ): Neuron[] {
    const rows = agentId
      ? (this.db
          .prepare(
            `SELECT * FROM memory_neurons
             WHERE user_id = ? AND subject_key = ? AND lifecycle_status = 'active'
               AND (agent_id IS NULL OR agent_id = ?)
             ORDER BY updated_at DESC`,
          )
          .all(userId, subjectKey, agentId) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM memory_neurons
             WHERE user_id = ? AND subject_key = ? AND lifecycle_status = 'active'
             ORDER BY updated_at DESC`,
          )
          .all(userId, subjectKey) as any[]);
    return rows.map(mapNeuronRow);
  }

  public listByUser(userId: string, filter: NeuronListFilter = {}): Neuron[] {
    let sql = "SELECT * FROM memory_neurons WHERE user_id = ?";
    const params: any[] = [userId];

    if (filter.lifecycleStatus === "all_non_deleted") {
      sql += " AND lifecycle_status <> 'deleted'";
    } else if (filter.lifecycleStatus) {
      sql += " AND lifecycle_status = ?";
      params.push(filter.lifecycleStatus);
    } else {
      sql += " AND lifecycle_status <> 'deleted'";
    }

    if (filter.agentId) {
      if (filter.strictAgentOnly) {
        sql += " AND agent_id = ?";
        params.push(filter.agentId);
      } else {
        sql += " AND (agent_id IS NULL OR agent_id = ?)";
        params.push(filter.agentId);
      }
    }

    if (filter.category) {
      sql += " AND category = ?";
      params.push(filter.category);
    }

    if (filter.epistemicStatus) {
      sql += " AND epistemic_status = ?";
      params.push(filter.epistemicStatus);
    }

    if (filter.query && filter.query.trim()) {
      sql +=
        " AND (LOWER(content) LIKE ? OR LOWER(summary) LIKE ? OR LOWER(COALESCE(subject_key, '')) LIKE ?)";
      const q = `%${filter.query.trim().toLowerCase()}%`;
      params.push(q, q, q);
    }

    sql += " ORDER BY importance DESC, updated_at DESC";
    if (filter.limit && filter.limit > 0) {
      sql += " LIMIT ?";
      params.push(filter.limit);
      if (filter.offset && filter.offset > 0) {
        sql += " OFFSET ?";
        params.push(filter.offset);
      }
    }

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map(mapNeuronRow);
  }

  public countByUser(userId: string): {
    total: number;
    active: number;
    superseded: number;
    archived: number;
    candidate: number;
    confirmed: number;
  } {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN lifecycle_status = 'active' THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN lifecycle_status = 'superseded' THEN 1 ELSE 0 END) AS superseded,
           SUM(CASE WHEN lifecycle_status = 'archived' THEN 1 ELSE 0 END) AS archived,
           SUM(CASE WHEN epistemic_status IN ('candidate', 'inferred') AND lifecycle_status = 'active' THEN 1 ELSE 0 END) AS candidate,
           SUM(CASE WHEN epistemic_status = 'confirmed' AND lifecycle_status = 'active' THEN 1 ELSE 0 END) AS confirmed
         FROM memory_neurons
         WHERE user_id = ? AND lifecycle_status <> 'deleted'`,
      )
      .get(userId) as any;
    return {
      total: Number(row?.total || 0),
      active: Number(row?.active || 0),
      superseded: Number(row?.superseded || 0),
      archived: Number(row?.archived || 0),
      candidate: Number(row?.candidate || 0),
      confirmed: Number(row?.confirmed || 0),
    };
  }

  public insert(neuron: Neuron): void {
    this.db
      .prepare(
        `INSERT INTO memory_neurons (
          id, user_id, agent_id, legacy_memory_id, content, normalized_content,
          content_hash, summary, content_type, category, subject_key, topic_tags_json,
          confidence, importance, epistemic_status, lifecycle_status, privacy_classification,
          source_type, version, access_count, valid_from, valid_until,
          created_at, updated_at, last_accessed_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        neuron.id,
        neuron.userId,
        neuron.agentId,
        neuron.legacyMemoryId,
        neuron.content,
        neuron.normalizedContent,
        neuron.contentHash,
        neuron.summary,
        neuron.contentType,
        neuron.category,
        neuron.subjectKey,
        JSON.stringify(neuron.topicTags),
        neuron.confidence,
        neuron.importance,
        neuron.epistemicStatus,
        neuron.lifecycleStatus,
        neuron.privacyClassification,
        neuron.sourceType,
        neuron.version,
        neuron.accessCount,
        neuron.validFrom,
        neuron.validUntil,
        neuron.createdAt,
        neuron.updatedAt,
        neuron.lastAccessedAt,
        neuron.deletedAt,
      );
  }

  public update(neuron: Neuron): void {
    this.db
      .prepare(
        `UPDATE memory_neurons SET
          content = ?, normalized_content = ?, content_hash = ?, summary = ?,
          category = ?, subject_key = ?, topic_tags_json = ?,
          confidence = ?, importance = ?, epistemic_status = ?, lifecycle_status = ?,
          privacy_classification = ?, version = ?, access_count = ?,
          valid_until = ?, updated_at = ?, last_accessed_at = ?, deleted_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        neuron.content,
        neuron.normalizedContent,
        neuron.contentHash,
        neuron.summary,
        neuron.category,
        neuron.subjectKey,
        JSON.stringify(neuron.topicTags),
        neuron.confidence,
        neuron.importance,
        neuron.epistemicStatus,
        neuron.lifecycleStatus,
        neuron.privacyClassification,
        neuron.version,
        neuron.accessCount,
        neuron.validUntil,
        neuron.updatedAt,
        neuron.lastAccessedAt,
        neuron.deletedAt,
        neuron.userId,
        neuron.id,
      );
  }

  public touchAccess(
    userId: string,
    neuronIds: string[],
    timestamp: string,
  ): void {
    if (!neuronIds.length) return;
    const stmt = this.db.prepare(
      `UPDATE memory_neurons
       SET access_count = access_count + 1, last_accessed_at = ?
       WHERE user_id = ? AND id = ?`,
    );
    for (const id of neuronIds) {
      stmt.run(timestamp, userId, id);
    }
  }

  public hardDelete(userId: string, id: string): void {
    this.db
      .prepare("DELETE FROM memory_neurons WHERE user_id = ? AND id = ?")
      .run(userId, id);
  }

  public clearByUser(userId: string, agentId?: string): void {
    if (agentId) {
      this.db
        .prepare(
          "DELETE FROM memory_neurons WHERE user_id = ? AND agent_id = ?",
        )
        .run(userId, agentId);
    } else {
      this.db
        .prepare("DELETE FROM memory_neurons WHERE user_id = ?")
        .run(userId);
    }
  }

  public listAllActiveGlobal(): Neuron[] {
    const rows = this.db
      .prepare("SELECT * FROM memory_neurons WHERE lifecycle_status = 'active'")
      .all() as any[];
    return rows.map(mapNeuronRow);
  }
}

export class SynapseRepository {
  constructor(private readonly db: DatabaseSync) {}

  public getById(userId: string, id: string): Synapse | null {
    const row = this.db
      .prepare("SELECT * FROM memory_synapses WHERE user_id = ? AND id = ?")
      .get(userId, id) as any;
    return row ? mapSynapseRow(row) : null;
  }

  public upsertSynapse(input: {
    userId: string;
    sourceNeuronId: string;
    targetNeuronId: string;
    relationshipType: SynapseRelationshipType;
    direction?: SynapseDirection;
    weight?: number;
    confidence?: number;
    provenanceSummary?: string;
  }): Synapse {
    const now = new Date().toISOString();
    const existing = this.db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE user_id = ? AND source_neuron_id = ? AND target_neuron_id = ? AND relationship_type = ?`,
      )
      .get(
        input.userId,
        input.sourceNeuronId,
        input.targetNeuronId,
        input.relationshipType,
      ) as any;

    if (existing) {
      const nextWeight = Math.min(
        1,
        Math.max(
          Number(existing.weight),
          input.weight ?? Number(existing.weight),
        ),
      );
      const nextConf = Math.min(
        1,
        Math.max(
          Number(existing.confidence),
          input.confidence ?? Number(existing.confidence),
        ),
      );
      this.db
        .prepare(
          `UPDATE memory_synapses
           SET weight = ?, confidence = ?, lifecycle_status = 'active',
               provenance_summary = COALESCE(NULLIF(?, ''), provenance_summary), updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(
          nextWeight,
          nextConf,
          input.provenanceSummary ?? "",
          now,
          input.userId,
          existing.id,
        );
      return this.getById(input.userId, existing.id)!;
    }

    const id = `syn_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO memory_synapses (
          id, user_id, source_neuron_id, target_neuron_id, relationship_type,
          direction, weight, confidence, provenance_summary, lifecycle_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.sourceNeuronId,
        input.targetNeuronId,
        input.relationshipType,
        input.direction ?? "directed",
        input.weight ?? 0.75,
        input.confidence ?? 0.85,
        input.provenanceSummary ?? "",
        now,
        now,
      );
    return this.getById(input.userId, id)!;
  }

  public findBetween(
    userId: string,
    neuronA: string,
    neuronB: string,
  ): Synapse[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE user_id = ? AND lifecycle_status = 'active'
           AND ((source_neuron_id = ? AND target_neuron_id = ?)
             OR (source_neuron_id = ? AND target_neuron_id = ?))`,
      )
      .all(userId, neuronA, neuronB, neuronB, neuronA) as any[];
    return rows.map(mapSynapseRow);
  }

  public listByNeuron(userId: string, neuronId: string): Synapse[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE user_id = ? AND lifecycle_status <> 'deleted'
           AND (source_neuron_id = ? OR target_neuron_id = ?)
         ORDER BY weight DESC, updated_at DESC`,
      )
      .all(userId, neuronId, neuronId) as any[];
    return rows.map(mapSynapseRow);
  }

  public listConnectedToAny(userId: string, neuronIds: string[]): Synapse[] {
    if (!neuronIds.length) return [];
    const placeholders = neuronIds.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE user_id = ? AND lifecycle_status = 'active'
           AND (source_neuron_id IN (${placeholders}) OR target_neuron_id IN (${placeholders}))`,
      )
      .all(userId, ...neuronIds, ...neuronIds) as any[];
    return rows.map(mapSynapseRow);
  }

  public listByUser(userId: string, limit: number = 300): Synapse[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_synapses
         WHERE user_id = ? AND lifecycle_status = 'active'
         ORDER BY weight DESC, updated_at DESC LIMIT ?`,
      )
      .all(userId, limit) as any[];
    return rows.map(mapSynapseRow);
  }

  public archiveForNeuron(userId: string, neuronId: string): void {
    this.db
      .prepare(
        `UPDATE memory_synapses SET lifecycle_status = 'deleted', updated_at = ?
         WHERE user_id = ? AND (source_neuron_id = ? OR target_neuron_id = ?)`,
      )
      .run(new Date().toISOString(), userId, neuronId, neuronId);
  }

  public deleteById(userId: string, id: string): boolean {
    const res = this.db
      .prepare("DELETE FROM memory_synapses WHERE user_id = ? AND id = ?")
      .run(userId, id);
    return Number(res.changes || 0) > 0;
  }
}

export class MemorySourceRepository {
  constructor(private readonly db: DatabaseSync) {}

  public findByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): MemoryProvenance | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_provenance WHERE user_id = ? AND idempotency_key = ? LIMIT 1",
      )
      .get(userId, idempotencyKey) as any;
    return row ? this.mapProvenance(row) : null;
  }

  public addProvenance(input: {
    userId: string;
    neuronId: string;
    sourceKind: ProvenanceSourceKind;
    conversationId?: string | null;
    messageId?: string | null;
    idempotencyKey?: string | null;
    actor: "user" | "ai_extractor" | "system";
    excerpt?: string;
    createdAt?: string;
  }): MemoryProvenance {
    const id = `prv_${crypto.randomUUID()}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_provenance (
          id, user_id, neuron_id, source_kind, conversation_id, message_id,
          idempotency_key, actor, excerpt, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.neuronId,
        input.sourceKind,
        input.conversationId ?? null,
        input.messageId ?? null,
        input.idempotencyKey ?? null,
        input.actor,
        (input.excerpt ?? "").slice(0, 500),
        createdAt,
      );
    return {
      id,
      userId: input.userId,
      neuronId: input.neuronId,
      sourceKind: input.sourceKind,
      conversationId: input.conversationId ?? null,
      messageId: input.messageId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      actor: input.actor,
      excerpt: (input.excerpt ?? "").slice(0, 500),
      createdAt,
    };
  }

  public listProvenance(userId: string, neuronId: string): MemoryProvenance[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_provenance WHERE user_id = ? AND neuron_id = ? ORDER BY created_at DESC",
      )
      .all(userId, neuronId) as any[];
    return rows.map((r) => this.mapProvenance(r));
  }

  public listAllProvenanceByUser(userId: string): MemoryProvenance[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_provenance WHERE user_id = ? ORDER BY created_at DESC",
      )
      .all(userId) as any[];
    return rows.map((r) => this.mapProvenance(r));
  }

  public addVersion(input: {
    userId: string;
    neuronId: string;
    version: number;
    content: string;
    confidence: number;
    epistemicStatus: EpistemicStatus;
    lifecycleStatus: NeuronLifecycleStatus;
    changeReason: string;
    createdAt?: string;
  }): NeuronVersionRecord {
    const id = `ver_${crypto.randomUUID()}`;
    const createdAt = input.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_neuron_versions (
          id, user_id, neuron_id, version, content, confidence,
          epistemic_status, lifecycle_status, change_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.neuronId,
        input.version,
        input.content,
        input.confidence,
        input.epistemicStatus,
        input.lifecycleStatus,
        input.changeReason,
        createdAt,
      );
    return {
      id,
      userId: input.userId,
      neuronId: input.neuronId,
      version: input.version,
      content: input.content,
      confidence: input.confidence,
      epistemicStatus: input.epistemicStatus,
      lifecycleStatus: input.lifecycleStatus,
      changeReason: input.changeReason,
      createdAt,
    };
  }

  public listVersions(userId: string, neuronId: string): NeuronVersionRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_neuron_versions WHERE user_id = ? AND neuron_id = ? ORDER BY version DESC",
      )
      .all(userId, neuronId) as any[];
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      neuronId: r.neuron_id,
      version: Number(r.version),
      content: r.content,
      confidence: Number(r.confidence),
      epistemicStatus: r.epistemic_status as EpistemicStatus,
      lifecycleStatus: r.lifecycle_status as NeuronLifecycleStatus,
      changeReason: r.change_reason,
      createdAt: r.created_at,
    }));
  }

  private mapProvenance(r: any): MemoryProvenance {
    return {
      id: r.id,
      userId: r.user_id,
      neuronId: r.neuron_id,
      sourceKind: r.source_kind as ProvenanceSourceKind,
      conversationId: r.conversation_id ?? null,
      messageId: r.message_id ?? null,
      idempotencyKey: r.idempotency_key ?? null,
      actor: (r.actor || "system") as "user" | "ai_extractor" | "system",
      excerpt: r.excerpt || "",
      createdAt: r.created_at,
    };
  }
}

export class MemoryIndexRepository {
  constructor(private readonly db: DatabaseSync) {}

  public upsertEmbedding(input: {
    neuronId: string;
    userId: string;
    modelName: string;
    dimensions: number;
    vector: number[];
    contentHash: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_embeddings (
          neuron_id, user_id, model_name, dimensions, vector_json, content_hash, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(neuron_id) DO UPDATE SET
          model_name = excluded.model_name,
          dimensions = excluded.dimensions,
          vector_json = excluded.vector_json,
          content_hash = excluded.content_hash,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.neuronId,
        input.userId,
        input.modelName,
        input.dimensions,
        JSON.stringify(input.vector),
        input.contentHash,
        now,
      );
  }

  public getEmbeddingsMap(
    userId: string,
    neuronIds: string[],
  ): Map<string, number[]> {
    const map = new Map<string, number[]>();
    if (!neuronIds.length) return map;
    const placeholders = neuronIds.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT neuron_id, vector_json FROM memory_embeddings
         WHERE user_id = ? AND neuron_id IN (${placeholders})`,
      )
      .all(userId, ...neuronIds) as any[];

    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.vector_json);
        if (
          Array.isArray(parsed) &&
          parsed.every((n) => typeof n === "number")
        ) {
          map.set(r.neuron_id, parsed);
        }
      } catch {
        // Corrupted JSON intentionally omitted so caller flags degraded mode and reconcile() repairs it
      }
    }
    return map;
  }

  public deleteEmbedding(userId: string, neuronId: string): void {
    this.db
      .prepare(
        "DELETE FROM memory_embeddings WHERE user_id = ? AND neuron_id = ?",
      )
      .run(userId, neuronId);
  }

  public countEmbeddings(userId?: string): number {
    const row = userId
      ? (this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_embeddings WHERE user_id = ?",
          )
          .get(userId) as any)
      : (this.db
          .prepare("SELECT COUNT(*) AS cnt FROM memory_embeddings")
          .get() as any);
    return Number(row?.cnt || 0);
  }
}

export class MemoryOutboxRepository {
  constructor(private readonly db: DatabaseSync) {}

  public enqueue(input: {
    userId: string;
    neuronId: string;
    operation: "upsert_index" | "delete_index";
  }): IndexOutboxEntry {
    const id = `obx_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO memory_index_outbox (
          id, user_id, neuron_id, operation, status, attempts, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending', 0, NULL, ?, ?)`,
      )
      .run(id, input.userId, input.neuronId, input.operation, now, now);
    return {
      id,
      userId: input.userId,
      neuronId: input.neuronId,
      operation: input.operation,
      status: "pending",
      attempts: 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  public markCompleted(id: string): void {
    this.db
      .prepare(
        `UPDATE memory_index_outbox
         SET status = 'completed', attempts = attempts + 1, last_error = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(new Date().toISOString(), id);
  }

  public markFailed(id: string, errorMessage: string): void {
    this.db
      .prepare(
        `UPDATE memory_index_outbox
         SET status = 'failed', attempts = attempts + 1, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(errorMessage.slice(0, 500), new Date().toISOString(), id);
  }

  public listUnresolved(
    userId?: string,
    limit: number = 200,
  ): IndexOutboxEntry[] {
    const rows = userId
      ? (this.db
          .prepare(
            `SELECT * FROM memory_index_outbox
             WHERE user_id = ? AND status IN ('pending', 'failed')
             ORDER BY created_at ASC LIMIT ?`,
          )
          .all(userId, limit) as any[])
      : (this.db
          .prepare(
            `SELECT * FROM memory_index_outbox
             WHERE status IN ('pending', 'failed')
             ORDER BY created_at ASC LIMIT ?`,
          )
          .all(limit) as any[]);

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      neuronId: r.neuron_id,
      operation: r.operation as "upsert_index" | "delete_index",
      status: r.status as "pending" | "completed" | "failed",
      attempts: Number(r.attempts || 0),
      lastError: r.last_error ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public countStatus(userId?: string): { pending: number; failed: number } {
    const row = userId
      ? (this.db
          .prepare(
            `SELECT
               SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
               SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
             FROM memory_index_outbox WHERE user_id = ?`,
          )
          .get(userId) as any)
      : (this.db
          .prepare(
            `SELECT
               SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
               SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
             FROM memory_index_outbox`,
          )
          .get() as any);
    return {
      pending: Number(row?.pending || 0),
      failed: Number(row?.failed || 0),
    };
  }
}
