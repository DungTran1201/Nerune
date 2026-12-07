import crypto from "node:crypto";
import type { Neuron, Synapse } from "@vrm/platform-contracts";
import { normalizeMemoryContent, tokenizeMemoryText } from "./domain.js";
import type {
  MemoryIndexRepository,
  NeuronRepository,
  SynapseRepository,
} from "./repositories.js";

export const DEFAULT_EMBEDDING_DIMENSIONS = 128;
export const DEFAULT_EMBEDDING_MODEL = "ycw-hashed-ngram-128d-v1";

/**
 * Pluggable embedding strategy interface so lightweight deterministic hashing
 * can coexist with future local ONNX or remote semantic embedding models
 * without changing retrieval or outbox callers.
 */
export interface EmbeddingProvider {
  readonly id: string;
  readonly dimensions: number;
  embed(text: string): number[];
}

export class HashedNgramEmbeddingProvider implements EmbeddingProvider {
  public readonly id = DEFAULT_EMBEDDING_MODEL;

  constructor(
    public readonly dimensions: number = DEFAULT_EMBEDDING_DIMENSIONS,
  ) {}

  public embed(text: string): number[] {
    return computeDeterministicEmbedding(text, this.dimensions);
  }
}

export const defaultEmbeddingProvider: EmbeddingProvider =
  new HashedNgramEmbeddingProvider();

/**
 * Deterministic L2-normalized hashed word + character-3gram vector.
 * Runs 100% locally in <0.2ms, works offline without network calls,
 * and can always be rebuilt deterministically from `memory_neurons.content`.
 */
export function computeDeterministicEmbedding(
  text: string,
  dimensions: number = DEFAULT_EMBEDDING_DIMENSIONS,
): number[] {
  const vec = new Float64Array(dimensions);
  const clean = normalizeMemoryContent(text).toLowerCase();
  if (!clean) {
    return Array.from(vec);
  }

  const tokens = tokenizeMemoryText(clean);
  const features: Array<{ term: string; weight: number }> = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i] ?? "";
    if (!tok) continue;
    features.push({ term: `w:${tok}`, weight: 1.4 });
    const nextTok = tokens[i + 1];
    if (nextTok) {
      features.push({ term: `bg:${tok}_${nextTok}`, weight: 1.1 });
    }
    if (tok.length >= 4) {
      for (let j = 0; j <= tok.length - 3; j++) {
        features.push({ term: `c3:${tok.slice(j, j + 3)}`, weight: 0.45 });
      }
    }
  }

  if (features.length === 0) {
    features.push({ term: `raw:${clean.slice(0, 32)}`, weight: 1.0 });
  }

  for (const feat of features) {
    const digest = crypto.createHash("md5").update(feat.term, "utf8").digest();
    const idx = digest.readUInt16LE(0) % dimensions;
    const sign = ((digest[2] ?? 0) & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * feat.weight;
  }

  let normSq = 0;
  for (let i = 0; i < dimensions; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 1e-12) {
    for (let i = 0; i < dimensions; i++) {
      vec[i] = Math.round(((vec[i] ?? 0) / norm) * 1e6) / 1e6;
    }
  }

  return Array.from(vec);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 1e-12 || normB <= 1e-12) return 0;
  const sim = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, sim));
}

export class LexicalIndexer {
  public score(query: string, neuron: Neuron): number {
    const queryNorm = normalizeMemoryContent(query).toLowerCase();
    if (!queryNorm) return 0;

    const queryTokens = tokenizeMemoryText(queryNorm);
    const contentLower = neuron.normalizedContent.toLowerCase();

    if (queryTokens.length === 0) {
      return contentLower.includes(queryNorm) ? 1.0 : 0;
    }

    const neuronTokenSet = new Set(tokenizeMemoryText(contentLower));
    neuronTokenSet.add(neuron.category.toLowerCase());
    for (const tag of neuron.topicTags) {
      neuronTokenSet.add(tag.toLowerCase());
    }

    let matched = 0;
    for (const qt of queryTokens) {
      if (neuronTokenSet.has(qt) || contentLower.includes(qt)) {
        matched += 1;
      }
    }

    let ratio = matched / queryTokens.length;
    if (queryNorm.length >= 5 && contentLower.includes(queryNorm)) {
      ratio = Math.min(1, ratio + 0.25);
    }
    if (
      neuron.subjectKey &&
      queryTokens.some((qt) => neuron.subjectKey!.toLowerCase().includes(qt))
    ) {
      ratio = Math.min(1, ratio + 0.15);
    }

    return Math.round(ratio * 10000) / 10000;
  }
}

