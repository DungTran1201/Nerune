import { performance } from "node:perf_hooks";
import type {
  EpistemicStatus,
  MemoryCapsule,
  Neuron,
  ScoredNeuron,
  Synapse,
} from "@vrm/platform-contracts";
import { createLogger } from "../services/logger.js";
import { MemoryContextCompiler } from "./context-compiler.service.js";
import type { NeuralMemoryFoundation } from "./services.js";

const logger = createLogger("HybridMemoryRetrievalService");

const EPISTEMIC_WEIGHTS: Record<EpistemicStatus, number> = {
  confirmed: 1.0,
  user_stated: 0.92,
  inferred: 0.7,
  candidate: 0.55,
};

function computeRecencyScore(updatedAtIso: string, nowMs: number): number {
  const ts = Date.parse(updatedAtIso);
  if (!Number.isFinite(ts)) return 0.5;
  const ageDays = Math.max(0, (nowMs - ts) / (1000 * 60 * 60 * 24));
  // Half-life ~30 days
  return Math.round((1 / (1 + ageDays / 30)) * 10000) / 10000;
}

export interface HybridRetrieveOptions {
  agentId?: string;
  topK?: number;
  maxChars?: number;
  maxGraphDepth?: number;
  maxGraphVisited?: number;
  minRelevanceScore?: number;
  touchAccess?: boolean;
}

/**
 * Hybrid Lexical + Semantic + Bounded Graph Retrieval (`F-MEM-03`, `ADR-0005`).
 * Automatically degrades to lexical/seed scoring if vector or graph indexers fail,
 * enforces strict user/agent/privacy scope, and compiles a provider-independent MemoryCapsule.
 */
export class HybridMemoryRetrievalService {
  private readonly compiler = new MemoryContextCompiler();

  constructor(private readonly foundation: NeuralMemoryFoundation) {}

