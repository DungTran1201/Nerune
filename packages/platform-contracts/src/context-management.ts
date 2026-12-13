import type { AIProviderId } from "./index.js";

export type ContextCompressionStrategy = "raw" | "structured" | "adaptive";

export type ContextManagementScope = "global" | "model" | "conversation";

export interface ContextManagementConfig {
  enabled: boolean;
  conversationSteps: number;
  tokenBudget: number;
  compressionStrategy: ContextCompressionStrategy;
  incrementalCompression: boolean;
  preserveGoals: boolean;
  preserveDecisions: boolean;
  preserveConstraints: boolean;
  preserveFacts: boolean;
}

export type ContextManagementPartialConfig = Partial<ContextManagementConfig>;

export interface ContextManagementScopedRecord {
  id: string;
  userId: string;
  scope: ContextManagementScope;
  targetKey: string;
  config: ContextManagementPartialConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ResolvedContextManagementConfig {
  effective: ContextManagementConfig;
  /** Highest-precedence scope that contributed at least one override. */
  activeSource: ContextManagementScope;
  /** Which layers exist in storage for the requested target. */
  hasModelOverride: boolean;
  hasConversationOverride: boolean;
  modelTargetKey?: string;
  conversationId?: string;
}

export type ContextItemCategory = "goal" | "decision" | "constraint" | "fact";

export interface ContextSnapshotItem {
  category: ContextItemCategory;
  text: string;
  sourceMessageIds: string[];
  importance: number;
  updatedAt: string;
}

export interface StructuredContextPayload {
  goals: ContextSnapshotItem[];
  decisions: ContextSnapshotItem[];
  constraints: ContextSnapshotItem[];
  facts: ContextSnapshotItem[];
  summary: string;
}

export interface ContextSnapshotRecord {
  id: string;
  userId: string;
  conversationId: string;
  version: number;
  strategy: ContextCompressionStrategy;
  configHash: string;
  lastMessageId: string | null;
  lastMessageCreatedAt: string | null;
  messageCount: number;
  sourceMessageIds: string[];
  structuredContext: StructuredContextPayload;
  compressedText: string;
  tokenCount: number;
  isStale: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContextTokenBreakdown {
  systemPromptTokens: number;
  toolsTokens: number;
  graphMemoryTokens: number;
  contextTokens: number;
  totalInputTokens: number;
  modelContextLimit: number;
  budgetAllocated: number;
  budgetUsed: number;
  truncated: boolean;
}

export interface ContextTurnMetadata {
  enabled: boolean;
  strategy: ContextCompressionStrategy;
  source: ContextManagementScope;
  snapshotId: string | null;
  snapshotVersion: number | null;
  incrementalUsed: boolean;
  sourceMessageCount: number;
  tokenBreakdown: ContextTokenBreakdown;
}

export interface ContextManagementSnapshotResponse {
  global: ContextManagementConfig;
  modelOverride: ContextManagementPartialConfig | null;
  conversationOverride: ContextManagementPartialConfig | null;
  resolved: ResolvedContextManagementConfig;
  modelOverrides: ContextManagementScopedRecord[];
  conversationOverrides: ContextManagementScopedRecord[];
}

export interface UpsertContextManagementConfigRequest {
  scope: ContextManagementScope;
  provider?: AIProviderId;
  modelId?: string;
  conversationId?: string;
  targetKey?: string;
  config: ContextManagementPartialConfig;
}