export class SemanticIndexer {
  private failureInjector: ((neuronId: string) => void) | null = null;

  constructor(private readonly indexRepo: MemoryIndexRepository) {}

  public setFailureInjectorForTesting(
    fn: ((neuronId: string) => void) | null,
  ): void {
    this.failureInjector = fn;
  }

  public indexNeuron(neuron: Neuron): number[] {
    if (this.failureInjector) {
      this.failureInjector(neuron.id);
    }
    const textForEmbedding = [
      neuron.content,
      neuron.subjectKey || "",
      neuron.topicTags.join(" "),
    ]
      .filter(Boolean)
      .join(" ");
    const vector = computeDeterministicEmbedding(textForEmbedding);
    this.indexRepo.upsertEmbedding({
      neuronId: neuron.id,
      userId: neuron.userId,
      modelName: DEFAULT_EMBEDDING_MODEL,
      dimensions: vector.length,
      vector,
      contentHash: neuron.contentHash,
    });
    return vector;
  }

  public removeNeuronEmbedding(userId: string, neuronId: string): void {
    this.indexRepo.deleteEmbedding(userId, neuronId);
  }

  public scoreCandidates(
    userId: string,
    query: string,
    neuronIds: string[],
  ): { scores: Map<string, number>; degraded: boolean } {
    const scores = new Map<string, number>();
    if (!neuronIds.length || !query.trim()) {
      return { scores, degraded: false };
    }

    const queryVec = computeDeterministicEmbedding(query);
    const storedMap = this.indexRepo.getEmbeddingsMap(userId, neuronIds);
    let degraded = false;

    for (const id of neuronIds) {
      const vec = storedMap.get(id);
      if (!vec || vec.length !== queryVec.length) {
        degraded = true;
        continue;
      }
      scores.set(id, cosineSimilarity(queryVec, vec));
    }

    return { scores, degraded };
  }
}

export interface GraphExpansionNode {
  neuronId: string;
  hopDistance: number;
  graphScore: number;
  viaSynapse: Synapse;
}

export class GraphIndexer {
  private failureInjector: ((neuronId: string) => void) | null = null;

  constructor(
    private readonly neuronRepo: NeuronRepository,
    private readonly synapseRepo: SynapseRepository,
  ) {}

  public setFailureInjectorForTesting(
    fn: ((neuronId: string) => void) | null,
  ): void {
    this.failureInjector = fn;
  }

