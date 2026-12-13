import type { ToolDefinition } from "./index.js";

export type PromptLayerKind =
  "core_prompt" | "safety_rules" | "agent_instructions" | "domain_instructions";

export interface PromptLayerSpec {
  kind: PromptLayerKind;
  content: string;
  estimatedTokens: number;
  enabled: boolean;
}

export interface SkillMetadata {
  id: string;
  name: string;
  category: string;
  description: string;
  scope: "global" | "agent";
  priority: number;
  contentTokensEst: number;
}

export interface SkillManifest {
  metadata: SkillMetadata;
  content: string;
  contentLoaded: boolean;
}

export type ToolExecutionSource = "builtin" | "f13-solaris" | "custom";

export interface ToolCatalogEntry {
  id: string;
  name: string;
  canonicalName: string;
  description: string;
  category: ToolDefinition["category"];
  permissionLevel: ToolDefinition["permissionLevel"];
  requiresConfirmation: boolean;
  executionSource: ToolExecutionSource;
}

export interface ToolSchemaSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  schemaTokensEst: number;
}

export interface ToolManifest {
  catalog: ToolCatalogEntry;
  schema: ToolSchemaSpec;
}

export interface ContextPlan {
  planId: string;
  includeCorePrompt: boolean;
  includeSafetyRules: boolean;
  includeAgentInstructions: boolean;
  includeDomainInstructions: boolean;
  includeMemoryCapsule: boolean;
  includeToolTextSummary: boolean;
  skillIds?: string[];
  toolNames?: string[];
  historyLimit?: number;
}

export interface ContextCostBreakdown {
  corePromptTokens: number;
  safetyRulesTokens: number;
  agentInstructionsTokens: number;
  domainInstructionsTokens: number;
  skillsTokens: number;
  memoryTokens: number;
  toolsTextTokens: number;
  toolsSchemaTokens: number;
  historyTokens: number;
  attachmentsTokens: number;
  totalEstimatedTokens: number;
}
