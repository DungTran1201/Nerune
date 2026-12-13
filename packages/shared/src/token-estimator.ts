import type {
  ChatAttachment,
  ContextCostBreakdown,
  ContextPlan,
  PromptLayerSpec,
  SkillManifest,
  ToolManifest,
} from "@vrm/platform-contracts";

export const DEFAULT_CONTEXT_PLAN: Omit<ContextPlan, "planId"> = {
  includeCorePrompt: true,
  includeSafetyRules: true,
  includeAgentInstructions: true,
  includeDomainInstructions: true,
  includeMemoryCapsule: true,
  includeToolTextSummary: true,
};

export function createContextPlan(
  planId: string,
  overrides?: Partial<ContextPlan>,
): ContextPlan {
  return {
    ...DEFAULT_CONTEXT_PLAN,
    ...overrides,
    planId: overrides?.planId || planId,
  };
}

/**
 * Deterministic token estimator (~4 chars/token for ASCII, ~1.8 chars/token for non-ASCII).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let nonAscii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
  }
  const ascii = text.length - nonAscii;
  return Math.max(1, Math.ceil(ascii / 4 + nonAscii / 1.8));
}

export function estimateContextCost(input: {
  layers: PromptLayerSpec[];
  skillManifests: SkillManifest[];
  memoryText: string;
  toolsText: string;
  toolManifests: ToolManifest[];
  history?: Array<{ content: string }>;
  attachments?: ChatAttachment[];
}): ContextCostBreakdown {
  const layerTokens = (kind: PromptLayerSpec["kind"]) =>
    input.layers.find((l) => l.kind === kind && l.enabled)?.estimatedTokens ??
    0;

  const corePromptTokens = layerTokens("core_prompt");
  const safetyRulesTokens = layerTokens("safety_rules");
  const agentInstructionsTokens = layerTokens("agent_instructions");
  const domainInstructionsTokens = layerTokens("domain_instructions");

  const skillsTokens = input.skillManifests.reduce(
    (sum, s) => sum + (s.contentLoaded ? s.metadata.contentTokensEst : 0),
    0,
  );
  const memoryTokens = estimateTokens(input.memoryText);
  const toolsTextTokens = estimateTokens(input.toolsText);
  const toolsSchemaTokens = input.toolManifests.reduce(
    (sum, t) => sum + t.schema.schemaTokensEst,
    0,
  );
  const historyTokens = (input.history || []).reduce(
    (sum, m) => sum + estimateTokens(m.content) + 4,
    0,
  );
  const attachmentsTokens = (input.attachments || []).reduce((sum, a) => {
    const text = a.textContent || a.excerpt || "";
    return sum + estimateTokens(text);
  }, 0);

  const totalEstimatedTokens =
    corePromptTokens +
    safetyRulesTokens +
    agentInstructionsTokens +
    domainInstructionsTokens +
    skillsTokens +
    memoryTokens +
    toolsTextTokens +
    toolsSchemaTokens +
    historyTokens +
    attachmentsTokens;

  return {
    corePromptTokens,
    safetyRulesTokens,
    agentInstructionsTokens,
    domainInstructionsTokens,
    skillsTokens,
    memoryTokens,
    toolsTextTokens,
    toolsSchemaTokens,
    historyTokens,
    attachmentsTokens,
    totalEstimatedTokens,
  };
}