  public retrieve(
    userId: string,
    query: string,
    options: HybridRetrieveOptions = {},
  ): MemoryCapsule {
    const t0 = performance.now();
    const topK = Math.max(1, Math.min(25, options.topK ?? 6));
    const maxChars = options.maxChars ?? 1600;
    const degradedModes: string[] = [];

    // 1. Expire elapsed temporal neurons before recall
    this.foundation.lifecycleService.expireElapsedNeurons(userId);

    // 2. Scoped active candidate fetch (excludes deleted, superseded, archived, expired, and restricted)
    const candidates = this.foundation.neuronRepo
      .listByUser(userId, {
        lifecycleStatus: "active",
        agentId: options.agentId,
        limit: 400,
      })
      .filter((n) => n.privacyClassification !== "restricted");

    if (candidates.length === 0) {
      const latencyMs = performance.now() - t0;
      this.foundation.recordRetrievalTelemetry(latencyMs, false);
      return this.compiler.compile([], [], { maxChars, degradedModes });
    }

    const candidateMap = new Map<string, Neuron>();
    for (const c of candidates) {
      candidateMap.set(c.id, c);
    }

    // 3. Lexical scoring (always available directly on authoritative neuron text)
    const lexicalScores = new Map<string, number>();
    for (const c of candidates) {
      lexicalScores.set(c.id, this.foundation.lexicalIndexer.score(query, c));
    }

    // 4. Semantic vector scoring (with graceful fallback if embeddings are missing/corrupted)
    let semanticScores = new Map<string, number>();
    let semanticAvailable = true;
    try {
      const semRes = this.foundation.semanticIndexer.scoreCandidates(
        userId,
        query,
        candidates.map((c) => c.id),
      );
      semanticScores = semRes.scores;
      if (semRes.degraded) {
        degradedModes.push("semantic_partial_fallback");
      }
      if (semanticScores.size === 0 && query.trim().length > 0) {
        semanticAvailable = false;
      }
    } catch (err: any) {
      semanticAvailable = false;
      degradedModes.push("semantic_fallback");
      logger.warn("semantic_retrieval_degraded", {
        meta: { error: err?.message || "Vector index unavailable" },
      });
    }

    // 5. Seed selection for bounded 2-hop Graph Expansion
    const seedRanking = candidates
      .map((c) => {
        const lex = lexicalScores.get(c.id) ?? 0;
        const sem = semanticScores.get(c.id) ?? 0;
        return { id: c.id, seedScore: Math.max(lex, sem * 0.95) };
      })
      .filter((s) => s.seedScore >= 0.12)
      .sort((a, b) => b.seedScore - a.seedScore)
      .slice(0, 6);

    const seedMap = new Map<string, number>(
      seedRanking.map((s) => [s.id, s.seedScore]),
    );

    let graphScores = new Map<
      string,
      { score: number; hopDistance: number; viaType?: string }
    >();
    let visitedSynapses: Synapse[] = [];

    if (seedMap.size > 0) {
      try {
        const expandedRes = this.foundation.graphIndexer.expandNeighborhood(
          userId,
          seedMap,
          {
            maxDepth: options.maxGraphDepth ?? 2,
            maxVisited: options.maxGraphVisited ?? 40,
          },
        );
        visitedSynapses = expandedRes.visitedSynapses;
        for (const [nid, node] of expandedRes.expanded.entries()) {
          if (!candidateMap.has(nid)) continue;
          graphScores.set(nid, {
            score: node.graphScore,
            hopDistance: node.hopDistance,
            viaType: node.viaSynapse.relationshipType,
          });
        }
      } catch (err: any) {
        degradedModes.push("graph_fallback");
        logger.warn("graph_retrieval_degraded", {
          meta: { error: err?.message || "Graph traversal failed" },
        });
      }
    }

    // 6. Multi-factor explainable ranking
    const nowMs = Date.now();
    const hasQuery = query.trim().length > 0;
    const minScore = options.minRelevanceScore ?? (hasQuery ? 0.14 : 0);

    const wLex = semanticAvailable ? 0.34 : 0.62;
    const wSem = semanticAvailable ? 0.3 : 0.02;
    const wGraph = 0.14;
    const wConf = 0.12;
    const wImp = 0.06;
    const wRec = 0.04;

    const scored: ScoredNeuron[] = [];
    for (const n of candidates) {
      const lex = lexicalScores.get(n.id) ?? 0;
      const sem = semanticScores.get(n.id) ?? 0;
      const gInfo = graphScores.get(n.id);
      const graph = gInfo?.score ?? 0;
      const hopDistance = gInfo?.hopDistance ?? 0;

      // Require at least minimal query signal (lexical, semantic, or graph connection) when a query is present
      if (hasQuery && lex === 0 && sem < 0.18 && graph < 0.06) {
        continue;
      }

      const confWeighted =
        Math.round(
          n.confidence * (EPISTEMIC_WEIGHTS[n.epistemicStatus] ?? 0.7) * 10000,
        ) / 10000;
      const recency = computeRecencyScore(n.updatedAt, nowMs);

      const finalScore =
        Math.round(
          (wLex * lex +
            wSem * sem +
            wGraph * graph +
            wConf * confWeighted +
            wImp * n.importance +
            wRec * recency) *
            10000,
        ) / 10000;

      if (finalScore < minScore) continue;

      const reasons: string[] = [];
      if (lex > 0) reasons.push(`lexical=${lex.toFixed(2)}`);
      if (sem > 0.15) reasons.push(`semantic=${sem.toFixed(2)}`);
      if (graph > 0)
        reasons.push(
          `graph(${gInfo?.viaType || "edge"},hop=${hopDistance})=${graph.toFixed(2)}`,
        );
      reasons.push(`epistemic=${n.epistemicStatus}`);

      scored.push({
        neuron: n,
        scoreBreakdown: {
          lexicalScore: lex,
          semanticScore: sem,
          graphScore: graph,
          confidenceScore: confWeighted,
          importanceScore: n.importance,
          recencyScore: recency,
          finalScore,
          hopDistance,
          explanation: reasons.join(", "),
        },
      });
    }

    scored.sort(
      (a, b) => b.scoreBreakdown.finalScore - a.scoreBreakdown.finalScore,
    );
    const topScored = scored.slice(0, topK);

    // Also include direct synapses among top selected neurons (e.g. `contradicts` warnings)
    if (topScored.length > 0) {
      const topIds = topScored.map((s) => s.neuron.id);
      const directEdges = this.foundation.synapseRepo.listConnectedToAny(
        userId,
        topIds,
      );
      const seenSyn = new Set(visitedSynapses.map((s) => s.id));
      for (const e of directEdges) {
        if (!seenSyn.has(e.id)) {
          visitedSynapses.push(e);
          seenSyn.add(e.id);
        }
      }
      if (options.touchAccess !== false) {
        const nowIso = new Date().toISOString();
        this.foundation.neuronRepo.touchAccess(userId, topIds, nowIso);
      }
    }

    const capsule = this.compiler.compile(topScored, visitedSynapses, {
      maxChars,
      degradedModes,
    });

    const latencyMs = performance.now() - t0;
    this.foundation.recordRetrievalTelemetry(
      latencyMs,
      capsule.degradedModes.length > 0,
    );
    return capsule;
  }
}
