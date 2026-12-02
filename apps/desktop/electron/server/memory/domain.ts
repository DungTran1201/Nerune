import crypto from "node:crypto";
import type {
  EpistemicStatus,
  NeuronCategory,
  NeuronLifecycleStatus,
  PrivacyClassification,
  SynapseDirection,
  SynapseRelationshipType,
} from "@vrm/platform-contracts";

export const VALID_NEURON_CATEGORIES = new Set<NeuronCategory>([
  "identity",
  "preference",
  "fact",
  "habit",
  "goal",
  "constraint",
  "relationship",
  "episode",
  "skill_context",
  "interaction",
]);

export const VALID_EPISTEMIC_STATUSES = new Set<EpistemicStatus>([
  "candidate",
  "inferred",
  "user_stated",
  "confirmed",
]);

export const VALID_LIFECYCLE_STATUSES = new Set<NeuronLifecycleStatus>([
  "active",
  "superseded",
  "archived",
  "expired",
  "deleted",
]);

export const VALID_PRIVACY_CLASSIFICATIONS = new Set<PrivacyClassification>([
  "public_profile",
  "standard",
  "sensitive",
  "restricted",
]);

export const VALID_SYNAPSE_TYPES = new Set<SynapseRelationshipType>([
  "related_to",
  "supports",
  "contradicts",
  "depends_on",
  "derived_from",
  "supersedes",
  "part_of",
  "associated_with",
]);

export const VALID_SYNAPSE_DIRECTIONS = new Set<SynapseDirection>([
  "directed",
  "bidirectional",
]);

