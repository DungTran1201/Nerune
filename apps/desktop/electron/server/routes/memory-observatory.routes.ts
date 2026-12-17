import crypto from "node:crypto";
import type {
  ClaimDetailResponseDTO,
  ClaimLifecycleState,
  ClaimSynapseRelType,
  GraphSourceDocumentNodeDTO,
  IngestionMediaKind,
  LearningLogResponseDTO,
  MemoryClaimDTO,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemoryGraphPreferencesDTO,
  MemoryGraphViewResponseDTO,
  MemoryOverviewResponseDTO,
  SensitiveMemoryPolicy,
  TopicWithClaimsDTO,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import { buildSpatialGraphProjection } from "../memory/engine/graph-projection.js";
import type { VerifiedMemoryBundle } from "../memory/engine/memory-governance.service.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("MemoryObservatoryRoutes");

const VALID_SENSITIVE_POLICY = new Set<SensitiveMemoryPolicy>([
  "block",
  "redact",
  "allow_with_consent",
]);
const VALID_TRUST = new Set<TrustState>([
  "unverified",
  "corroborated",
  "contested",
  "retracted",
]);
const VALID_VISIBILITY = new Set<VisibilityScope>([
  "user_global",
  "agent_scoped",
  "user_private",
]);
const VALID_LIFECYCLE = new Set<ClaimLifecycleState>([
  "active",
  "superseded",
  "archived",
  "soft_forgotten",
  "purged",
]);
const VALID_PARTITION_MODES = new Set<MemoryGraphPartitionMode>([
  "tree",
  "topic",
  "type",
  "content",
  "trust",
  "visibility",
  "agent",
]);
const VALID_LABEL_DENSITY = new Set<MemoryGraphLabelDensity>([
  "focused",
  "balanced",
  "all",
]);
const VALID_SYNAPSE_REL = new Set<ClaimSynapseRelType>([
  "supports",
  "contradicts",
  "refines",
  "temporal_next",
  "co_occurs",
  "depends_on",
]);

function constantTimeTokenMatch(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const da = crypto.createHash("sha256").update(a, "utf8").digest();
  const db = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(da, db);
}

function validateCsrf(ctx: HttpRequestContext): boolean {
  const headerVal = ctx.req.headers["x-csrf-token"];
  const supplied = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (!constantTimeTokenMatch(supplied, ctx.sessionUser?.csrfToken)) {
    ctx.sendError(
      403,
      "csrf_token_invalid",
      "Valid X-CSRF-Token header is required for Memory Observatory mutations.",
      ctx.rateHeaders,
    );
    return false;
  }
  return true;
}

/**
 * Handles Read-Only Memory Observatory, 5-Setting Policy Matrix,
 * Governance Actions (Feedback, Hide, Soft/Hard Forget, Restore),
 * Verified Backup Export/Restore, and Admin Index Reconciliation (`/api/v1/memory/*` & `/api/v1/admin/memory/*`).
 */
export async function handleMemoryObservatoryRoutes(
  ctx: HttpRequestContext,
  deps: {
    companionRepo: CompanionRepository;
    adminToken: string;
  },
): Promise<boolean> {
  const {
    req,
    method,
    url,
    pathname,
    body,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;

  if (
    !sessionUser ||
    (!pathname.startsWith("/api/v1/memory/") &&
      pathname !== "/api/v1/memory" &&
      !pathname.startsWith("/api/v1/admin/memory"))
  ) {
    return false;
  }

  const userId = sessionUser.user.id;
  const engine = deps.companionRepo.autonomousMemory;
  const db = engine.db;

  // Enforce CSRF protection on every mutating Observatory / Admin route
  if (method !== "GET" && method !== "HEAD" && !validateCsrf(ctx)) {
    return true;
  }

  // Area 1: Overview & 5-Setting Policy Matrix
  if (method === "GET" && pathname === "/api/v1/memory/overview") {
    const profile = engine.policyService.getGlobalProfile(userId);
    const agents = deps.companionRepo.listAgents(userId);
    for (const a of agents) {
      engine.policyService.getAgentPolicy(userId, a.id);
    }
    const agentPolicies = engine.policyService.listAgentPolicies(userId);
    const nowIso = new Date().toISOString();

    const topicCount = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_topics WHERE user_id = ?",
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );
    const claimAgg = db
      .prepare(
        `SELECT
          SUM(CASE WHEN lifecycle_state = 'active' THEN 1 ELSE 0 END) AS active_cnt,
          SUM(CASE WHEN lifecycle_state = 'active' AND trust_state = 'corroborated' THEN 1 ELSE 0 END) AS corr_cnt,
          SUM(CASE WHEN lifecycle_state = 'active' AND trust_state = 'unverified' THEN 1 ELSE 0 END) AS unv_cnt,
          SUM(CASE WHEN lifecycle_state = 'active' AND trust_state = 'contested' THEN 1 ELSE 0 END) AS con_cnt,
          SUM(CASE WHEN lifecycle_state = 'active' AND trust_state = 'retracted' THEN 1 ELSE 0 END) AS ret_cnt,
          SUM(CASE WHEN lifecycle_state = 'soft_forgotten' THEN 1 ELSE 0 END) AS sf_cnt
         FROM memory_claims WHERE user_id = ?`,
      )
      .get(userId) as Record<string, number | null>;

    const synCount = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_claim_synapses WHERE user_id = ?",
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );
    const wmCount = Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM working_memory_entries
             WHERE user_id = ? AND ttl_expires_at > ?`,
          )
          .get(userId, nowIso) as { cnt?: number }
      )?.cnt || 0,
    );
    const evtCount = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_learning_events WHERE user_id = ?",
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );
    const pendingJobsCount = Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM memory_learning_jobs
             WHERE user_id = ? AND status IN ('pending', 'processing', 'failed_retry')`,
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );
    const deadLetterJobsCount = Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM memory_learning_jobs
             WHERE user_id = ? AND status = 'dead_letter'`,
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );
    const pendingOutboxCount = Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM memory_claim_index_outbox
             WHERE user_id = ? AND status IN ('pending', 'processing', 'failed')`,
          )
          .get(userId) as { cnt?: number }
      )?.cnt || 0,
    );

    const payload: MemoryOverviewResponseDTO = {
      profile,
      agentPolicies,
      counts: {
        topics: topicCount,
        activeClaims: Number(claimAgg?.active_cnt || 0),
        corroboratedClaims: Number(claimAgg?.corr_cnt || 0),
        unverifiedClaims: Number(claimAgg?.unv_cnt || 0),
        contestedClaims: Number(claimAgg?.con_cnt || 0),
        retractedClaims: Number(claimAgg?.ret_cnt || 0),
        softForgottenClaims: Number(claimAgg?.sf_cnt || 0),
        synapses: synCount,
        workingMemoryCount: wmCount,
        learningEventsCount: evtCount,
        pendingJobsCount,
        deadLetterJobsCount,
        pendingOutboxCount,
      },
      storageMode: "local_sqlite_wal",
    };
    sendJson(200, payload, rateHeaders);
    return true;
  }

  // Update Global Memory Policies
  if (method === "PATCH" && pathname === "/api/v1/memory/policies/global") {
    const patch: Partial<{
      globalLearningEnabled: boolean;
      globalMemoryUsageEnabled: boolean;
      sensitiveMemoryPolicy: SensitiveMemoryPolicy;
      softForgetRetentionDays: number;
      graphPreferences: Partial<MemoryGraphPreferencesDTO>;
    }> = {};

    if (body.globalLearningEnabled !== undefined) {
      if (typeof body.globalLearningEnabled !== "boolean") {
        sendError(
          400,
          "validation_error",
          "globalLearningEnabled must be boolean",
          rateHeaders,
        );
        return true;
      }
      patch.globalLearningEnabled = body.globalLearningEnabled;
    }
    if (body.globalMemoryUsageEnabled !== undefined) {
      if (typeof body.globalMemoryUsageEnabled !== "boolean") {
        sendError(
          400,
          "validation_error",
          "globalMemoryUsageEnabled must be boolean",
          rateHeaders,
        );
        return true;
      }
      patch.globalMemoryUsageEnabled = body.globalMemoryUsageEnabled;
    }
    if (body.sensitiveMemoryPolicy !== undefined) {
      if (!VALID_SENSITIVE_POLICY.has(body.sensitiveMemoryPolicy)) {
        sendError(
          400,
          "validation_error",
          "sensitiveMemoryPolicy must be block, redact, or allow_with_consent",
          rateHeaders,
        );
        return true;
      }
      patch.sensitiveMemoryPolicy = body.sensitiveMemoryPolicy;
    }
    if (body.softForgetRetentionDays !== undefined) {
      if (
        typeof body.softForgetRetentionDays !== "number" ||
        !Number.isFinite(body.softForgetRetentionDays)
      ) {
        sendError(
          400,
          "validation_error",
          "softForgetRetentionDays must be a finite number",
          rateHeaders,
        );
        return true;
      }
      patch.softForgetRetentionDays = body.softForgetRetentionDays;
    }
    if (body.graphPreferences !== undefined) {
      if (
        !body.graphPreferences ||
        typeof body.graphPreferences !== "object" ||
        Array.isArray(body.graphPreferences)
      ) {
        sendError(
          400,
          "validation_error",
          "graphPreferences must be an object",
          rateHeaders,
        );
        return true;
      }
      const gp = body.graphPreferences as Record<string, unknown>;
      const gpPatch: Partial<MemoryGraphPreferencesDTO> = {};
      if (gp.partitionBy !== undefined) {
        if (
          !VALID_PARTITION_MODES.has(gp.partitionBy as MemoryGraphPartitionMode)
        ) {
          sendError(
            400,
            "validation_error",
            "graphPreferences.partitionBy must be tree, topic, type, content, trust, visibility, or agent",
            rateHeaders,
          );
          return true;
        }
        gpPatch.partitionBy = gp.partitionBy as MemoryGraphPartitionMode;
      }
      if (gp.labelDensity !== undefined) {
        if (
          !VALID_LABEL_DENSITY.has(gp.labelDensity as MemoryGraphLabelDensity)
        ) {
          sendError(
            400,
            "validation_error",
            "graphPreferences.labelDensity must be focused, balanced, or all",
            rateHeaders,
          );
          return true;
        }
        gpPatch.labelDensity = gp.labelDensity as MemoryGraphLabelDensity;
      }
      if (gp.showSynapses !== undefined) {
        if (typeof gp.showSynapses !== "boolean") {
          sendError(
            400,
            "validation_error",
            "graphPreferences.showSynapses must be boolean",
            rateHeaders,
          );
          return true;
        }
        gpPatch.showSynapses = gp.showSynapses;
      }
      if (gp.showRegionHalos !== undefined) {
        if (typeof gp.showRegionHalos !== "boolean") {
          sendError(
            400,
            "validation_error",
            "graphPreferences.showRegionHalos must be boolean",
            rateHeaders,
          );
          return true;
        }
        gpPatch.showRegionHalos = gp.showRegionHalos;
      }
      if (gp.showDocumentRoots !== undefined) {
        if (typeof gp.showDocumentRoots !== "boolean") {
          sendError(
            400,
            "validation_error",
            "graphPreferences.showDocumentRoots must be boolean",
            rateHeaders,
          );
          return true;
        }
        gpPatch.showDocumentRoots = gp.showDocumentRoots;
      }
      if (gp.maxVisibleNodes !== undefined) {
        if (
          typeof gp.maxVisibleNodes !== "number" ||
          !Number.isFinite(gp.maxVisibleNodes)
        ) {
          sendError(
            400,
            "validation_error",
            "graphPreferences.maxVisibleNodes must be a finite number",
            rateHeaders,
          );
          return true;
        }
        gpPatch.maxVisibleNodes = Math.max(
          100,
          Math.min(2000, Math.round(gp.maxVisibleNodes)),
        );
      }
      if (gp.hiddenSynapseTypes !== undefined) {
        if (!Array.isArray(gp.hiddenSynapseTypes)) {
          sendError(
            400,
            "validation_error",
            "graphPreferences.hiddenSynapseTypes must be an array",
            rateHeaders,
          );
          return true;
        }
        gpPatch.hiddenSynapseTypes = Array.from(
          new Set(
            gp.hiddenSynapseTypes.filter((t): t is ClaimSynapseRelType =>
              VALID_SYNAPSE_REL.has(t as ClaimSynapseRelType),
            ),
          ),
        );
      }
      patch.graphPreferences = gpPatch;
    }

    const updated = engine.policyService.updateGlobalProfile(userId, patch);
    sendJson(200, updated, rateHeaders);
    return true;
  }

  // Update Per-Agent Memory Policies
  const agentPolicyMatch = pathname.match(
    /^\/api\/v1\/memory\/policies\/agents\/([^/]+)$/,
  );
  if (method === "PATCH" && agentPolicyMatch && agentPolicyMatch[1]) {
    const agentId = decodeURIComponent(agentPolicyMatch[1]);
    const agent = deps.companionRepo.getAgentById(userId, agentId);
    if (!agent) {
      sendError(404, "not_found", `Agent not found: ${agentId}`, rateHeaders);
      return true;
    }

    const patch: Partial<{
      memoryContextEnabled: boolean;
      memoryLearningEnabled: boolean;
      defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
    }> = {};

    if (body.memoryContextEnabled !== undefined) {
      if (typeof body.memoryContextEnabled !== "boolean") {
        sendError(
          400,
          "validation_error",
          "memoryContextEnabled must be boolean",
          rateHeaders,
        );
        return true;
      }
      patch.memoryContextEnabled = body.memoryContextEnabled;
    }
    if (body.memoryLearningEnabled !== undefined) {
      if (typeof body.memoryLearningEnabled !== "boolean") {
        sendError(
          400,
          "validation_error",
          "memoryLearningEnabled must be boolean",
          rateHeaders,
        );
        return true;
      }
      patch.memoryLearningEnabled = body.memoryLearningEnabled;
    }
    if (body.defaultVisibilityScope !== undefined) {
      if (
        body.defaultVisibilityScope !== "user_global" &&
        body.defaultVisibilityScope !== "agent_scoped"
      ) {
        sendError(
          400,
          "validation_error",
          "defaultVisibilityScope must be user_global or agent_scoped",
          rateHeaders,
        );
        return true;
      }
      patch.defaultVisibilityScope = body.defaultVisibilityScope;
    }

    const updated = engine.policyService.updateAgentPolicy(
      userId,
      agentId,
      patch,
    );
    sendJson(200, updated, rateHeaders);
    return true;
  }

  // Area 2: Read-Only Topics & Claims Explorer
  if (method === "GET" && pathname === "/api/v1/memory/topics") {
    const query = url.searchParams.get("query") || undefined;
    const trustParam = url.searchParams.get("trustState");
    const visParam = url.searchParams.get("visibilityScope");
    const lifeParam = url.searchParams.get("lifecycleState");

    const trustState =
      trustParam && VALID_TRUST.has(trustParam as TrustState)
        ? (trustParam as TrustState)
        : undefined;
    const visibilityScope =
      visParam && VALID_VISIBILITY.has(visParam as VisibilityScope)
        ? (visParam as VisibilityScope)
        : undefined;
    const lifecycleState =
      lifeParam && VALID_LIFECYCLE.has(lifeParam as ClaimLifecycleState)
        ? (lifeParam as ClaimLifecycleState)
        : "active";

    const topics = engine.topicClaimRepo.listTopics(userId, 500);
    const claims = engine.topicClaimRepo.listClaims(userId, {
      query,
      trustState,
      visibilityScope,
      lifecycleState,
      includeUserPrivate: true,
      limit: 1000,
    });

    const grouped = new Map<string, MemoryClaimDTO[]>();
    for (const c of claims) {
      if (!grouped.has(c.topicId)) grouped.set(c.topicId, []);
      grouped.get(c.topicId)!.push(c);
    }

    const topicsWithClaims: TopicWithClaimsDTO[] = [];
    for (const t of topics) {
      const topicClaims = grouped.get(t.id);
      if (!topicClaims || topicClaims.length === 0) {
        // Keep matching topics if query matches topic label directly when no filters narrow it out
        if (
          query &&
          t.label.toLowerCase().includes(query.toLowerCase()) &&
          !trustState &&
          !visibilityScope
        ) {
          topicsWithClaims.push({ ...t, claims: [] });
        }
        continue;
      }
      topicsWithClaims.push({ ...t, claims: topicClaims });
    }

    sendJson(200, { topics: topicsWithClaims }, rateHeaders);
    return true;
  }

  // Area 3: Claim Inspector (Owner only)
  const claimDetailMatch = pathname.match(
    /^\/api\/v1\/memory\/claims\/([^/]+)$/,
  );
  if (method === "GET" && claimDetailMatch && claimDetailMatch[1]) {
    const claimId = decodeURIComponent(claimDetailMatch[1]);
    const claim = engine.topicClaimRepo.getClaimById(userId, claimId);
    if (!claim || claim.lifecycleState === "purged") {
      sendError(
        404,
        "claim_not_found",
        `Memory claim not found: ${claimId}`,
        rateHeaders,
      );
      return true;
    }
    const topic = engine.topicClaimRepo.getTopicById(userId, claim.topicId);
    const evidence = engine.evVerRepo.listEvidenceByClaim(userId, claimId);
    const versions = engine.evVerRepo.listVersionsByClaim(userId, claimId);
    const synapses = engine.synRepo.listByClaim(userId, claimId);
    const payload: ClaimDetailResponseDTO = {
      claim,
      topic,
      evidence,
      versions,
      synapses,
    };
    sendJson(200, payload, rateHeaders);
    return true;
  }

  // Area 4: Learning Activity Log & Working Memory
  if (method === "GET" && pathname === "/api/v1/memory/learning-log") {
    const limitRaw = Number(url.searchParams.get("limit") || "100");
    const limit = Number.isFinite(limitRaw)
      ? Math.max(1, Math.min(300, limitRaw))
      : 100;
    const events = engine.jobRepo.listEvents(userId, limit);
    const workingMemory = engine.wmRepo.listActive(
      userId,
      undefined,
      new Date().toISOString(),
      50,
    );
    const statsRows = db
      .prepare(
        `SELECT status, COUNT(*) AS cnt FROM memory_learning_jobs
         WHERE user_id = ? GROUP BY status`,
      )
      .all(userId) as Array<{ status: string; cnt: number }>;
    const statsMap = new Map(statsRows.map((r) => [r.status, Number(r.cnt)]));

    const payload: LearningLogResponseDTO = {
      events,
      workingMemory,
      jobStats: {
        pending: statsMap.get("pending") ?? 0,
        processing: statsMap.get("processing") ?? 0,
        completed: statsMap.get("completed") ?? 0,
        failedRetry: statsMap.get("failed_retry") ?? 0,
        deadLetter: statsMap.get("dead_letter") ?? 0,
      },
    };
    sendJson(200, payload, rateHeaders);
    return true;
  }

  // Area 5: Read-Only Interactive Graph Projection (with Spatial Partition Regions & Concise Labels)
  if (method === "GET" && pathname === "/api/v1/memory/graph") {
    const profile = engine.policyService.getGlobalProfile(userId);
    const reqPart = url.searchParams.get("partitionBy");
    if (
      reqPart !== null &&
      !VALID_PARTITION_MODES.has(reqPart as MemoryGraphPartitionMode)
    ) {
      sendError(
        400,
        "validation_error",
        "partitionBy must be topic, type, content, trust, visibility, or agent",
        rateHeaders,
      );
      return true;
    }
    const partitionBy: MemoryGraphPartitionMode =
      (reqPart as MemoryGraphPartitionMode | null) ||
      profile.graphPreferences?.partitionBy ||
      "topic";

    const reqLimitRaw = Number(url.searchParams.get("limit") || "800");
    const claimLimit = Number.isFinite(reqLimitRaw)
      ? Math.max(50, Math.min(2000, Math.round(reqLimitRaw)))
      : 800;

    const totalActiveClaims = Number(
      (
        db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM memory_claims WHERE user_id = ? AND lifecycle_state = 'active'",
          )
          .get(userId) as { cnt?: number } | undefined
      )?.cnt || 0,
    );

    const claims = engine.topicClaimRepo.listClaims(userId, {
      lifecycleState: "active",
      includeUserPrivate: true,
      orderBy: "importance",
      limit: claimLimit,
    });
    const claimIdSet = new Set(claims.map((c) => c.id));
    const topicIds = new Set(claims.map((c) => c.topicId));
    const topics = engine.topicClaimRepo
      .listTopics(userId, 1000)
      .filter((t) => topicIds.has(t.id));
    const synapses = engine.synRepo
      .listByUser(userId, 3000)
      .filter(
        (s) =>
          claimIdSet.has(s.sourceClaimId) && claimIdSet.has(s.targetClaimId),
      );

    // Aggregate per-claim evidence count & source document anchors (strictly user-scoped)
    const claimEvidenceCounts: Record<string, number> = {};
    const evidenceCountRows = db
      .prepare(
        `SELECT claim_id, COUNT(*) AS cnt
         FROM memory_evidence
         WHERE user_id = ?
         GROUP BY claim_id`,
      )
      .all(userId) as Array<{ claim_id: string; cnt: number }>;
    for (const row of evidenceCountRows) {
      if (claimIdSet.has(row.claim_id)) {
        claimEvidenceCounts[row.claim_id] = Number(row.cnt || 0);
      }
    }

    const docMap = new Map<string, GraphSourceDocumentNodeDTO>();
    try {
      const docRows = db
        .prepare(
          `SELECT d.id, d.display_name, d.relative_path, d.media_kind, d.extracted_summary, e.claim_id
           FROM memory_source_documents d
           JOIN memory_evidence e ON e.document_id = d.id AND e.user_id = d.user_id
           WHERE d.user_id = ? AND d.status = 'indexed'`,
        )
        .all(userId) as Array<{
        id: string;
        display_name: string;
        relative_path: string;
        media_kind: string;
        extracted_summary: string | null;
        claim_id: string;
      }>;
      for (const r of docRows) {
        if (!claimIdSet.has(r.claim_id)) continue;
        let doc = docMap.get(r.id);
        if (!doc) {
          doc = {
            id: r.id,
            displayName: r.display_name,
            relativePath: r.relative_path,
            mediaKind: r.media_kind as IngestionMediaKind,
            extractedSummary: r.extracted_summary ?? null,
            claimIds: [],
          };
          docMap.set(r.id, doc);
        }
        if (!doc.claimIds.includes(r.claim_id)) {
          doc.claimIds.push(r.claim_id);
        }
      }
    } catch {
      // Graceful fallback if an isolated test DB skipped migration-006 document tables
    }

    const agentNames = new Map(
      deps.companionRepo.listAgents(userId).map((a) => [a.id, a.name]),
    );
    const { regions, shortLabels } = buildSpatialGraphProjection(
      topics,
      claims,
      partitionBy,
      agentNames,
    );
    const payload: MemoryGraphViewResponseDTO = {
      topics,
      claims,
      synapses,
      partitionBy,
      regions,
      shortLabels,
      documents: Array.from(docMap.values()),
      claimEvidenceCounts,
      totalActiveClaims,
    };
    sendJson(200, payload, rateHeaders);
    return true;
  }

  // Area 6: Trash Center (Soft-Forgotten Claims within 30d grace window)
  if (method === "GET" && pathname === "/api/v1/memory/trash") {
    const items = engine.topicClaimRepo.listClaims(userId, {
      lifecycleState: "soft_forgotten",
      includeUserPrivate: true,
      limit: 500,
    });
    sendJson(200, { items }, rateHeaders);
    return true;
  }

  // Governance: Corroborate / Contest Feedback
  const feedbackMatch = pathname.match(
    /^\/api\/v1\/memory\/claims\/([^/]+)\/feedback$/,
  );
  if (method === "POST" && feedbackMatch && feedbackMatch[1]) {
    const claimId = decodeURIComponent(feedbackMatch[1]);
    if (body.action !== "corroborate" && body.action !== "contest") {
      sendError(
        400,
        "validation_error",
        "action must be 'corroborate' or 'contest'",
        rateHeaders,
      );
      return true;
    }
    const updated = engine.governance.submitFeedback(userId, claimId, {
      action: body.action,
      note: typeof body.note === "string" ? body.note.slice(0, 500) : undefined,
    });
    sendJson(200, { claim: updated }, rateHeaders);
    return true;
  }

  // Governance: Toggle Visibility Scope (Hide / Exclude user_private vs Active)
  const visMatch = pathname.match(
    /^\/api\/v1\/memory\/claims\/([^/]+)\/visibility$/,
  );
  if (method === "PATCH" && visMatch && visMatch[1]) {
    const claimId = decodeURIComponent(visMatch[1]);
    if (!VALID_VISIBILITY.has(body.visibilityScope)) {
      sendError(
        400,
        "validation_error",
        "visibilityScope must be user_global, agent_scoped, or user_private",
        rateHeaders,
      );
      return true;
    }
    const updated = engine.governance.updateVisibility(
      userId,
      claimId,
      body.visibilityScope,
    );
    sendJson(200, { claim: updated }, rateHeaders);
    return true;
  }

  // Governance: Soft Forget (30d Grace) or Hard Forget (12-Target Purge + Tombstone)
  const forgetMatch = pathname.match(
    /^\/api\/v1\/memory\/claims\/([^/]+)\/forget$/,
  );
  if (method === "POST" && forgetMatch && forgetMatch[1]) {
    const claimId = decodeURIComponent(forgetMatch[1]);
    if (body.mode !== "soft" && body.mode !== "hard") {
      sendError(
        400,
        "validation_error",
        "mode must be 'soft' or 'hard'",
        rateHeaders,
      );
      return true;
    }
    if (body.mode === "soft") {
      const claim = engine.governance.softForget(userId, claimId);
      sendJson(
        200,
        { mode: "soft", tombstoned: false, claimId, claim },
        rateHeaders,
      );
      return true;
    }
    const res = engine.governance.hardForget(userId, claimId, {
      confirmIrreversible: Boolean(body.confirmIrreversible),
    });
    sendJson(
      200,
      {
        mode: "hard",
        tombstoned: res.purged,
        tombstoneId: res.tombstoneId,
        claimId,
      },
      rateHeaders,
    );
    return true;
  }

  // Governance: Restore Soft-Forgotten Claim
  const restoreClaimMatch = pathname.match(
    /^\/api\/v1\/memory\/claims\/([^/]+)\/restore$/,
  );
  if (method === "POST" && restoreClaimMatch && restoreClaimMatch[1]) {
    const claimId = decodeURIComponent(restoreClaimMatch[1]);
    if (engine.tombRepo.isTombstonedClaimId(userId, claimId)) {
      sendError(
        409,
        "claim_tombstoned",
        "Claim was permanently forgotten and cannot be restored.",
        rateHeaders,
      );
      return true;
    }
    const existing = engine.topicClaimRepo.getClaimById(userId, claimId);
    if (!existing) {
      sendError(
        404,
        "claim_not_found",
        `Memory claim not found: ${claimId}`,
        rateHeaders,
      );
      return true;
    }
    if (existing.lifecycleState !== "soft_forgotten") {
      sendError(
        409,
        "claim_not_soft_forgotten",
        "Only soft-forgotten claims can be restored from Trash.",
        rateHeaders,
      );
      return true;
    }
    const restored = engine.governance.restoreSoftForgotten(userId, claimId);
    sendJson(200, { claim: restored }, rateHeaders);
    return true;
  }

  // Governance: Forget All User Memories (Irreversible Purge + Tombstones)
  if (method === "POST" && pathname === "/api/v1/memory/forget-all") {
    if (body.confirmIrreversible !== true) {
      sendError(
        400,
        "confirmation_required",
        "confirmIrreversible=true is required to permanently forget all memories.",
        rateHeaders,
      );
      return true;
    }
    const claims = engine.topicClaimRepo.listClaims(userId, {
      lifecycleState: "all_non_purged",
      includeUserPrivate: true,
      limit: 10000,
    });
    let forgottenCount = 0;
    for (const c of claims) {
      engine.governance.hardForget(userId, c.id, {
        confirmIrreversible: true,
        reasonKind: "hard_forget",
      });
      forgottenCount += 1;
    }
    db.prepare("DELETE FROM working_memory_entries WHERE user_id = ?").run(
      userId,
    );
    sendJson(
      200,
      { forgottenCount, tombstonesCreated: forgottenCount },
      rateHeaders,
    );
    return true;
  }

  // Backup: Verified Export
  if (method === "GET" && pathname === "/api/v1/memory/export") {
    const bundle = engine.governance.exportVerifiedBundle(userId);
    sendJson(200, bundle, rateHeaders);
    return true;
  }

  // Backup: Verified Restore with Tombstone Filter
  if (method === "POST" && pathname === "/api/v1/memory/restore") {
    const bundle = body as VerifiedMemoryBundle;
    if (bundle?.payload?.userId && bundle.payload.userId !== userId) {
      sendError(
        422,
        "backup_user_mismatch",
        "Cannot restore a memory archive belonging to another user.",
        rateHeaders,
      );
      return true;
    }
    const res = engine.governance.restoreVerifiedBundle(userId, bundle);
    sendJson(200, res, rateHeaders);
    return true;
  }

  // Admin Maintenance: Reconcile FTS5 & Embedding Indexes
  if (method === "POST" && pathname === "/api/v1/admin/memory/reconcile") {
    const rawAdmin = req.headers["x-admin-token"];
    const suppliedAdmin = Array.isArray(rawAdmin) ? rawAdmin[0] : rawAdmin;
    if (!constantTimeTokenMatch(suppliedAdmin, deps.adminToken)) {
      sendError(
        403,
        "admin_privilege_required",
        "Valid X-Admin-Token privilege is required for admin index maintenance.",
        rateHeaders,
      );
      return true;
    }
    const targetUserId =
      typeof body.userId === "string" && body.userId.trim()
        ? body.userId.trim()
        : undefined;
    const result = engine.indexWorker.reconcile(targetUserId);
    db.prepare(
      `INSERT INTO audit_logs (
        id, user_id, event_type, status, ip_subnet, user_agent_summary, metadata, created_at
      ) VALUES (?, ?, 'admin_memory_reconcile', 'success', ?, 'admin-operator', ?, ?)`,
    ).run(
      `aud_${crypto.randomUUID()}`,
      userId,
      ctx.ipSubnet,
      JSON.stringify({ targetUserId: targetUserId ?? "all", ...result }),
      new Date().toISOString(),
    );
    logger.info("admin_memory_reconciled", {
      correlationId: ctx.correlationId,
      meta: { targetUserId: targetUserId ?? "all", ...result },
    });
    sendJson(202, { status: "accepted", ...result }, rateHeaders);
    return true;
  }

  // Document Ingestion: Preview granted selection
  if (method === "POST" && pathname === "/api/v1/memory/ingest/preview") {
    const grantId = typeof body.grantId === "string" ? body.grantId.trim() : "";
    if (!grantId) {
      sendError(
        400,
        "invalid_grant_id",
        "grantId is required to preview ingestion.",
        rateHeaders,
      );
      return true;
    }
    const preview = engine.ingestion.previewFromGrant(userId, grantId);
    sendJson(200, preview, rateHeaders);
    return true;
  }

  // Document Ingestion: Start batch from granted selection
  if (method === "POST" && pathname === "/api/v1/memory/ingest/start") {
    const grantId = typeof body.grantId === "string" ? body.grantId.trim() : "";
    if (!grantId) {
      sendError(
        400,
        "invalid_grant_id",
        "grantId is required to start ingestion.",
        rateHeaders,
      );
      return true;
    }
    const agentId =
      typeof body.agentId === "string" && body.agentId.trim()
        ? body.agentId.trim()
        : null;
    let visibilityScope: "user_global" | "agent_scoped" | undefined;
    if (body.visibilityScope !== undefined && body.visibilityScope !== null) {
      if (
        body.visibilityScope !== "user_global" &&
        body.visibilityScope !== "agent_scoped"
      ) {
        sendError(
          400,
          "invalid_visibility_scope",
          "visibilityScope must be 'user_global' or 'agent_scoped' for document ingestion.",
          rateHeaders,
        );
        return true;
      }
      visibilityScope = body.visibilityScope;
    }

    const started = engine.ingestion.startBatchFromGrant(userId, {
      grantId,
      agentId,
      visibilityScope,
      overrideSourceTombstone: body.overrideSourceTombstone === true,
      externalProviderConsentConfirmed:
        typeof body.externalProviderConsentConfirmed === "boolean"
          ? body.externalProviderConsentConfirmed
          : undefined,
    });
    sendJson(202, started, rateHeaders);
    return true;
  }

  // Document Ingestion: List batches
  if (method === "GET" && pathname === "/api/v1/memory/ingest/batches") {
    const rawLimit = Number(url.searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(100, Math.floor(rawLimit))
        : 30;
    const batches = engine.docRepo.listBatches(userId, limit);
    sendJson(200, { batches }, rateHeaders);
    return true;
  }

  // Document Ingestion: Get batch status + documents
  const batchDetailMatch = pathname.match(
    /^\/api\/v1\/memory\/ingest\/batches\/([^/]+)$/,
  );
  if (method === "GET" && batchDetailMatch) {
    const batchId = decodeURIComponent(batchDetailMatch[1]!);
    const batch = engine.docRepo.getBatchById(userId, batchId);
    if (!batch) {
      sendError(
        404,
        "ingest_batch_not_found",
        `Ingestion batch not found: ${batchId}`,
        rateHeaders,
      );
      return true;
    }
    const documents = engine.docRepo.listDocumentsByBatch(userId, batchId);
    sendJson(200, { batch, documents }, rateHeaders);
    return true;
  }

  // Document Ingestion: Pause active/pending batch
  const batchPauseMatch = pathname.match(
    /^\/api\/v1\/memory\/ingest\/batches\/([^/]+)\/pause$/,
  );
  if (method === "POST" && batchPauseMatch) {
    const batchId = decodeURIComponent(batchPauseMatch[1]!);
    const batch = engine.ingestion.pauseBatch(userId, batchId);
    sendJson(200, { batch }, rateHeaders);
    return true;
  }

  // Document Ingestion: Resume paused batch
  const batchResumeMatch = pathname.match(
    /^\/api\/v1\/memory\/ingest\/batches\/([^/]+)\/resume$/,
  );
  if (method === "POST" && batchResumeMatch) {
    const batchId = decodeURIComponent(batchResumeMatch[1]!);
    const batch = engine.ingestion.resumeBatch(userId, batchId);
    sendJson(200, { batch }, rateHeaders);
    return true;
  }

  // Document Ingestion: Cancel active/pending batch
  const batchCancelMatch = pathname.match(
    /^\/api\/v1\/memory\/ingest\/batches\/([^/]+)\/cancel$/,
  );
  if (method === "POST" && batchCancelMatch) {
    const batchId = decodeURIComponent(batchCancelMatch[1]!);
    const batch = engine.ingestion.cancelBatch(userId, batchId);
    sendJson(200, { batch }, rateHeaders);
    return true;
  }

  // Document Ingestion: List source documents
  if (method === "GET" && pathname === "/api/v1/memory/sources") {
    const includeForgotten =
      url.searchParams.get("includeForgotten") === "true";
    const rawLimit = Number(url.searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(500, Math.floor(rawLimit))
        : 200;
    const sources = engine.docRepo.listDocuments(userId, {
      includeForgotten,
      limit,
    });
    sendJson(200, { sources }, rateHeaders);
    return true;
  }

  // Document Ingestion: Soft/Hard Forget Source Document
  const sourceForgetMatch = pathname.match(
    /^\/api\/v1\/memory\/sources\/([^/]+)\/forget$/,
  );
  if (method === "POST" && sourceForgetMatch) {
    const documentId = decodeURIComponent(sourceForgetMatch[1]!);
    const mode =
      body.mode === "hard"
        ? "hard"
        : body.mode === "soft" || body.mode === undefined
          ? "soft"
          : null;
    if (!mode) {
      sendError(
        400,
        "invalid_forget_mode",
        "mode must be 'soft' or 'hard'.",
        rateHeaders,
      );
      return true;
    }
    const result = engine.governance.forgetSourceDocument(userId, documentId, {
      mode,
      confirmIrreversible: body.confirmIrreversible === true,
    });
    sendJson(200, result, rateHeaders);
    return true;
  }

  sendError(
    404,
    "not_found",
    `Memory Observatory route ${method} ${pathname} not found`,
    rateHeaders,
  );
  return true;
}
