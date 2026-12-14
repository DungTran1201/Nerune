import type {
  AgentProfile,
  AIProviderId,
  AIRuntimeHealthStatus,
  ChatAttachment,
  ChatFinishReason,
  ChatTurnDelta,
  ContextCostBreakdown,
  ContextPlan,
  TaskPlan,
  ExtractedMemoryCandidate,
  MemoryItem,
  MemoryIngestRequestPayload,
  MemoryIngestResultPayload,
  MemoryRouteRequestPayload,
  MemoryRouteResultPayload,
  RuleItem,
  SkillItem,
  StructuredToolCall,
  TokenUsage,
  ToolConfirmationPending,
  ToolDefinition,
  ToolExecutionResponse,
  ToolExecutionSummary,
  VisionExecutionProvider,
  VisionInferenceResult,
  VisionModelParameters,
  VisionRuntimeLoadResult,
  VisionRuntimeUnloadResult,
  VisionTaskType,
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
  topP?: number;
  topK?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  repeatPenalty?: number;
  contextLength?: number;
  maxLocalThreads?: number;
  localIdleUnloadSeconds?: number;
  modelPath?: string;
  maxToolTurns?: number;
  timeoutMs?: number;
  confirmedToolCallIds?: string[];
  contextPlan?: ContextPlan;
  costBreakdown?: ContextCostBreakdown;
  taskPlan?: TaskPlan;
  stablePromptPrefix?: string;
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

export interface MemoryExtractInput {
  text: string;
  conversationId?: string | null;
  messageId?: string | null;
  agentId?: string | null;
}

export interface MemoryExtractResult {
  candidates: ExtractedMemoryCandidate[];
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

  extractMemories?(
    input: MemoryExtractInput,
    signal?: AbortSignal,
  ): Promise<MemoryExtractResult>;

  routeMemoryTurn?(
    input: Omit<MemoryRouteRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
    signal?: AbortSignal,
  ): Promise<MemoryRouteResultPayload>;

  ingestMemoryAsset?(
    input: Omit<MemoryIngestRequestPayload, "type" | "requestId"> & {
      requestId?: string;
    },
    signal?: AbortSignal,
  ): Promise<MemoryIngestResultPayload>;

  visionLoadModel?(
    input: {
      requestId?: string;
      modelId: string;
      task: VisionTaskType;
      modelPath: string;
      executionProvider?: VisionExecutionProvider;
      intraOpThreads?: number;
    },
    signal?: AbortSignal,
  ): Promise<VisionRuntimeLoadResult>;

  visionUnloadModel?(
    input?: { requestId?: string; reason?: string },
    signal?: AbortSignal,
  ): Promise<VisionRuntimeUnloadResult>;

  visionInferFrame?(
    input: {
      requestId?: string;
      modelId: string;
      task: VisionTaskType;
      modelPath?: string;
      imageBase64: string;
      parameters: VisionModelParameters;
    },
    signal?: AbortSignal,
  ): Promise<VisionInferenceResult>;

  unloadLocalModels?(
    reason?: string,
    signal?: AbortSignal,
  ): Promise<{ unloadedCount: number; rssMb: number }>;

  dispose(): Promise<void>;
}
