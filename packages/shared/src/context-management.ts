import type {
  ContextCompressionStrategy,
  ContextManagementConfig,
  ContextManagementPartialConfig,
} from "@vrm/platform-contracts";

export const CONTEXT_STEPS_MIN = 1;
export const CONTEXT_STEPS_MAX = 200;
export const CONTEXT_TOKEN_BUDGET_MIN = 256;
export const CONTEXT_TOKEN_BUDGET_MAX = 128000;

export const DEFAULT_CONTEXT_MANAGEMENT_CONFIG: ContextManagementConfig = {
  enabled: false,
  conversationSteps: 12,
  tokenBudget: 2048,
  compressionStrategy: "adaptive",
  incrementalCompression: true,
  preserveGoals: true,
  preserveDecisions: true,
  preserveConstraints: true,
  preserveFacts: true,
};

export function normalizeCompressionStrategy(
  raw: unknown,
  fallback: ContextCompressionStrategy = "adaptive",
): ContextCompressionStrategy {
  if (raw === "raw" || raw === "structured" || raw === "adaptive") {
    return raw;
  }
  return fallback;
}

function clampInt(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(raw)));
}

/**
 * Sanitizes a full ContextManagementConfig and enforces component dependency rules:
 * - When `compressionStrategy === "raw"`, incremental compression is disabled
 *   because raw history is passed without structured synthesis.
 */
export function sanitizeContextManagementConfig(
  raw: Partial<ContextManagementConfig> | null | undefined,
  fallback: ContextManagementConfig = DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
): ContextManagementConfig {
  const src = raw && typeof raw === "object" ? raw : {};
  const strategy = normalizeCompressionStrategy(
    src.compressionStrategy,
    fallback.compressionStrategy,
  );
  const rawIncremental =
    typeof src.incrementalCompression === "boolean"
      ? src.incrementalCompression
      : fallback.incrementalCompression;

  return {
    enabled: typeof src.enabled === "boolean" ? src.enabled : fallback.enabled,
    conversationSteps: clampInt(
      src.conversationSteps,
      CONTEXT_STEPS_MIN,
      CONTEXT_STEPS_MAX,
      fallback.conversationSteps,
    ),
    tokenBudget: clampInt(
      src.tokenBudget,
      CONTEXT_TOKEN_BUDGET_MIN,
      CONTEXT_TOKEN_BUDGET_MAX,
      fallback.tokenBudget,
    ),
    compressionStrategy: strategy,
    incrementalCompression: strategy === "raw" ? false : rawIncremental,
    preserveGoals:
      typeof src.preserveGoals === "boolean"
        ? src.preserveGoals
        : fallback.preserveGoals,
    preserveDecisions:
      typeof src.preserveDecisions === "boolean"
        ? src.preserveDecisions
        : fallback.preserveDecisions,
    preserveConstraints:
      typeof src.preserveConstraints === "boolean"
        ? src.preserveConstraints
        : fallback.preserveConstraints,
    preserveFacts:
      typeof src.preserveFacts === "boolean"
        ? src.preserveFacts
        : fallback.preserveFacts,
  };
}

/**
 * Sanitizes a partial override (model or conversation scope), keeping undefined
 * fields unset so they continue inheriting from lower-precedence layers.
 */
export function sanitizeContextManagementOverride(
  raw: ContextManagementPartialConfig | null | undefined,
): ContextManagementPartialConfig {
  if (!raw || typeof raw !== "object") return {};
  const out: ContextManagementPartialConfig = {};
  if (typeof raw.enabled === "boolean") out.enabled = raw.enabled;
  if (
    typeof raw.conversationSteps === "number" &&
    Number.isFinite(raw.conversationSteps)
  ) {
    out.conversationSteps = clampInt(
      raw.conversationSteps,
      CONTEXT_STEPS_MIN,
      CONTEXT_STEPS_MAX,
      DEFAULT_CONTEXT_MANAGEMENT_CONFIG.conversationSteps,
    );
  }
  if (typeof raw.tokenBudget === "number" && Number.isFinite(raw.tokenBudget)) {
    out.tokenBudget = clampInt(
      raw.tokenBudget,
      CONTEXT_TOKEN_BUDGET_MIN,
      CONTEXT_TOKEN_BUDGET_MAX,
      DEFAULT_CONTEXT_MANAGEMENT_CONFIG.tokenBudget,
    );
  }
  if (
    raw.compressionStrategy === "raw" ||
    raw.compressionStrategy === "structured" ||
    raw.compressionStrategy === "adaptive"
  ) {
    out.compressionStrategy = raw.compressionStrategy;
  }
  if (typeof raw.incrementalCompression === "boolean") {
    out.incrementalCompression =
      out.compressionStrategy === "raw" ? false : raw.incrementalCompression;
  }
  if (typeof raw.preserveGoals === "boolean") {
    out.preserveGoals = raw.preserveGoals;
  }
  if (typeof raw.preserveDecisions === "boolean") {
    out.preserveDecisions = raw.preserveDecisions;
  }
  if (typeof raw.preserveConstraints === "boolean") {
    out.preserveConstraints = raw.preserveConstraints;
  }
  if (typeof raw.preserveFacts === "boolean") {
    out.preserveFacts = raw.preserveFacts;
  }
  return out;
}

/**
 * Deterministic token estimator (~4 chars per token for Latin text, ~1.8 chars
 * per token for CJK/non-ASCII) to avoid external tokenizer dependencies.
 */
export function estimateContextTokens(text: string): number {
  if (!text) return 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
  }
  const ascii = text.length - nonAscii;
  return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 1.8));
}
