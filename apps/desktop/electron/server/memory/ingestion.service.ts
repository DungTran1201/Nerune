import { performance } from "node:perf_hooks";
import type {
  EpistemicStatus,
  ExtractedMemoryCandidate,
  Neuron,
  NeuronCategory,
  Synapse,
} from "@vrm/platform-contracts";
import type { AIRuntimeGateway } from "../runtime/ai-runtime-gateway.js";
import { createLogger } from "../services/logger.js";
import {
  extractTopicTags,
  normalizeMemoryContent,
  resolveSubjectSlot,
  summarizeNeuronContent,
} from "./domain.js";
import type { NeuralMemoryFoundation } from "./services.js";

const logger = createLogger("MemoryIngestionService");

const FILLER_REGEX =
  /^(?:hi|hello|hey|yo|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|ok|okay|cool|nice|xin\s+chào|chào(?:\s+bạn|\s+em)?|cảm\s+ơn|ừ|ờ|vâng)[!.,?\s]*$/i;

interface ExtractionRule {
  regex: RegExp;
  category: NeuronCategory;
  epistemicStatus: EpistemicStatus;
  confidence: number;
  importance: number;
  fixedSlot?: string;
}

const LOCAL_EXTRACTION_RULES: ExtractionRule[] = [
  {
    regex:
      /\b(?:my\s+name\s+is|call\s+me|tên\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{2,80})/i,
    category: "identity",
    epistemicStatus: "user_stated",
    confidence: 0.95,
    importance: 0.9,
    fixedSlot: "identity:name",
  },
  {
    regex:
      /\b(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|(?:tôi|mình)\s+(?:sống|ở)\s+tại)\s+([^.!?\n]{2,100})/i,
    category: "identity",
    epistemicStatus: "user_stated",
    confidence: 0.92,
    importance: 0.82,
    fixedSlot: "identity:location",
  },
  {
    regex:
      /\b(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|(?:tôi|mình)\s+làm\s+nghề)\s+([^.!?\n]{2,100})/i,
    category: "identity",
    epistemicStatus: "user_stated",
    confidence: 0.92,
    importance: 0.84,
    fixedSlot: "identity:occupation",
  },
  {
    regex: /\bmy\s+favorite\s+([a-z0-9_-]+)\s+is\s+([^.!?\n]{2,100})/i,
    category: "preference",
    epistemicStatus: "user_stated",
    confidence: 0.92,
    importance: 0.78,
  },
  {
    regex:
      /\b(?:i\s+(?:now\s+)?(?:really\s+)?(?:prefer|love|like|enjoy|hate|dislike)|(?:tôi|mình)\s+(?:rất\s+)?(?:thích|yêu\s+thích|ghét))\s+([^.!?\n]{2,140})/i,
    category: "preference",
    epistemicStatus: "user_stated",
    confidence: 0.88,
    importance: 0.74,
  },
  {
    regex:
      /\b(?:i\s+am\s+allergic\s+to|please\s+(?:never|do\s+not|don't)|always\s+avoid|đừng\s+bao\s+giờ)\s+([^.!?\n]{2,140})/i,
    category: "constraint",
    epistemicStatus: "user_stated",
    confidence: 0.94,
    importance: 0.92,
    fixedSlot: "constraint:avoid",
  },
  {
    regex:
      /\b(?:my\s+goal\s+is|i\s+(?:am\s+building|want\s+to\s+build|plan\s+to|aim\s+to)|mục\s+tiêu\s+của\s+(?:tôi|mình)\s+là)\s+([^.!?\n]{3,160})/i,
    category: "goal",
    epistemicStatus: "user_stated",
    confidence: 0.88,
    importance: 0.8,
  },
  {
    regex:
      /\b(?:every\s+(?:morning|day|evening|night|week)|i\s+usually|mỗi\s+(?:sáng|ngày|tối))\s+([^.!?\n]{3,140})/i,
    category: "habit",
    epistemicStatus: "user_stated",
    confidence: 0.85,
    importance: 0.7,
  },
  {
    regex:
      /\b(?:my\s+(?:partner|wife|husband|sister|brother|mentor|teammate|friend|dog|cat)\s+is)\s+([^.!?\n]{2,120})/i,
    category: "relationship",
    epistemicStatus: "user_stated",
    confidence: 0.89,
    importance: 0.75,
  },
  {
    regex:
      /\b(?:maybe\s+i\s+(?:should|might|will)|i\s+might\s+try|có\s+lẽ\s+(?:tôi|mình)\s+sẽ)\s+([^.!?\n]{3,140})/i,
    category: "goal",
    epistemicStatus: "inferred",
    confidence: 0.62,
    importance: 0.52,
  },
  {
    regex:
      /\b(?:remember\s+that|note\s+that|hãy\s+nhớ\s+rằng)\s+([^.!?\n]{4,200})/i,
    category: "fact",
    epistemicStatus: "user_stated",
    confidence: 0.93,
    importance: 0.85,
  },
];

export function extractMemoryCandidatesLocal(
  rawText: string,
): ExtractedMemoryCandidate[] {
  const cleaned = normalizeMemoryContent(rawText);
  if (!cleaned || cleaned.length < 6 || FILLER_REGEX.test(cleaned)) {
    return [];
  }

  const clauses = cleaned
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const out: ExtractedMemoryCandidate[] = [];
  const seen = new Set<string>();

  for (const clause of clauses) {
    if (
      clause.endsWith("?") &&
      !clause.toLowerCase().includes("remember that")
    ) {
      continue;
    }

    for (const rule of LOCAL_EXTRACTION_RULES) {
      const match = clause.match(rule.regex);
      if (!match) continue;

      const key = clause.toLowerCase();
      if (seen.has(key)) break;
      seen.add(key);

      const resolved = resolveSubjectSlot(clause, rule.category);
      out.push({
        content: clause.slice(0, 2000),
        summary: summarizeNeuronContent(clause, 140),
        category: rule.category,
        subjectKey: rule.fixedSlot ?? resolved.subjectKey,
        topicTags: extractTopicTags(clause),
        epistemicStatus: rule.epistemicStatus,
        confidence: rule.confidence,
        importance: rule.importance,
      });
      break;
    }

    if (out.length >= 8) break;
  }

  return out;
}

export interface IngestMemoryInput {
  text?: string;
  candidates?: ExtractedMemoryCandidate[];
  conversationId?: string | null;
  messageId?: string | null;
  agentId?: string | null;
  idempotencyKey?: string | null;
}

export interface IngestMemoryResult {
  neurons: Neuron[];
  synapses: Synapse[];
  deduplicatedCount: number;
  usedFallbackExtractor: boolean;
  latencyMs: number;
}

export class MemoryIngestionService {
  constructor(
    private readonly foundation: NeuralMemoryFoundation,
    private readonly runtimeGateway?: AIRuntimeGateway,
  ) {}

  public async ingest(
    userId: string,
    input: IngestMemoryInput,
  ): Promise<IngestMemoryResult> {
    const t0 = performance.now();
    let usedFallbackExtractor = false;
    let candidates: ExtractedMemoryCandidate[] = input.candidates
      ? [...input.candidates]
      : [];

    if (candidates.length === 0 && input.text && input.text.trim()) {
      if (this.runtimeGateway?.extractMemories) {
        try {
          const sidecarRes = await this.runtimeGateway.extractMemories({
            text: input.text,
            conversationId: input.conversationId,
            messageId: input.messageId,
            agentId: input.agentId,
          });
          candidates = sidecarRes.candidates || [];
        } catch (err: any) {
          usedFallbackExtractor = true;
          this.foundation.fallbackCount += 1;
          logger.warn("sidecar_memory_extract_fallback", {
            meta: {
              reason: err?.message || "Sidecar extraction unavailable",
              conversationId: input.conversationId ?? null,
            },
          });
          candidates = extractMemoryCandidatesLocal(input.text);
        }
      } else {
        candidates = extractMemoryCandidatesLocal(input.text);
      }
    }

    const persistedNeurons: Neuron[] = [];
    const createdSynapses: Synapse[] = [];
    let deduplicatedCount = 0;

    for (let idx = 0; idx < candidates.length; idx++) {
      const cand = candidates[idx];
      if (!cand || !cand.content || !cand.content.trim()) continue;

      // Never allow AI extraction to masquerade as user-confirmed truth
      const safeEpistemic: EpistemicStatus =
        cand.epistemicStatus === "confirmed"
          ? "user_stated"
          : cand.epistemicStatus || "candidate";
      const actor =
        safeEpistemic === "user_stated" ? "user" : ("ai_extractor" as const);

      const perItemKey = input.idempotencyKey
        ? `${input.idempotencyKey}#${idx}`
        : null;

      const res = this.foundation.neuronService.createOrReinforce(userId, {
        content: cand.content,
        summary: cand.summary,
        category: cand.category,
        subjectKey: cand.subjectKey,
        topicTags: cand.topicTags,
        confidence: cand.confidence,
        importance: cand.importance,
        epistemicStatus: safeEpistemic,
        agentId: input.agentId ?? null,
        sourceKind: "conversation",
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        idempotencyKey: perItemKey,
        actor,
        excerpt: (input.text || cand.content).slice(0, 400),
      });

      persistedNeurons.push(res.neuron);
      if (res.deduplicated) {
        deduplicatedCount += 1;
      }
      for (const s of res.createdSynapses) {
        if (!createdSynapses.some((existing) => existing.id === s.id)) {
          createdSynapses.push(s);
        }
      }
    }

    // Link co-mentioned distinct neurons extracted from the same utterance (`associated_with`)
    if (persistedNeurons.length >= 2) {
      const limit = Math.min(persistedNeurons.length, 5);
      for (let i = 0; i < limit; i++) {
        const src = persistedNeurons[i];
        if (!src) continue;
        for (let j = i + 1; j < limit; j++) {
          const peer = persistedNeurons[j];
          if (!peer || peer.id === src.id) continue;
          const existing = this.foundation.synapseRepo.findBetween(
            userId,
            src.id,
            peer.id,
          );
          if (existing.length === 0) {
            const coSyn = this.foundation.synapseRepo.upsertSynapse({
              userId,
              sourceNeuronId: src.id,
              targetNeuronId: peer.id,
              relationshipType: "associated_with",
              direction: "bidirectional",
              weight: 0.68,
              confidence: 0.82,
              provenanceSummary: input.conversationId
                ? `Co-mentioned in conversation ${input.conversationId}`
                : "Co-mentioned in utterance",
            });
            createdSynapses.push(coSyn);
          }
        }
      }
    }

    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    if (candidates.length > 0) {
      this.foundation.recordIngestionTelemetry(latencyMs);
    }

    return {
      neurons: persistedNeurons,
      synapses: createdSynapses,
      deduplicatedCount,
      usedFallbackExtractor,
      latencyMs,
    };
  }
}
