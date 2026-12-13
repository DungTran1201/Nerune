import type { ToolDefinition } from "./index.js";

export type PromptLayerKind =
  "core_prompt" | "safety_rules" | "agent_instructions" | "domain_instructions";

export interface PromptLayerSpec {
  kind: PromptLayerKind;
  content: string;
  estimatedTokens: number;
  enabled: boolean;
}

export type SkillLifecycleState = "available" | "selected" | "loaded";

export type SkillLoadPolicy = "on_demand" | "always" | "core_only";

export type SkillSectionKind =
  "overview" | "core_instructions" | "workflow" | "examples" | "references";

export interface SkillSections {
  overview?: string;
  coreInstructions: string;
  workflow?: string;
  examples?: string;
  references?: string;
}

export interface SkillMetadata {
  id: string;
  name: string;
  category: string;
  description: string;
  scope: "global" | "agent";
  priority: number;
  contentTokensEst: number;
  tags?: string[];
  intents?: IntentCategory[];
  loadPolicy?: SkillLoadPolicy;
  version?: string;
  dependencies?: string[];
  requiredTools?: string[];
  estimatedTokenBudget?: number;
}

export interface SkillManifest {
  metadata: SkillMetadata;
  state: SkillLifecycleState;
  loadedSections: SkillSectionKind[];
  sections?: SkillSections;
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
  includeSkillSections?: SkillSectionKind[];
  maxToolSchemas?: number;
  maxCapabilityTokens?: number;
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

export type IntentCategory =
  | "casual_conversation"
  | "knowledge_query"
  | "action_request"
  | "skill_assisted_task"
  | "memory_related"
  | "multi_intent_task";

export type TaskRoutingSource =
  "deterministic" | "llm_fallback" | "safe_fallback";

export type MemoryPolicyMode = "skip" | "minimal" | "full";

export interface TaskSubtask {
  id: string;
  order: number;
  intent: Exclude<IntentCategory, "multi_intent_task">;
  text: string;
  requiredSkillIds: string[];
  candidateToolIds: string[];
}

export interface TaskPlan {
  planId: string;
  primaryIntent: IntentCategory;
  subtasks: TaskSubtask[];
  confidence: number;
  routingSource: TaskRoutingSource;
  requiredSkillIds: string[];
  candidateToolIds: string[];
  memoryPolicy: MemoryPolicyMode;
  historyPolicy: {
    windowSize: number;
    allowCompressed: boolean;
  };
  executionPolicy: {
    allowTools: boolean;
    preserveConfirmationGate: boolean;
  };
  contextBudget: {
    includeDomainInstructions: boolean;
    includeToolTextSummary: boolean;
    maxSystemTokens?: number;
  };
  fallbackReason?: string;
}

export interface CapabilityLoadTelemetry {
  skillsAvailable: number;
  skillsSelected: number;
  skillsLoaded: number;
  toolsInCatalog: number;
  toolSchemasLoaded: number;
  skillTokenBreakdown: Array<{
    id: string;
    name: string;
    tokensEst: number;
    sections: SkillSectionKind[];
  }>;
  toolSchemaTokenBreakdown: Array<{
    name: string;
    tokensEst: number;
  }>;
  totalCapabilityTokensEst: number;
  duplicateLoadCount: number;
  failedLoadCount: number;
  supplementalLoadCount: number;
  missingCapabilities: string[];
}
