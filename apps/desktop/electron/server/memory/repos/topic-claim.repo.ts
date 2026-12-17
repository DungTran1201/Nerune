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
import { computeDeterministicEmbedding } from "../indexers.js";
import {
  appendIncrementalSummaryKeywords,
  buildBranchSummaryText,
  computeBatchCentroid,
  computeIncrementalCentroid,
  computeSubBranchSplit,
  deriveTopicTreePath,
  MAX_TREE_DEPTH,
  TOPIC_SPLIT_THRESHOLD,
} from "../tree-hierarchy.js";

export interface TopicRoutingNode extends MemoryTopicDTO {
  centroidVec: Float64Array | null;
}

function mapTopicRow(r: any): MemoryTopicDTO {
  const domainKind = r.domain_kind as TopicDomainKind;
  const derived =
    r.tree_path && r.tree_path !== "/"
      ? null
      : deriveTopicTreePath(domainKind, r.canonical_key);
  return {
    id: r.id,
    userId: r.user_id,
    canonicalKey: r.canonical_key,
    label: r.label,
    domainKind,
    needsConsolidation: Boolean(r.needs_consolidation),
    parentTopicId: r.parent_topic_id ?? null,
    treePath:
      r.tree_path && r.tree_path !== "/" ? r.tree_path : derived!.treePath,
    treeDepth:
      Number(r.tree_depth || 0) > 0 ? Number(r.tree_depth) : derived!.treeDepth,
    activeClaimCount: Number(r.active_claim_count || 0),
    summaryText: typeof r.summary_text === "string" ? r.summary_text : "",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapTopicRoutingRow(r: any): TopicRoutingNode {
  const base = mapTopicRow(r);
  let centroidVec: Float64Array | null = null;
  if (typeof r.centroid_json === "string" && r.centroid_json.length > 2) {
    try {
      const parsed = JSON.parse(r.centroid_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        centroidVec = Float64Array.from(parsed);
      }
    } catch {
      centroidVec = null;
    }
  }
  return {
    ...base,
    centroidVec,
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
    parentTopicId?: string | null;
    treePath?: string;
    treeDepth?: number;
  }): MemoryTopicDTO {
    const existing = this.getTopicByKey(input.userId, input.canonicalKey);
    const now = new Date().toISOString();
    const derived = deriveTopicTreePath(input.domainKind, input.canonicalKey);
    const treePath = input.treePath || derived.treePath;
    const treeDepth = input.treeDepth ?? derived.treeDepth;

    if (existing) {
      const nextLabel =
        input.label && input.label !== existing.label
          ? input.label
          : existing.label;
      const needsTreeBackfill = !existing.treePath || existing.treePath === "/";
      if (nextLabel !== existing.label || needsTreeBackfill) {
        this.db
          .prepare(
            `UPDATE memory_topics
             SET label = ?,
                 tree_path = CASE WHEN tree_path IS NULL OR tree_path = '/' THEN ? ELSE tree_path END,
                 tree_depth = CASE WHEN tree_depth IS NULL OR tree_depth <= 0 THEN ? ELSE tree_depth END,
                 updated_at = ?
             WHERE user_id = ? AND id = ?`,
          )
          .run(nextLabel, treePath, treeDepth, now, input.userId, existing.id);
      }
      return this.getTopicById(input.userId, existing.id)!;
    }

    const id = `top_${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO memory_topics (
          id, user_id, canonical_key, label, domain_kind, needs_consolidation,
          parent_topic_id, tree_path, tree_depth, active_claim_count, summary_text, centroid_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', NULL, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.canonicalKey,
        input.label,
        input.domainKind,
        input.needsConsolidation ? 1 : 0,
        input.parentTopicId ?? null,
        treePath,
        treeDepth,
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

  public listTopicsForTreeRouting(
    userId: string,
    limit: number = 2500,
  ): TopicRoutingNode[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM memory_topics WHERE user_id = ? ORDER BY active_claim_count DESC, updated_at DESC LIMIT ?",
      )
      .all(userId, limit) as any[];
    return rows.map(mapTopicRoutingRow);
  }

  /**
   * Fast O(d) batch-coalesced incremental centroid, active count, summary, and split-flag update
   * executed inside the write transaction when new active claims are added.
   */
  public applyIncrementalTopicAdditions(
    userId: string,
    additions: Map<
      string,
      { label: string; statements: string[]; vectors: number[][] }
    >,
  ): void {
    if (additions.size === 0) return;
    const now = new Date().toISOString();
    const readStmt = this.db.prepare(
      `SELECT id, label, tree_depth, active_claim_count, summary_text, centroid_json, needs_consolidation
       FROM memory_topics WHERE user_id = ? AND id = ?`,
    );
    const updateStmt = this.db.prepare(
      `UPDATE memory_topics
       SET active_claim_count = ?,
           summary_text = ?,
           centroid_json = ?,
           needs_consolidation = ?,
           updated_at = ?
       WHERE user_id = ? AND id = ?`,
    );

    for (const [topicId, batch] of additions.entries()) {
      if (batch.statements.length === 0) continue;
      const row = readStmt.get(userId, topicId) as
        | {
            id: string;
            label: string;
            tree_depth: number | null;
            active_claim_count: number | null;
            summary_text: string | null;
            centroid_json: string | null;
            needs_consolidation: number | null;
          }
        | undefined;
      if (!row) continue;

      let count = Math.max(0, Number(row.active_claim_count || 0));
      let summary =
        typeof row.summary_text === "string" ? row.summary_text : "";
      let centroid: number[] | null = null;
      if (row.centroid_json && row.centroid_json.length > 2) {
        try {
          const parsed = JSON.parse(row.centroid_json);
          if (Array.isArray(parsed) && parsed.length > 0) {
            centroid = parsed;
          }
        } catch {
          centroid = null;
        }
      }

      const topicLabel = row.label || batch.label;
      for (let i = 0; i < batch.statements.length; i++) {
        centroid = computeIncrementalCentroid(
          centroid,
          count,
          batch.vectors[i]!,
        );
        summary = appendIncrementalSummaryKeywords(
          summary,
          topicLabel,
          batch.statements[i]!,
        );
        count += 1;
      }

      const depth = Math.max(1, Number(row.tree_depth || 1));
      const needsConsolidation =
        Boolean(row.needs_consolidation) ||
        (count > TOPIC_SPLIT_THRESHOLD && depth < MAX_TREE_DEPTH)
          ? 1
          : 0;

      updateStmt.run(
        count,
        summary,
        centroid ? JSON.stringify(centroid) : null,
        needsConsolidation,
        now,
        userId,
        topicId,
      );
    }
  }

  /**
   * Authoritatively recomputes `active_claim_count`, `summary_text`, and `centroid_json`
   * strictly from currently active claims in SQLite. Also refreshes ancestor parent topics
   * so deactivated/forgotten claims leave zero residual tokens or vector drift in the tree.
   */
  public refreshTopicTreeStats(userId: string, topicId: string): void {
    const visited = new Set<string>();
    let currentId: string | null = topicId;
    const now = new Date().toISOString();

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const topicRow = this.db
        .prepare(
          `SELECT id, label, parent_topic_id, tree_path, tree_depth
           FROM memory_topics WHERE user_id = ? AND id = ?`,
        )
        .get(userId, currentId) as
        | {
            id: string;
            label: string;
            parent_topic_id: string | null;
            tree_path: string | null;
            tree_depth: number | null;
          }
        | undefined;
      if (!topicRow) break;

      const directCountRow = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM memory_claims
           WHERE user_id = ? AND topic_id = ? AND lifecycle_state = 'active'`,
        )
        .get(userId, currentId) as { cnt?: number } | undefined;
      const directCount = Number(directCountRow?.cnt || 0);

      let sampleClaims = this.db
        .prepare(
          `SELECT statement, subject_slot FROM memory_claims
           WHERE user_id = ? AND topic_id = ? AND lifecycle_state = 'active'
           ORDER BY importance DESC, updated_at DESC LIMIT 200`,
        )
        .all(userId, currentId) as Array<{
        statement: string;
        subject_slot: string | null;
      }>;

      // If this is a split parent branch with 0 direct claims, derive aggregate summary/centroid
      // strictly from remaining active child-branch claims.
      if (sampleClaims.length === 0 && topicRow.tree_path) {
        sampleClaims = this.db
          .prepare(
            `SELECT c.statement, c.subject_slot
             FROM memory_claims c
             JOIN memory_topics t ON t.id = c.topic_id AND t.user_id = c.user_id
             WHERE c.user_id = ?
               AND c.lifecycle_state = 'active'
               AND t.parent_topic_id = ?
             ORDER BY c.importance DESC, c.updated_at DESC LIMIT 200`,
          )
          .all(userId, currentId) as Array<{
          statement: string;
          subject_slot: string | null;
        }>;
      }

      const summary =
        sampleClaims.length > 0
          ? buildBranchSummaryText(
              topicRow.label,
              sampleClaims.map((c) => c.statement),
              10,
            )
          : "";
      const centroid =
        sampleClaims.length > 0
          ? computeBatchCentroid(
              sampleClaims.map((c) =>
                computeDeterministicEmbedding(
                  [topicRow.label, c.statement, c.subject_slot || ""]
                    .filter(Boolean)
                    .join(" "),
                ),
              ),
            )
          : null;

      const depth = Math.max(1, Number(topicRow.tree_depth || 1));
      const needsConsolidation =
        directCount > TOPIC_SPLIT_THRESHOLD && depth < MAX_TREE_DEPTH ? 1 : 0;

      this.db
        .prepare(
          `UPDATE memory_topics
           SET active_claim_count = ?,
               summary_text = ?,
               centroid_json = ?,
               needs_consolidation = ?,
               updated_at = ?
           WHERE user_id = ? AND id = ?`,
        )
        .run(
          directCount,
          summary,
          centroid ? JSON.stringify(centroid) : null,
          needsConsolidation,
          now,
          userId,
          currentId,
        );

      currentId = topicRow.parent_topic_id ?? null;
    }
  }

  /**
   * Phase 2 Background Auto-Split: partitions overgrown leaf topics (`active_claim_count > 64`)
   * into 2..4 deterministic semantic sub-branches under `parent_topic_id`.
   */
  public consolidateOvergrownTopics(
    userId: string,
    maxTopicsToSplit: number = 4,
  ): {
    splitTopics: number;
    createdSubBranches: number;
    movedClaims: number;
  } {
    const candidates = this.db
      .prepare(
        `SELECT * FROM memory_topics
         WHERE user_id = ?
           AND needs_consolidation = 1
           AND active_claim_count > ?
           AND COALESCE(tree_depth, 1) < ?
         ORDER BY active_claim_count DESC
         LIMIT ?`,
      )
      .all(
        userId,
        TOPIC_SPLIT_THRESHOLD,
        MAX_TREE_DEPTH,
        maxTopicsToSplit,
      ) as any[];

    if (candidates.length === 0) {
      return { splitTopics: 0, createdSubBranches: 0, movedClaims: 0 };
    }

    let splitTopics = 0;
    let createdSubBranches = 0;
    let movedClaims = 0;

    for (const rawTopic of candidates) {
      const parent = mapTopicRow(rawTopic);
      const activeClaims = this.listClaims(userId, {
        topicId: parent.id,
        lifecycleState: "active",
        includeUserPrivate: true,
        limit: 1000,
      });

      if (activeClaims.length <= TOPIC_SPLIT_THRESHOLD) {
        this.refreshTopicTreeStats(userId, parent.id);
        continue;
      }

      const groups = computeSubBranchSplit(parent.label, activeClaims);
      if (!groups || groups.length < 2) {
        this.db
          .prepare(
            "UPDATE memory_topics SET needs_consolidation = 0, updated_at = ? WHERE user_id = ? AND id = ?",
          )
          .run(new Date().toISOString(), userId, parent.id);
        continue;
      }

      const now = new Date().toISOString();
      const parentDepth = Math.max(1, parent.treeDepth ?? 2);
      const childDepth = Math.min(MAX_TREE_DEPTH, parentDepth + 1);
      const parentPath =
        parent.treePath && parent.treePath !== "/"
          ? parent.treePath
          : deriveTopicTreePath(parent.domainKind, parent.canonicalKey)
              .treePath;

      this.db.exec("BEGIN IMMEDIATE");
      try {
        const moveClaimStmt = this.db.prepare(
          "UPDATE memory_claims SET topic_id = ? WHERE user_id = ? AND id = ?",
        );

        for (const grp of groups) {
          const childKey = `${parent.canonicalKey}.${grp.slug}`;
          const childPath = `${parentPath}/${grp.slug}`;
          const childTopic = this.upsertTopic({
            userId,
            canonicalKey: childKey,
            label: grp.labelSuffix,
            domainKind: parent.domainKind,
            parentTopicId: parent.id,
            treePath: childPath,
            treeDepth: childDepth,
            needsConsolidation:
              grp.claims.length > TOPIC_SPLIT_THRESHOLD &&
              childDepth < MAX_TREE_DEPTH,
          });

          for (const clm of grp.claims) {
            moveClaimStmt.run(childTopic.id, userId, clm.id);
            movedClaims += 1;
          }

          this.db
            .prepare(
              `UPDATE memory_topics
               SET parent_topic_id = ?,
                   tree_path = ?,
                   tree_depth = ?,
                   active_claim_count = ?,
                   summary_text = ?,
                   centroid_json = ?,
                   needs_consolidation = ?,
                   updated_at = ?
               WHERE user_id = ? AND id = ?`,
            )
            .run(
              parent.id,
              childPath,
              childDepth,
              grp.claims.length,
              grp.summaryText,
              JSON.stringify(grp.centroid),
              grp.claims.length > TOPIC_SPLIT_THRESHOLD &&
                childDepth < MAX_TREE_DEPTH
                ? 1
                : 0,
              now,
              userId,
              childTopic.id,
            );

          createdSubBranches += 1;
        }

        // Refresh parent structural node (now 0 direct claims, aggregate summary/centroid from children)
        this.refreshTopicTreeStats(userId, parent.id);
        this.db
          .prepare(
            "UPDATE memory_topics SET needs_consolidation = 0, updated_at = ? WHERE user_id = ? AND id = ?",
          )
          .run(now, userId, parent.id);

        this.db.exec("COMMIT");
        splitTopics += 1;
      } catch (err) {
        this.db.exec("ROLLBACK");
        throw err;
      }
    }

    return { splitTopics, createdSubBranches, movedClaims };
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
   * Indexed branch leaf retrieval (`idx_memory_claims_tree_leaf` / `idx_memory_claims_user_topic_state`):
   * Uses `+lifecycle_state` & `+importance` so SQLite's planner always probes `(user_id, topic_id)`
   * strictly for the selected Beam branches instead of scanning `idx_memory_claims_user_state_importance` globally.
   */
  public listClaimsByTopicIds(
    userId: string,
    topicIds: string[],
    totalLimit: number = 140,
  ): MemoryClaimDTO[] {
    if (topicIds.length === 0) return [];
    const uniqueTopicIds = [...new Set(topicIds)].slice(0, 64);
    const cap = Math.max(1, Math.min(1000, totalLimit));
    const placeholders = uniqueTopicIds.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT * FROM memory_claims
         WHERE user_id = ?
           AND topic_id IN (${placeholders})
           AND +lifecycle_state = 'active'
           AND visibility_scope <> 'user_private'
         ORDER BY +importance DESC, +updated_at DESC
         LIMIT ?`,
      )
      .all(userId, ...uniqueTopicIds, cap) as any[];
    return rows.map(mapClaimRow);
  }

  /**
   * Fetches specific claims by IDs in bounded SQLite IN-clause chunks.
   * Uses `+user_id = ?` so SQLite always probes `PRIMARY KEY (id)` in O(k log N)
   * instead of full-scanning the user's `user_id` index when `k >= 6`.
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
           WHERE +user_id = ? AND id IN (${slice.map(() => "?").join(",")})`,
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

  /**
   * High-precision posting-list intersection (`AND`) across selective query tokens.
   * Avoids scanning 100% of rows when common domain words co-occur with specific identifiers.
   */
  public searchFtsConjunction(
    userId: string,
    tokens: string[],
    limit: number = 24,
  ): Array<{ claimId: string; rank: number }> {
    const cleanTokens = tokens
      .map((t) => t.replace(/[^\p{L}\p{N}_-]+/gu, "").trim())
      .filter((t) => t.length >= 2)
      .slice(0, 6);
    if (cleanTokens.length === 0) return [];

    const expr = cleanTokens
      .map((t) => `"${t.replace(/"/g, "")}"`)
      .join(" AND ");
    const rows = this.db
      .prepare(
        `SELECT claim_id, bm25(memory_claims_fts) AS rank
         FROM memory_claims_fts
         WHERE user_id = ? AND memory_claims_fts MATCH ?
         ORDER BY rank ASC LIMIT ?`,
      )
      .all(userId, expr, limit) as Array<{ claim_id: string; rank: number }>;

    return rows.map((r) => ({
      claimId: r.claim_id,
      rank: Number(r.rank),
    }));
  }

  /**
   * Prunes orphan topics bottom-up (up to MAX_TREE_DEPTH passes) so empty sub-branches
   * and childless parent structural nodes are cleanly removed without leaving ghost text.
   */
  public pruneOrphanTopics(userId: string): number {
    let totalRemoved = 0;
    for (let pass = 0; pass < MAX_TREE_DEPTH; pass++) {
      const info = this.db
        .prepare(
          `DELETE FROM memory_topics
           WHERE user_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM memory_claims c WHERE c.topic_id = memory_topics.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM memory_topics child WHERE child.parent_topic_id = memory_topics.id
             )`,
        )
        .run(userId);
      const changed = Number(info.changes || 0);
      totalRemoved += changed;
      if (changed === 0) break;
    }
    return totalRemoved;
  }
}
