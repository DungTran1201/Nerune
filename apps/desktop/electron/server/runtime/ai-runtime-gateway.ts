import type {
  AgentProfile,
  AIProviderId,
  AIRuntimeHealthStatus,
  ChatAttachment,
  ChatFinishReason,
  ChatTurnDelta,
  MemoryItem,
  RuleItem,
  SkillItem,
  StructuredToolCall,
  TokenUsage,
  ToolConfirmationPending,
  ToolDefinition,
  ToolExecutionResponse,
  ToolExecutionSummary,
} from "@vrm/platform-contracts";
import type {
  ChatCompletionMessage,
  ProviderTestResult,
} from "../provider-adapters.js";

export interface ChatGatewayInput {
  requestId: string;
  correlationId: string;
  userId: string;
  provider: AIProviderId;
  model: string;
  apiKey: string;
  userMessage: string;
  systemPrompt: string;
  history: ChatCompletionMessage[];
  attachments?: ChatAttachment[];
  agent: AgentProfile;
  rules: RuleItem[];
  skills: SkillItem[];
  memories: MemoryItem[];
  candidateMemories?: MemoryItem[];
  tools: ToolDefinition[];
  stream: boolean;
  temperature?: number;
  maxTokens?: number;
  maxToolTurns?: number;
  timeoutMs?: number;
  confirmedToolCallIds?: string[];
}

export interface ChatGatewayCallbacks {
  onDelta?: (delta: ChatTurnDelta) => void;
  onToolCall: (
    call: StructuredToolCall,
    confirmed: boolean,
  ) => Promise<ToolExecutionResponse>;
}

export interface ChatGatewayResult {
  content: string;
  model: string;
  finishReason: ChatFinishReason;
  usage?: TokenUsage;
  toolExecutions: ToolExecutionSummary[];
  pendingConfirmations: ToolConfirmationPending[];
  latencyMs: number;
}

export interface MemoryRankInput {
  query: string;
  candidates: MemoryItem[];
  topK?: number;
  maxChars?: number;
}

export interface MemoryRankResult {
  items: Array<{
    id: string;
    category: string;
    content: string;
    score: number;
    strategy: "lexical" | "semantic" | "hybrid";
  }>;
  compressedSummary: string;
  strategy: "lexical" | "semantic" | "hybrid";
}

/**
 * Abstraction decouples the TypeScript Control Plane from whether AI execution runs
 * in-process (Phase 01 LocalTSRuntimeGateway) or via the Python sidecar (Phase 02).
 */
export interface AIRuntimeGateway {
  readonly name: string;

  getHealth(): Promise<AIRuntimeHealthStatus>;

  testProviderConnection(params: {
    requestId: string;
    correlationId: string;
    provider: AIProviderId;
    apiKey: string;
    signal?: AbortSignal;
  }): Promise<ProviderTestResult & { latencyMs?: number }>;

  executeChatTurn(
    input: ChatGatewayInput,
    callbacks: ChatGatewayCallbacks,
    signal?: AbortSignal,
  ): Promise<ChatGatewayResult>;

  rankMemories?(
    input: MemoryRankInput,
    signal?: AbortSignal,
  ): Promise<MemoryRankResult>;

  dispose(): Promise<void>;
}
