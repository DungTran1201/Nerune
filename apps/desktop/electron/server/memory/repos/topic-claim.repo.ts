import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ClaimLifecycleState,
  MemoryClaimDTO,
  MemoryTopicDTO,
  PrivacyClassification,
  ProvenanceSource,
  TopicDomainKind,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";

function mapTopicRow(r: any): MemoryTopicDTO {
  return {
    id: r.id,
    userId: r.user_id,
    canonicalKey: r.canonical_key,
    label: r.label,
    domainKind: r.domain_kind as TopicDomainKind,
    needsConsolidation: Boolean(r.needs_consolidation),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapClaimRow(r: any): MemoryClaimDTO {
  return {
    id: r.id,
    userId: r.user_id,
    topicId: r.topic_id,
    learnedByAgentId: r.learned_by_agent_id ?? null,
    statement: r.statement,
    normalizedHash: r.normalized_hash,
    subjectSlot: r.subject_slot ?? null,
    provenanceSource: r.provenance_source as ProvenanceSource,
    trustState: r.trust_state as TrustState,
    lifecycleState: r.lifecycle_state as ClaimLifecycleState,
    visibilityScope: r.visibility_scope as VisibilityScope,
    privacyClassification: r.privacy_classification as PrivacyClassification,
    confidence: Number(r.confidence),
    importance: Number(r.importance),
    salienceScore: Number(r.salience_score),
    accessCount: Number(r.access_count || 0),
    validFrom: r.valid_from,
    validUntil: r.valid_until ?? null,
    purgeAfterAt: r.purge_after_at ?? null,
    legacyNeuronId: r.legacy_neuron_id ?? null,
    legacyMemoryId: r.legacy_memory_id ?? null,
    lastAccessedAt: r.last_accessed_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface ClaimListFilter {
  topicId?: string;
  trustState?: TrustState;
  lifecycleState?: ClaimLifecycleState | "all_non_purged";
  visibilityScope?: VisibilityScope;
  includeUserPrivate?: boolean;
  query?: string;
  orderBy?: "recent" | "importance";
  limit?: number;
  offset?: number;
}

export class TopicClaimRepository {
  constructor(private readonly db: DatabaseSync) {}

  public getTopicByKey(
    userId: string,
    canonicalKey: string,
  ): MemoryTopicDTO | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_topics WHERE user_id = ? AND canonical_key = ?",
      )
      .get(userId, canonicalKey) as any;
    return row ? mapTopicRow(row) : null;
  }

  public getTopicById(userId: string, topicId: string): MemoryTopicDTO | null {
    const row = this.db
      .prepare("SELECT * FROM memory_topics WHERE user_id = ? AND id = ?")
      .get(userId, topicId) as any;
    return row ? mapTopicRow(row) : null;
  }

  public upsertTopic(input: {
    userId: string;
    canonicalKey: string;
    label: string;
    domainKind: TopicDomainKind;
    needsConsolidation?: boolean;
  }): MemoryTopicDTO {
    const existing = this.getTopicByKey(input.userId, input.canonicalKey);
    const now = new Date().toISOString();
    if (existing) {
      if (input.label && input.label !== existing.label) {
        this.db
          .prepare(
            "UPDATE memory_topics SET label = ?, updated_at = ? WHERE user_id = ? AND id = ?",
          )
          .run(input.label, now, input.userId, existing.id);
      }
      return this.getTopicById(input.userId, existing.id)!;
    }

    const id = `top_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO memory_topics (
          id, user_id, canonical_key, label, domain_kind, needs_consolidation, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.canonicalKey,
        input.label,
        input.domainKind,
        input.needsConsolidation ? 1 : 0,
        now,
        now,
      );
    return this.getTopicById(input.userId, id)!;
  }

  public listTopics(userId: string, limit: number = 200): MemoryTopicDTO[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_topics WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?",
      )
      .all(userId, limit) as any[];
    return rows.map(mapTopicRow);
  }

  public insertClaim(
    input: Omit<
      MemoryClaimDTO,
      "id" | "accessCount" | "lastAccessedAt" | "createdAt" | "updatedAt"
    > & { id?: string; createdAt?: string; updatedAt?: string },
  ): MemoryClaimDTO {
    const id = input.id || `clm_${crypto.randomUUID()}`;
    const now = input.createdAt || new Date().toISOString();
    const updatedAt = input.updatedAt || now;
    this.db
      .prepare(
        `INSERT INTO memory_claims (
          id, user_id, topic_id, learned_by_agent_id, statement, normalized_hash,
          subject_slot, provenance_source, trust_state, lifecycle_state,
          visibility_scope, privacy_classification, confidence, importance,
          salience_score, access_count, valid_from, valid_until, purge_after_at,
          legacy_neuron_id, legacy_memory_id, last_accessed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.topicId,
        input.learnedByAgentId ?? null,
        input.statement,
        input.normalizedHash,
        input.subjectSlot ?? null,
        input.provenanceSource,
        input.trustState,
        input.lifecycleState,
        input.visibilityScope,
        input.privacyClassification,
        input.confidence,
        input.importance,
        input.salienceScore,
        input.validFrom,
        input.validUntil ?? null,
        input.purgeAfterAt ?? null,
        input.legacyNeuronId ?? null,
        input.legacyMemoryId ?? null,
        now,
        updatedAt,
      );
    return this.getClaimById(input.userId, id)!;
  }

  public getClaimById(userId: string, claimId: string): MemoryClaimDTO | null {
    const row = this.db
      .prepare("SELECT * FROM memory_claims WHERE user_id = ? AND id = ?")
      .get(userId, claimId) as any;
    return row ? mapClaimRow(row) : null;
  }

  public getClaimByLegacyNeuronId(
    userId: string,
    neuronId: string,
  ): MemoryClaimDTO | null {
    const row = this.db
      .prepare(
        "SELECT * FROM memory_claims WHERE user_id = ? AND legacy_neuron_id = ?",
      )
      .get(userId, neuronId) as any;
    return row ? mapClaimRow(row) : null;
  }

  public findActiveByHash(
    userId: string,
    normalizedHash: string,
  ): MemoryClaimDTO | null {
    const row = this.db
      .prepare(
        `SELECT * FROM memory_claims
         WHERE user_id = ? AND normalized_hash = ? AND lifecycle_state = 'active'
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(userId, normalizedHash) as any;
    return row ? mapClaimRow(row) : null;
  }

  public findActiveBySlot(
    userId: string,
    subjectSlot: string,
  ): MemoryClaimDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_claims
         WHERE user_id = ? AND subject_slot = ? AND lifecycle_state = 'active'
         ORDER BY updated_at DESC`,
      )
      .all(userId, subjectSlot) as any[];
    return rows.map(mapClaimRow);
  }

  public listClaims(
    userId: string,
    filter: ClaimListFilter = {},
  ): MemoryClaimDTO[] {
    let sql = "SELECT * FROM memory_claims WHERE user_id = ?";
    const params: any[] = [userId];

    if (filter.lifecycleState && filter.lifecycleState !== "all_non_purged") {
      sql += " AND lifecycle_state = ?";
      params.push(filter.lifecycleState);
    } else {
      sql += " AND lifecycle_state <> 'purged'";
    }

    if (filter.topicId) {
      sql += " AND topic_id = ?";
      params.push(filter.topicId);
    }
    if (filter.trustState) {
      sql += " AND trust_state = ?";
      params.push(filter.trustState);
    }
    if (filter.visibilityScope) {
      sql += " AND visibility_scope = ?";
      params.push(filter.visibilityScope);
    } else if (filter.includeUserPrivate === false) {
      sql += " AND visibility_scope <> 'user_private'";
    }
    if (filter.query && filter.query.trim()) {
      sql += " AND (statement LIKE ? OR COALESCE(subject_slot, '') LIKE ?)";
      const like = `%${filter.query.trim()}%`;
      params.push(like, like);
    }

    if (filter.orderBy === "importance") {
      sql +=
        " ORDER BY (importance * 0.4 + salience_score * 0.3 + confidence * 0.2 + MIN(access_count, 10) * 0.015 + CASE WHEN provenance_source = 'user_direct' THEN 0.15 ELSE 0 END) DESC, updated_at DESC";
    } else {
      sql += " ORDER BY updated_at DESC";
    }
    const limit =
      filter.limit && filter.limit > 0 ? Math.min(2000, filter.limit) : 120;
    const offset =
      filter.offset && filter.offset >= 0 ? Math.floor(filter.offset) : 0;
    sql += " LIMIT ? OFFSET ?";
    params.push(limit, offset);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map(mapClaimRow);
  }

  /**
   * Fetches specific claims by IDs in bounded SQLite IN-clause chunks (used for FTS5-first hydration).
   */
  public getClaimsByIds(userId: string, claimIds: string[]): MemoryClaimDTO[] {
    if (claimIds.length === 0) return [];
    const uniqueIds = [...new Set(claimIds)];
    const out: MemoryClaimDTO[] = [];
    const CHUNK = 200;
    for (let i = 0; i < uniqueIds.length; i += CHUNK) {
      const slice = uniqueIds.slice(i, i + CHUNK);
      const rows = this.db
        .prepare(
          `SELECT * FROM memory_claims
           WHERE user_id = ? AND id IN (${slice.map(() => "?").join(",")})`,
        )
        .all(userId, ...slice) as any[];
      for (const r of rows) out.push(mapClaimRow(r));
    }
    return out;
  }

  /**
   * Paginated cursor/offset scan across claims without silent truncation.
   */
  public listClaimsPage(
    userId: string,
    opts: {
      lifecycleState?: ClaimLifecycleState | "all_non_purged";
      limit?: number;
      offset?: number;
    } = {},
  ): MemoryClaimDTO[] {
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 250));
    const offset = Math.max(0, Math.floor(opts.offset ?? 0));
    const whereState =
      opts.lifecycleState && opts.lifecycleState !== "all_non_purged"
        ? "lifecycle_state = ?"
        : "lifecycle_state <> 'purged'";
    const params: any[] = [userId];
    if (opts.lifecycleState && opts.lifecycleState !== "all_non_purged") {
      params.push(opts.lifecycleState);
    }
    params.push(limit, offset);
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_claims
         WHERE user_id = ? AND ${whereState}
         ORDER BY id ASC LIMIT ? OFFSET ?`,
      )
      .all(...params) as any[];
    return rows.map(mapClaimRow);
  }

  public listIndexedFtsClaimIds(userId: string): Set<string> {
    const rows = this.db
      .prepare("SELECT claim_id FROM memory_claims_fts WHERE user_id = ?")
      .all(userId) as Array<{ claim_id: string }>;
    return new Set(rows.map((r) => r.claim_id));
  }

  public upsertFtsEntry(input: {
    claimId: string;
    userId: string;
    topicLabel: string;
    statement: string;
    subjectSlot?: string | null;
  }): void {
    this.deleteFtsEntry(input.claimId);
    this.db
      .prepare(
        `INSERT INTO memory_claims_fts (claim_id, user_id, topic_label, statement, subject_slot)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        input.claimId,
        input.userId,
        input.topicLabel,
        input.statement,
        input.subjectSlot ?? "",
      );
  }

  public deleteFtsEntry(claimId: string): void {
    this.db
      .prepare("DELETE FROM memory_claims_fts WHERE claim_id = ?")
      .run(claimId);
  }

  public searchFts(
    userId: string,
    ftsQuery: string,
    limit: number = 30,
  ): Array<{ claimId: string; rank: number }> {
    const clean = ftsQuery
      .replace(/[^\p{L}\p{N}_-]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter((t) => t.length >= 2)
      .map((t) => `"${t.replace(/"/g, "")}"`)
      .join(" OR ");
    if (!clean) return [];

    const rows = this.db
      .prepare(
        `SELECT claim_id, bm25(memory_claims_fts) AS rank
         FROM memory_claims_fts
         WHERE user_id = ? AND memory_claims_fts MATCH ?
         ORDER BY rank ASC LIMIT ?`,
      )
      .all(userId, clean, limit) as Array<{ claim_id: string; rank: number }>;

    return rows.map((r) => ({
      claimId: r.claim_id,
      rank: Number(r.rank),
    }));
  }

  public pruneOrphanTopics(userId: string): number {
    const info = this.db
      .prepare(
        `DELETE FROM memory_topics
         WHERE user_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM memory_claims c WHERE c.topic_id = memory_topics.id
           )`,
      )
      .run(userId);
    return Number(info.changes || 0);
  }
}
