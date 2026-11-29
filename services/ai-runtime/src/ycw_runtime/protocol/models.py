from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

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
    "cancel_request",
    "error",
    "shutdown",
    "shutdown_ack",
]

ProviderId = Literal["gemini", "openai", "anthropic"]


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


class ToolSpec(StrictModel):
    id: str
    name: str
    description: str = ""
    category: str = "General"
    permissionLevel: Literal["read-only", "user-action", "system"] = "read-only"
    requiresConfirmation: bool = False
    parameters: dict[str, ToolParameterSchema] = Field(default_factory=dict)


class ChatRequestPayload(StrictModel):
    provider: ProviderId
    model: str
    apiKey: str = Field(min_length=1)
    baseUrl: str | None = None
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
    maxToolTurns: int = Field(default=4, ge=0, le=8)
    timeoutMs: int = Field(default=30000, ge=1000, le=300000)
    stream: bool = True
    confirmedToolCallIds: list[str] = Field(default_factory=list)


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


class CancelRequestPayload(StrictModel):
    targetRequestId: str
    reason: str = "USER_CANCELLED"


class HandshakePayload(StrictModel):
    clientName: str = "ycw-desktop"
    clientVersion: str = "0.1.0"
    maxConcurrentRequests: int = Field(default=16, ge=1, le=128)
