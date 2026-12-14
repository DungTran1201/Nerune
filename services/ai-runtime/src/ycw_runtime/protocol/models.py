from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

PROTOCOL_VERSION = "1.0"

MessageType = Literal[
    "handshake",
    "handshake_ack",
    "health_check",
    "health_status",
    "provider_test_request",
    "provider_test_result",
    "chat_request",
    "chat_delta",
    "chat_complete",
    "tool_call_request",
    "tool_call_result",
    "memory_rank_request",
    "memory_rank_result",
    "memory_extract_request",
    "memory_extract_result",
    "memory_route_request",
    "memory_route_result",
    "memory_ingest_request",
    "memory_ingest_result",
    "vision_load_model",
    "vision_load_result",
    "vision_unload_model",
    "vision_unload_result",
    "vision_infer_frame",
    "vision_infer_result",
    "local_unload_model",
    "local_unload_result",
    "cancel_request",
    "error",
    "shutdown",
    "shutdown_ack",
]

ProviderId = Literal["gemini", "openai", "anthropic", "local"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class ProtocolEnvelope(StrictModel):
    protocolVersion: Literal["1.0"] = PROTOCOL_VERSION
    type: MessageType
    requestId: str = Field(min_length=1, max_length=128)
    correlationId: str = Field(min_length=1, max_length=128)
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    payload: dict[str, Any] = Field(default_factory=dict)


class TokenUsage(StrictModel):
    promptTokens: int | None = None
    completionTokens: int | None = None
    totalTokens: int | None = None
    cachedPromptTokens: int | None = None
    cacheReadInputTokens: int | None = None
    cacheCreationInputTokens: int | None = None


class StructuredToolCall(StrictModel):
    callId: str
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    thoughtSignature: str | None = None


class ChatAttachmentItem(StrictModel):
    id: str
    kind: Literal["text", "image", "audio", "url"]
    name: str
    mimeType: str | None = None
    sizeBytes: int | None = None
    textContent: str | None = None
    dataBase64: str | None = None
    url: str | None = None
    excerpt: str | None = None


class ChatMessageItem(StrictModel):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = ""
    attachments: list[ChatAttachmentItem] = Field(default_factory=list)
    toolCallId: str | None = None
    toolName: str | None = None
    toolCalls: list[StructuredToolCall] | None = None

    @field_validator("attachments", mode="before")
    @classmethod
    def _coerce_none_attachments(cls, v: Any) -> Any:
        return [] if v is None else v


class AgentSpec(StrictModel):
    id: str
    name: str
    personality: str = ""
    conversationalStyle: str = ""
    systemInstructions: str = ""
    memoryRetention: bool = True


class RuleSpec(StrictModel):
    id: str
    name: str
    content: str
    scope: Literal["global", "agent"] = "global"
    priority: int = 1


class SkillSpec(StrictModel):
    id: str
    name: str
    category: str = "General"
    content: str


class CandidateMemory(StrictModel):
    id: str
    category: Literal["preference", "fact", "habit", "interaction"] = "fact"
    content: str
    confidence: float = 1.0
    lastRecalledAt: str | None = None
    createdAt: str | None = None


class ToolParameterSchema(StrictModel):
    type: Literal["string", "number", "boolean", "object", "array"]
    description: str = ""
    required: bool = False
    enum: list[str | int | float] | None = None
    default: Any = None
    items: ToolParameterSchema | None = None


ToolParameterSchema.model_rebuild()


class ToolSpec(StrictModel):
    id: str
    name: str
    description: str = ""
    category: str = "General"
    permissionLevel: Literal["read-only", "user-action", "system"] = "read-only"
    requiresConfirmation: bool = False
    parameters: dict[str, ToolParameterSchema] = Field(default_factory=dict)


class ContextPlanSpec(StrictModel):
    planId: str = ""
    includeCorePrompt: bool = True
    includeSafetyRules: bool = True
    includeAgentInstructions: bool = True
    includeDomainInstructions: bool = True
    includeMemoryCapsule: bool = True
    includeToolTextSummary: bool = True
    skillIds: list[str] | None = None
    toolNames: list[str] | None = None
    historyLimit: int | None = None


class ContextCostBreakdownSpec(StrictModel):
    corePromptTokens: int = 0
    safetyRulesTokens: int = 0
    agentInstructionsTokens: int = 0
    domainInstructionsTokens: int = 0
    skillsTokens: int = 0
    memoryTokens: int = 0
    toolsTextTokens: int = 0
    toolsSchemaTokens: int = 0
    historyTokens: int = 0
    attachmentsTokens: int = 0
    totalEstimatedTokens: int = 0


class TaskSubtaskSpec(StrictModel):
    id: str
    order: int
    intent: Literal[
        "casual_conversation",
        "knowledge_query",
        "action_request",
        "skill_assisted_task",
        "memory_related",
    ]
    text: str
    requiredSkillIds: list[str] = Field(default_factory=list)
    candidateToolIds: list[str] = Field(default_factory=list)


class TaskPlanSpec(StrictModel):
    planId: str = ""
    primaryIntent: Literal[
        "casual_conversation",
        "knowledge_query",
        "action_request",
        "skill_assisted_task",
        "memory_related",
        "multi_intent_task",
    ]
    subtasks: list[TaskSubtaskSpec] = Field(default_factory=list)
    confidence: float = 1.0
    routingSource: Literal["deterministic", "llm_fallback", "safe_fallback"] = "deterministic"
    requiredSkillIds: list[str] = Field(default_factory=list)
    candidateToolIds: list[str] = Field(default_factory=list)
    memoryPolicy: Literal["skip", "minimal", "full"] = "full"
    fallbackReason: str | None = None


class ChatRequestPayload(StrictModel):
    provider: ProviderId
    model: str
    apiKey: str = ""
    baseUrl: str | None = None
    modelPath: str | None = None
    userMessage: str = ""
    systemPrompt: str | None = None
    history: list[ChatMessageItem] = Field(default_factory=list)
    attachments: list[ChatAttachmentItem] = Field(default_factory=list)
    agent: AgentSpec
    rules: list[RuleSpec] = Field(default_factory=list)
    skills: list[SkillSpec] = Field(default_factory=list)
    memories: list[CandidateMemory] = Field(default_factory=list)
    candidateMemories: list[CandidateMemory] = Field(default_factory=list)
    tools: list[ToolSpec] = Field(default_factory=list)
    temperature: float | None = None
    maxTokens: int | None = None
    topP: float | None = None
    topK: int | None = None
    presencePenalty: float | None = None
    frequencyPenalty: float | None = None
    repeatPenalty: float | None = None
    contextLength: int | None = None
    maxLocalThreads: int | None = Field(default=None, ge=1, le=16)
    localIdleUnloadSeconds: int | None = Field(default=None, ge=0, le=3600)
    maxToolTurns: int = Field(default=4, ge=0, le=8)
    timeoutMs: int = Field(default=180000, ge=1000, le=600000)
    stream: bool = True
    confirmedToolCallIds: list[str] = Field(default_factory=list)
    contextPlan: ContextPlanSpec | None = None
    costBreakdown: ContextCostBreakdownSpec | None = None
    taskPlan: TaskPlanSpec | None = None
    stablePromptPrefix: str | None = None

    @model_validator(mode="after")
    def _validate_api_key_for_cloud(self) -> "ChatRequestPayload":
        if self.provider != "local" and not (self.apiKey or "").strip():
            raise ValueError(f"apiKey is required for cloud provider '{self.provider}'")
        return self


class ToolCallRequestPayload(StrictModel):
    callId: str
    toolNameOrId: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    confirmed: bool = False


class ToolError(StrictModel):
    code: str
    message: str


class ToolCallResultPayload(StrictModel):
    callId: str
    toolId: str
    success: bool
    result: Any = None
    error: ToolError | None = None
    executionTimeMs: float = 0.0


class ProviderTestRequestPayload(StrictModel):
    provider: ProviderId
    apiKey: str
    baseUrl: str | None = None
    timeoutMs: int = 15000


class MemoryRankRequestPayload(StrictModel):
    query: str
    candidates: list[CandidateMemory] = Field(default_factory=list)
    topK: int = Field(default=4, ge=1, le=20)
    maxChars: int = Field(default=2000, ge=100, le=16000)


class MemoryExtractRequestPayload(StrictModel):
    text: str = Field(default="", max_length=16000)
    conversationId: str | None = None
    messageId: str | None = None
    agentId: str | None = None


ProvenanceSource = Literal[
    "user_direct",
    "tool_or_document",
    "model_generated",
    "inferred_unverified",
]
VisibilityScope = Literal["user_global", "agent_scoped", "user_private"]
PrivacyClassification = Literal[
    "public_profile", "standard", "sensitive", "restricted"
]
SensitiveMemoryPolicy = Literal["block", "redact", "allow_with_consent"]
TopicDomainKind = Literal[
    "identity",
    "preference",
    "fact",
    "habit",
    "goal",
    "constraint",
    "relationship",
    "skill_context",
    "episode",
]
SynapseRelType = Literal[
    "supports",
    "contradicts",
    "refines",
    "temporal_next",
    "co_occurs",
    "depends_on",
]


class TopicHint(StrictModel):
    canonicalKey: str
    label: str


class MemoryRouteLlmConfig(StrictModel):
    provider: ProviderId
    model: str = Field(min_length=1)
    apiKey: str = Field(min_length=1)
    baseUrl: str | None = None


class MemoryRouteRequestPayload(StrictModel):
    type: Literal["memory_route_request"] = "memory_route_request"
    requestId: str = Field(min_length=1)
    userId: str = Field(min_length=1)
    agentId: str | None = None
    conversationId: str = Field(min_length=1)
    messageId: str = Field(min_length=1)
    provenanceSource: ProvenanceSource
    sensitiveMemoryPolicy: SensitiveMemoryPolicy = "redact"
    userUtterance: str = Field(default="", max_length=16000)
    assistantReply: str | None = Field(default=None, max_length=16000)
    activeTopicsSummary: list[TopicHint] = Field(default_factory=list)
    llmConfig: MemoryRouteLlmConfig | None = None


class WorkingMemoryProposal(StrictModel):
    scopeKind: Literal["session", "task_24h"]
    content: str = Field(min_length=2, max_length=600)
    salienceScore: float = Field(ge=0.0, le=1.0)
    ttlSeconds: int = Field(ge=60, le=86400)


class ClaimChangeOp(StrictModel):
    operation: Literal["create", "reinforce", "supersede", "contest", "retract"]
    targetClaimId: str | None = None
    topicCanonicalKey: str = Field(min_length=2)
    topicLabel: str | None = None
    domainKind: TopicDomainKind = "fact"
    subjectSlot: str | None = None
    statement: str = Field(min_length=3, max_length=800)
    provenanceSource: ProvenanceSource
    proposedVisibilityScope: VisibilityScope = "user_global"
    privacyClassification: PrivacyClassification = "standard"
    confidence: float = Field(ge=0.0, le=1.0)
    importance: float = Field(ge=0.0, le=1.0)
    salienceScore: float = Field(ge=0.0, le=1.0)
    evidenceExcerpt: str = Field(max_length=500)
    validUntil: str | None = None


class SynapseProposal(StrictModel):
    sourceStatementHash: str
    targetStatementHash: str
    relType: SynapseRelType
    weight: float = Field(ge=0.0, le=1.0)


class MemoryChangeSet(StrictModel):
    changesetId: str = Field(min_length=1)
    userId: str = Field(min_length=1)
    idempotencyKey: str = Field(min_length=1)
    claimOps: list[ClaimChangeOp] = Field(default_factory=list)
    synapseOps: list[SynapseProposal] = Field(default_factory=list)


class ForgetHint(StrictModel):
    targetQuery: str
    requestedMode: Literal["soft", "hard"] = "soft"


class MemoryRouteResultPayload(StrictModel):
    type: Literal["memory_route_result"] = "memory_route_result"
    requestId: str = Field(min_length=1)
    decision: Literal[
        "discard",
        "working_memory",
        "changeset",
        "conversational_forget",
    ]
    discardReason: str | None = None
    workingMemoryProposals: list[WorkingMemoryProposal] = Field(
        default_factory=list
    )
    changeSet: MemoryChangeSet | None = None
    forgetHint: ForgetHint | None = None


IngestSourceKind = Literal["markdown", "text", "code_py", "image", "audio"]


class IngestMetadata(StrictModel):
    displayName: str = Field(min_length=1)
    relativePath: str = Field(min_length=1)
    locator: str = Field(min_length=1)
    headingPath: str | None = None
    totalChunks: int | None = Field(default=None, ge=1)
    chunkIndex: int | None = Field(default=None, ge=0)


class IngestCapabilities(StrictModel):
    allowExternalProvider: bool = True
    sensitiveMemoryPolicy: SensitiveMemoryPolicy = "redact"


class MemoryIngestRequestPayload(StrictModel):
    type: Literal["memory_ingest_request"] = "memory_ingest_request"
    requestId: str = Field(min_length=1)
    userId: str = Field(min_length=1)
    agentId: str | None = None
    batchId: str = Field(min_length=1)
    documentId: str = Field(min_length=1)
    chunkId: str | None = None
    provenanceSource: Literal["tool_or_document"] = "tool_or_document"
    sourceKind: IngestSourceKind
    content: str | None = Field(default=None, max_length=32000)
    mediaBase64: str | None = None
    mimeType: str | None = None
    metadata: IngestMetadata
    capabilities: IngestCapabilities = Field(default_factory=IngestCapabilities)
    activeTopicsSummary: list[TopicHint] = Field(default_factory=list)
    llmConfig: MemoryRouteLlmConfig | None = None


class MemoryIngestResultPayload(StrictModel):
    type: Literal["memory_ingest_result"] = "memory_ingest_result"
    requestId: str = Field(min_length=1)
    status: Literal["extracted", "discarded", "unsupported_capability", "failed"]
    discardReason: str | None = None
    extractedSummary: str | None = Field(default=None, max_length=2000)
    changeSet: MemoryChangeSet | None = None
    blockedUntrustedForget: bool = False
    fallbackUsed: bool = False
    rateLimitedRetryAfterSec: int | None = None
    errorCode: str | None = None
    errorMessage: str | None = None


class CancelRequestPayload(StrictModel):
    targetRequestId: str
    reason: str = "USER_CANCELLED"


class LocalUnloadModelPayload(StrictModel):
    reason: str = "manual_resource_saver"


class HandshakePayload(StrictModel):
    clientName: str = "ycw-desktop"
    clientVersion: str = "0.1.0"
    maxConcurrentRequests: int = Field(default=16, ge=1, le=128)


VisionTaskType = Literal["detection", "segmentation", "pose"]
VisionExecutionProvider = Literal["auto", "cpu", "dml", "cuda"]


class VisionLoadModelPayload(StrictModel):
    modelId: str = Field(min_length=1, max_length=128)
    task: VisionTaskType
    modelPath: str = Field(min_length=1, max_length=1024)
    executionProvider: VisionExecutionProvider = "auto"
    intraOpThreads: int | None = Field(default=None, ge=1, le=16)


class VisionUnloadModelPayload(StrictModel):
    reason: str = "USER_UNLOAD"


class VisionInferFramePayload(StrictModel):
    modelId: str = Field(min_length=1, max_length=128)
    task: VisionTaskType
    imageBase64: str = Field(min_length=1, max_length=12_000_000)
    modelPath: str | None = Field(default=None, max_length=1024)
    inputSize: Literal[320, 416, 640] = 640
    confidenceThreshold: float = Field(default=0.35, ge=0.05, le=0.95)
    iouThreshold: float = Field(default=0.45, ge=0.1, le=0.95)
    maxDetections: int = Field(default=50, ge=1, le=300)
    keypointThreshold: float = Field(default=0.3, ge=0.05, le=0.95)
    classFilter: list[str] = Field(default_factory=list)
    executionProvider: VisionExecutionProvider = "auto"