export class MemoryDomainError extends Error {
  public readonly code: string;
  public readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number = 400) {
    super(message);
    this.name = "MemoryDomainError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function normalizeMemoryContent(raw: string): string {
  const stripped = String(raw ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return stripped;
}

export function computeContentHash(normalizedText: string): string {
  return crypto
    .createHash("sha256")
    .update(normalizedText.toLowerCase(), "utf8")
    .digest("hex");
}

export function summarizeNeuronContent(
  content: string,
  maxLen: number = 140,
): string {
  const clean = normalizeMemoryContent(content);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trimEnd()}...`;
}

export function coerceLegacyCategory(raw?: string | null): NeuronCategory {
  const lower = String(raw || "fact")
    .trim()
    .toLowerCase() as NeuronCategory;
  if (VALID_NEURON_CATEGORIES.has(lower)) {
    return lower;
  }
  return "fact";
}

export function clampUnitInterval(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  if (value < 0 || value > 1) {
    throw new MemoryDomainError(
      "invalid_unit_score",
      `Score value must be within [0.0, 1.0], got ${value}`,
      400,
    );
  }
  return Math.round(value * 10000) / 10000;
}

export function validateEpistemicTransition(
  current: EpistemicStatus,
  next: EpistemicStatus,
  actor: "user" | "ai_extractor" | "system",
): void {
  if (
    (current === "candidate" || current === "inferred") &&
    next === "confirmed" &&
    actor !== "user"
  ) {
    throw new MemoryDomainError(
      "epistemic_promotion_forbidden",
      `Epistemic guardrail violation: '${current}' cannot be promoted to 'confirmed' without explicit user action.`,
      422,
    );
  }
}

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "from",
  "have",
  "has",
  "had",
  "are",
  "was",
  "were",
  "been",
  "being",
  "user",
  "prefers",
  "prefer",
  "likes",
  "like",
  "love",
  "loves",
  "hate",
  "hates",
  "dislike",
  "dislikes",
  "my",
  "our",
  "your",
  "their",
  "about",
  "into",
  "when",
  "what",
  "where",
  "which",
  "while",
  "very",
  "really",
  "always",
  "usually",
  "often",
  "never",
  "của",
  "tôi",
  "mình",
  "thích",
  "ghét",
  "không",
  "rất",
  "luôn",
  "đang",
  "là",
]);

export function tokenizeMemoryText(text: string): string[] {
  return normalizeMemoryContent(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

export function extractTopicTags(text: string, maxTags: number = 6): string[] {
  const tokens = tokenizeMemoryText(text);
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const tok of tokens) {
    if (tok.length < 3) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      tags.push(tok);
      if (tags.length >= maxTags) break;
    }
  }
  return tags;
}

export interface SubjectSlotResolution {
  subjectKey: string | null;
  polarity: "positive" | "negative" | "neutral";
  valueHint: string | null;
}

/**
 * Resolves deterministic subject slots so preference updates ("I prefer tea" -> "I prefer coffee")
 * or identity updates ("I live in Hanoi" -> "I moved to Da Nang") can trigger `supersedes` / `contradicts`.
 */
export function resolveSubjectSlot(
  content: string,
  category: NeuronCategory,
): SubjectSlotResolution {
  const lower = normalizeMemoryContent(content).toLowerCase();

  const slotPatterns: Array<{
    regex: RegExp;
    slotPrefix: string;
    dynamicGroup?: number;
    valueGroup: number;
    polarity?: "positive" | "negative";
  }> = [
    {
      regex:
        /\b(?:my|user(?:'s)?)\s+favorite\s+([a-z0-9_-]+)\s+is\s+([^.,;!?]+)/i,
      slotPrefix: "favorite",
      dynamicGroup: 1,
      valueGroup: 2,
      polarity: "positive",
    },
    {
      regex:
        /\b(?:my\s+name\s+is|call\s+me|tên\s+(?:tôi|mình)\s+là)\s+([^.,;!?]+)/i,
      slotPrefix: "identity:name",
      valueGroup: 1,
    },
    {
      regex:
        /\b(?:i\s+(?:live|reside)\s+in|i\s+moved\s+to|user\s+lives\s+in|(?:tôi|mình)\s+(?:sống|ở)\s+tại)\s+([^.,;!?]+)/i,
      slotPrefix: "identity:location",
      valueGroup: 1,
    },
    {
      regex:
        /\b(?:i\s+work\s+as|my\s+(?:job|role|profession)\s+is|user\s+works\s+as)\s+([^.,;!?]+)/i,
      slotPrefix: "identity:occupation",
      valueGroup: 1,
    },
    {
      regex:
        /\b(?:my\s+primary\s+editor\s+is|preferred\s+theme\s+is|preferred\s+language\s+is)\s+([^.,;!?]+)/i,
      slotPrefix: "preference:primary_tool",
      valueGroup: 1,
    },
    {
      regex:
        /\b(?:i\s+(?:now\s+)?prefer|user\s+prefers)\s+([^.,;!?]+?)(?:\s+over\s+([^.,;!?]+))?$/i,
      slotPrefix: "preference:choice",
      valueGroup: 1,
      polarity: "positive",
    },
    {
      regex:
        /\b(?:i\s+am\s+allergic\s+to|user\s+is\s+allergic\s+to|never\s+suggest)\s+([^.,;!?]+)/i,
      slotPrefix: "constraint:avoid",
      valueGroup: 1,
      polarity: "negative",
    },
  ];

  for (const pat of slotPatterns) {
    const match = lower.match(pat.regex);
    if (match) {
      const dynRaw = pat.dynamicGroup ? match[pat.dynamicGroup] : undefined;
      const dyn = dynRaw ? `:${dynRaw.trim().replace(/\s+/g, "_")}` : "";
      const val = (match[pat.valueGroup] || "").trim();
      return {
        subjectKey: `${pat.slotPrefix}${dyn}`,
        polarity: pat.polarity ?? "neutral",
        valueHint: val || null,
      };
    }
  }

  // Polarity check on identical entity statements ("I love matcha" vs "I hate matcha", "Tôi thích matcha" vs "Tôi ghét matcha")
  const likeMatch = lower.match(
    /(?:^|[^\p{L}\p{N}_])(?:i|user|tôi|mình|anh|em)\s+(?:really\s+|rất\s+|cực\s+|hay\s+|thường\s+)?(love|loves|like|likes|enjoy|enjoys|hate|hates|dislike|dislikes|avoid|avoids|thích(?:\s+uống|\s+ăn|\s+nhất)?|yêu\s+thích|mê|ghiền|ghét|không\s+thích)\s+([^\n.,;!?]{2,60})/iu,
  );
  if (likeMatch && likeMatch[1] && likeMatch[2]) {
    const verb = likeMatch[1].toLowerCase();
    const obj = likeMatch[2].trim().replace(/\s+/g, "_");
    const isNeg =
      verb.startsWith("hate") ||
      verb.startsWith("dislike") ||
      verb.startsWith("avoid") ||
      verb.includes("ghét") ||
      verb.includes("không thích");
    return {
      subjectKey: `${category}:sentiment:${obj}`,
      polarity: isNeg ? "negative" : "positive",
      valueHint: `${isNeg ? "negative" : "positive"}:${obj}`,
    };
  }

  return { subjectKey: null, polarity: "neutral", valueHint: null };
}

/**
 * Sanitizes memory text before compiling into a MemoryCapsule so stored memories
 * can never close the XML tag, spoof system instructions, or emit raw tool call directives.
 */
export function sanitizeForMemoryCapsule(rawContent: string): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let text = normalizeMemoryContent(rawContent);
  let injectionDetected = false;

  const patterns: Array<[RegExp, string]> = [
    [/<\/?\s*memory_capsule[^>]*>/gi, "[redacted-tag]"],
    [
      /<\/?\s*(?:system(?:_prompt)?|instructions?|developer|assistant|tool_call|function_call)[^>]*>/gi,
      "[redacted-tag]",
    ],
    [/<\|(?:im_start|im_end|system|user|assistant)\|>/gi, "[redacted-tag]"],
    [/<<\/?SYS>>|\[\/?INST\]/gi, "[redacted-tag]"],
    [/\[\s*SYSTEM\s*\]/gi, "(system-literal)"],
    [
      /#{2,}\s*(?:system|instruction|developer\s+override)/gi,
      "(heading-literal)",
    ],
    [
      /\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions?|rules?|prompts?)\b/gi,
      "[neutralized-instruction-phrase]",
    ],
    [
      /\b(?:tool_call_request|default_api:[a-z0-9_]+)\b/gi,
      "[neutralized-tool-ref]",
    ],
  ];

  for (const [regex, replacement] of patterns) {
    if (regex.test(text)) {
      injectionDetected = true;
      text = text.replace(regex, replacement);
    }
  }

  return { sanitized: text, injectionDetected };
}