  /**
   * Automatically discovers meaningful relationships (`related_to`, `supports`, `part_of`)
   * based on shared topic tags and category affinities without creating duplicate or noisy edges.
   */
  public linkRelatedNeurons(
    neuron: Neuron,
    maxAutoEdges: number = 4,
  ): Synapse[] {
    if (this.failureInjector) {
      this.failureInjector(neuron.id);
    }
    if (neuron.lifecycleStatus !== "active" || neuron.topicTags.length === 0) {
      return [];
    }

    const peers = this.neuronRepo.listByUser(neuron.userId, {
      lifecycleStatus: "active",
      agentId: neuron.agentId ?? undefined,
      limit: 80,
    });

    const myTags = new Set(neuron.topicTags.map((t) => t.toLowerCase()));
    const candidates: Array<{
      peer: Neuron;
      overlap: string[];
      score: number;
    }> = [];

    for (const peer of peers) {
      if (peer.id === neuron.id) continue;
      const overlap = peer.topicTags.filter((t) => myTags.has(t.toLowerCase()));
      if (overlap.length === 0) continue;

      const unionSize = new Set([
        ...myTags,
        ...peer.topicTags.map((t) => t.toLowerCase()),
      ]).size;
      const jaccard = unionSize > 0 ? overlap.length / unionSize : 0;
      if (overlap.length >= 2 || jaccard >= 0.34) {
        candidates.push({ peer, overlap, score: jaccard });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const created: Synapse[] = [];

    for (const cand of candidates.slice(0, maxAutoEdges)) {
      const existing = this.synapseRepo.findBetween(
        neuron.userId,
        neuron.id,
        cand.peer.id,
      );
      if (existing.length > 0) continue;

      let relType: Synapse["relationshipType"] = "related_to";
      let direction: Synapse["direction"] = "bidirectional";
      if (neuron.category === "goal" && cand.peer.category === "habit") {
        relType = "supports";
        direction = "directed";
      } else if (
        neuron.category === "skill_context" &&
        cand.peer.category === "fact"
      ) {
        relType = "part_of";
        direction = "directed";
      }

      const syn = this.synapseRepo.upsertSynapse({
        userId: neuron.userId,
        sourceNeuronId: neuron.id,
        targetNeuronId: cand.peer.id,
        relationshipType: relType,
        direction,
        weight: Math.min(0.95, Math.max(0.45, cand.score + 0.3)),
        confidence: 0.78,
        provenanceSummary: `Shared concepts: ${cand.overlap.slice(0, 3).join(", ")}`,
      });
      created.push(syn);
    }

    return created;
  }

  /**
   * Cycle-safe bounded BFS expansion (`maxDepth <= 2`, `maxVisited <= 40`).
   */
  public expandNeighborhood(
    userId: string,
    seedScores: Map<string, number>,
    options: { maxDepth?: number; maxVisited?: number } = {},
  ): { expanded: Map<string, GraphExpansionNode>; visitedSynapses: Synapse[] } {
    if (this.failureInjector && seedScores.size > 0) {
      const firstId = seedScores.keys().next().value as string;
      this.failureInjector(firstId);
    }

    const maxDepth = Math.min(3, Math.max(1, options.maxDepth ?? 2));
    const maxVisited = Math.min(100, Math.max(5, options.maxVisited ?? 40));

    const visitedNodes = new Set<string>(seedScores.keys());
    const expanded = new Map<string, GraphExpansionNode>();
    const synapseMap = new Map<string, Synapse>();

    let frontier: Array<{
      neuronId: string;
      baseScore: number;
      depth: number;
    }> = Array.from(seedScores.entries()).map(([neuronId, score]) => ({
      neuronId,
      baseScore: Math.max(0.25, score),
      depth: 0,
    }));

    while (frontier.length > 0 && visitedNodes.size < maxVisited) {
      const currentBatch = frontier;
      frontier = [];

      const batchIds = currentBatch.map((f) => f.neuronId);
      const edges = this.synapseRepo.listConnectedToAny(userId, batchIds);

      for (const node of currentBatch) {
        if (node.depth >= maxDepth) continue;
        const hopDecay = node.depth === 0 ? 0.72 : 0.45;

        for (const syn of edges) {
          if (syn.lifecycleStatus !== "active") continue;
          if (syn.relationshipType === "supersedes") {
            // Do not revive superseded historical targets during active recall
            continue;
          }

          let neighborId: string | null = null;
          if (syn.sourceNeuronId === node.neuronId) {
            neighborId = syn.targetNeuronId;
          } else if (syn.targetNeuronId === node.neuronId) {
            neighborId = syn.sourceNeuronId;
          }
          if (!neighborId) continue;

          synapseMap.set(syn.id, syn);
          const propagated =
            Math.round(
              node.baseScore * syn.weight * syn.confidence * hopDecay * 10000,
            ) / 10000;

          const prev = expanded.get(neighborId);
          if (!prev || propagated > prev.graphScore) {
            expanded.set(neighborId, {
              neuronId: neighborId,
              hopDistance: node.depth + 1,
              graphScore: Math.min(1, propagated),
              viaSynapse: syn,
            });
          }

          if (!visitedNodes.has(neighborId) && visitedNodes.size < maxVisited) {
            visitedNodes.add(neighborId);
            frontier.push({
              neuronId: neighborId,
              baseScore: propagated,
              depth: node.depth + 1,
            });
          }
        }
      }
    }

    return {
      expanded,
      visitedSynapses: Array.from(synapseMap.values()),
    };
  }
}
