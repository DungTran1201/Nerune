import type {
  EpistemicStatus,
  NeuronCategory,
  NeuronLifecycleStatus,
} from "@vrm/platform-contracts";
import type { CompanionRepository } from "../companion-repository.js";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { MemoryIngestionService } from "../memory/ingestion.service.js";
import type { HybridMemoryRetrievalService } from "../memory/retrieval.service.js";

/**
 * Handles `/api/v1/memory-graph/*` routes for Neuron/Synapse CRUD, Provenance inspection,
 * Conversational Ingestion, Hybrid Retrieval, Outbox Reconciliation, Backup/Restore, and Metrics.
 */
export async function handleMemoryGraphRoutes(
  ctx: HttpRequestContext,
  deps: {
    companionRepo: CompanionRepository;
    memoryIngestion: MemoryIngestionService;
    memoryRetrieval: HybridMemoryRetrievalService;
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

  if (!sessionUser || !pathname.startsWith("/api/v1/memory-graph")) {
    return false;
  }

  const userId = sessionUser.user.id;
  const fm = deps.companionRepo.neuralMemory;
  const headerIdemKey =
    typeof req.headers["idempotency-key"] === "string"
      ? req.headers["idempotency-key"].trim()
      : undefined;

  if (method === "GET" && pathname === "/api/v1/memory-graph") {
    const query = url.searchParams.get("query") || undefined;
    const category = (url.searchParams.get("category") || undefined) as
      NeuronCategory | undefined;
    const epistemicStatus = (url.searchParams.get("epistemicStatus") ||
      undefined) as EpistemicStatus | undefined;
    const lifecycleStatus = (url.searchParams.get("lifecycleStatus") ||
      undefined) as NeuronLifecycleStatus | "all_non_deleted" | undefined;
    const agentId = url.searchParams.get("agentId") || undefined;
    const limitRaw = Number(url.searchParams.get("limit") || "120");
    const offsetRaw = Number(url.searchParams.get("offset") || "0");

    const snapshot = fm.neuronService.getSnapshot(userId, {
      query,
      category,
      epistemicStatus,
      lifecycleStatus,
      agentId,
      limit: Number.isFinite(limitRaw)
        ? Math.min(300, Math.max(1, limitRaw))
        : 120,
      offset: Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0,
    });
    sendJson(200, snapshot, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/memory-graph/metrics") {
    sendJson(200, { metrics: fm.getMetrics(userId) }, rateHeaders);
    return true;
  }

  if (method === "GET" && pathname === "/api/v1/memory-graph/export") {
    const backup = fm.consistency.exportUserGraph(userId);
    sendJson(200, backup, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/import") {
    const res = fm.consistency.importUserGraph(
      userId,
      body,
      fm.neuronService,
      fm.synapseService,
    );
    sendJson(200, res, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/reconcile") {
    const res = fm.consistency.reconcile(userId);
    sendJson(200, res, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/ingest") {
    const res = await deps.memoryIngestion.ingest(userId, {
      text: typeof body.text === "string" ? body.text : undefined,
      candidates: Array.isArray(body.candidates) ? body.candidates : undefined,
      conversationId:
        typeof body.conversationId === "string" ? body.conversationId : null,
      messageId: typeof body.messageId === "string" ? body.messageId : null,
      agentId: typeof body.agentId === "string" ? body.agentId : null,
      idempotencyKey:
        (typeof body.idempotencyKey === "string" &&
          body.idempotencyKey.trim()) ||
        headerIdemKey ||
        null,
    });
    sendJson(200, res, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/retrieve") {
    const query = typeof body.query === "string" ? body.query : "";
    const capsule = deps.memoryRetrieval.retrieve(userId, query, {
      agentId: typeof body.agentId === "string" ? body.agentId : undefined,
      topK: typeof body.topK === "number" ? body.topK : 6,
      maxChars: typeof body.maxChars === "number" ? body.maxChars : 1600,
    });
    sendJson(200, { capsule }, rateHeaders);
    return true;
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/neurons") {
    const res = fm.neuronService.createOrReinforce(userId, {
      content: String(body.content ?? ""),
      category: body.category,
      summary: body.summary,
      subjectKey: body.subjectKey,
      topicTags: Array.isArray(body.topicTags) ? body.topicTags : undefined,
      confidence: body.confidence,
      importance: body.importance,
      epistemicStatus: body.epistemicStatus ?? "confirmed",
      privacyClassification: body.privacyClassification ?? "standard",
      agentId: body.agentId ?? null,
      validUntil: body.validUntil ?? null,
      sourceKind: "manual_user",
      actor: "user",
      idempotencyKey:
        (typeof body.idempotencyKey === "string" &&
          body.idempotencyKey.trim()) ||
        headerIdemKey ||
        null,
    });
    sendJson(res.deduplicated ? 200 : 201, res, rateHeaders);
    return true;
  }

  const confirmMatch = pathname.match(
    /^\/api\/v1\/memory-graph\/neurons\/([^/]+)\/confirm$/,
  );
  if (method === "POST" && confirmMatch && confirmMatch[1]) {
    const confirmed = fm.lifecycleService.confirmNeuron(
      userId,
      confirmMatch[1],
    );
    sendJson(200, { neuron: confirmed }, rateHeaders);
    return true;
  }

  const neuronMatch = pathname.match(
    /^\/api\/v1\/memory-graph\/neurons\/([^/]+)$/,
  );
  if (neuronMatch && neuronMatch[1]) {
    const neuronId = neuronMatch[1];
    if (method === "GET") {
      const detail = fm.neuronService.getDetail(userId, neuronId);
      sendJson(200, detail, rateHeaders);
      return true;
    }
    if (method === "PATCH") {
      const updated = fm.neuronService.updateNeuron(userId, neuronId, {
        content: body.content,
        category: body.category,
        summary: body.summary,
        subjectKey: body.subjectKey,
        topicTags: Array.isArray(body.topicTags) ? body.topicTags : undefined,
        confidence: body.confidence,
        importance: body.importance,
        epistemicStatus: body.epistemicStatus,
        lifecycleStatus: body.lifecycleStatus,
        privacyClassification: body.privacyClassification,
        validUntil: body.validUntil,
        actor: "user",
        changeReason:
          typeof body.changeReason === "string"
            ? body.changeReason
            : "user_ui_update",
      });
      sendJson(200, { neuron: updated }, rateHeaders);
      return true;
    }
    if (method === "DELETE") {
      const hard = url.searchParams.get("hard") !== "false";
      fm.lifecycleService.deleteNeuron(userId, neuronId, { hard });
      sendJson(200, { message: "Neuron deleted", id: neuronId }, rateHeaders);
      return true;
    }
  }

  if (method === "POST" && pathname === "/api/v1/memory-graph/synapses") {
    const syn = fm.synapseService.createSynapse(userId, {
      sourceNeuronId: String(body.sourceNeuronId ?? ""),
      targetNeuronId: String(body.targetNeuronId ?? ""),
      relationshipType: body.relationshipType,
      direction: body.direction,
      weight: body.weight,
      confidence: body.confidence,
      provenanceSummary: body.provenanceSummary,
    });
    sendJson(201, { synapse: syn }, rateHeaders);
    return true;
  }

  const synMatch = pathname.match(
    /^\/api\/v1\/memory-graph\/synapses\/([^/]+)$/,
  );
  if (method === "DELETE" && synMatch && synMatch[1]) {
    fm.synapseService.deleteSynapse(userId, synMatch[1]);
    sendJson(200, { message: "Synapse deleted", id: synMatch[1] }, rateHeaders);
    return true;
  }

  sendError(
    404,
    "not_found",
    `Memory Graph route ${method} ${pathname} not found`,
  );
  return true;
}
