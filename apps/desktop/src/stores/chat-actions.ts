import type {
  AIProviderId,
  ChatAttachment,
  ChatMessage,
  CodeExecutionRequest,
  CodeExecutionResult,
  CodePreviewCreateResponse,
  CodePreviewLanguage,
  ConversationSummary,
  ToolConfirmationPending,
  ToolExecutionSummary,
} from "@vrm/platform-contracts";
import { getPlatformAPI } from "./platform.js";
import { deriveLocalTitle } from "./conversation-actions.js";
import type { StoreActionContext } from "./store-types.js";

function processSseEventBlock(
  block: string,
  onEvent: (event: string, data: any) => void,
): void {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return;
  try {
    onEvent(eventName, JSON.parse(dataLines.join("\n")));
  } catch {
    // Ignore malformed partial JSON frame
  }
}

async function applyToolStageReactions(
  executions?: ToolExecutionSummary[],
): Promise<void> {
  if (!executions || executions.length === 0) return;
  for (const ex of executions) {
    if (!ex.success) continue;
    const resObj = ex.result as Record<string, unknown> | undefined;
    if (
      (ex.toolName === "avatar_expression" ||
        ex.toolId === "tool_stage_expression" ||
        ex.toolName?.toLowerCase().includes("expression")) &&
      resObj &&
      typeof resObj.expression === "string"
    ) {
      const api = getPlatformAPI();
      if (api?.stage?.updateConfig) {
        await api.stage
          .updateConfig({ currentAnimation: resObj.expression })
          .catch(() => undefined);
      }
    }
  }
}

/** Creates streaming chat, cancellation, tool confirmation, and code sandbox actions. */
export function createChatActions(
  ctx: StoreActionContext,
  deps: {
    localConversationMessages: Map<string, ChatMessage[]>;
    createConversation: (options?: {
      title?: string;
      isPinned?: boolean;
    }) => Promise<ConversationSummary>;
    upsertConversationSummary: (conv: ConversationSummary) => void;
  },
) {
  const { state, apiRequest, resolveApiBaseUrl } = ctx;
  let activeChatAbortController: AbortController | null = null;

  function appendUserTurnMessage(
    currentConvId: string,
    rawText: string,
    content: string,
    attachments: ChatAttachment[],
  ) {
    state.chatInput = "";
    state.pendingAttachments = [];
    state.pendingToolConfirmations = [];
    state.messages.push({
      id: `msg_u_${Date.now()}`,
      conversationId: currentConvId,
      role: "user",
      content,
      attachments: attachments.length > 0 ? attachments : undefined,
      timestamp: new Date().toISOString(),
      status: "complete",
    });

    const activeConv = state.conversations.find((c) => c.id === currentConvId);
    if (activeConv) {
      if (
        !activeConv.titleCustomized &&
        (activeConv.title === "New Conversation" ||
          activeConv.title === "Default Conversation")
      ) {
        activeConv.title = deriveLocalTitle(rawText, attachments);
      }
      activeConv.messageCount = state.messages.length;
      activeConv.lastMessagePreview = content.slice(0, 90);
      activeConv.updatedAt = new Date().toISOString();
    }
    deps.localConversationMessages.set(currentConvId, [...state.messages]);
  }

  async function sendChatMessage(
    customContent?: string,
    confirmedToolCallIds?: string[],
  ) {
    const attachments =
      !confirmedToolCallIds || confirmedToolCallIds.length === 0
        ? [...state.pendingAttachments]
        : [];
    const rawText = (customContent ?? state.chatInput ?? "").trim();
    if ((!rawText && attachments.length === 0) || state.chatSending) return;

    const content =
      rawText ||
      `[Attached ${attachments.map((a) => `${a.kind}: ${a.name}`).join(", ")}]`;

    if (!state.activeConversationId) {
      await deps.createConversation({
        title: deriveLocalTitle(rawText, attachments),
      });
    }
    const currentConvId = state.activeConversationId!;

    if (!confirmedToolCallIds || confirmedToolCallIds.length === 0) {
      appendUserTurnMessage(currentConvId, rawText, content, attachments);
    }

    state.lastChatPrompt = content;
    state.chatSending = true;
    state.chatError = null;
    state.lastFallbackNotice = null;
    state.activeToolStatus = null;

    const requestId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    state.activeChatRequestId = requestId;
    activeChatAbortController = new AbortController();

    const assistantBubble: ChatMessage = {
      id: `msg_stream_${requestId}`,
      conversationId: currentConvId,
      role: "assistant",
      content: "",
      timestamp: new Date().toISOString(),
      status: "streaming",
    };

    try {
      const activeAgent =
        state.agents.find((a) => a.id === state.activeAgentId) ||
        state.agents[0];
      const baseUrl = await resolveApiBaseUrl();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (state.csrfToken) headers["X-CSRF-Token"] = state.csrfToken;
      if (state.sessionToken)
        headers["Authorization"] = `Bearer ${state.sessionToken}`;

      const payload = {
        requestId,
        conversationId: currentConvId,
        message: rawText || content,
        attachments: attachments.length > 0 ? attachments : undefined,
        agentId: state.activeAgentId,
        model: activeAgent?.preferredModel,
        provider: activeAgent?.preferredProvider,
        confirmedToolCallIds,
      };

      const res = await fetch(`${baseUrl}/api/v1/chat/stream`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(payload),
        signal: activeChatAbortController.signal,
      });

      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("text/event-stream") && res.body) {
        await consumeChatStream(res.body, assistantBubble);
      } else if (res.status === 404) {
        const jsonRes = await apiRequest("/api/v1/chat/completions", {
          method: "POST",
          body: JSON.stringify(payload),
          signal: activeChatAbortController.signal,
        });
        if (jsonRes?.conversation) {
          deps.upsertConversationSummary(jsonRes.conversation);
        }
        if (jsonRes?.message) {
          state.messages.push(jsonRes.message);
        }
        if (jsonRes?.pendingConfirmations) {
          state.pendingToolConfirmations = jsonRes.pendingConfirmations;
        }
        await applyToolStageReactions(jsonRes?.toolExecutions);
      } else {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `API Error (${res.status})`);
      }
    } catch (err: any) {
      const idx = state.messages.findIndex((m) => m.id === assistantBubble.id);
      const target = idx !== -1 ? state.messages[idx] : undefined;
      if (err?.name === "AbortError") {
        if (idx !== -1 && (!target || !target.content)) {
          state.messages.splice(idx, 1);
        } else if (target) {
          target.status = "complete";
        }
        return;
      }

      if (idx !== -1 && (!target || !target.content)) {
        state.messages.splice(idx, 1);
      }
      state.chatError = err.message || "Failed to generate response";
      state.messages.push({
        id: `msg_err_${Date.now()}`,
        conversationId: currentConvId,
        role: "assistant",
        content: `[Error: ${state.chatError}]`,
        timestamp: new Date().toISOString(),
        status: "error",
      });
    } finally {
      deps.localConversationMessages.set(currentConvId, [...state.messages]);
      activeChatAbortController = null;
      state.activeChatRequestId = null;
      state.activeToolStatus = null;
      state.chatSending = false;
    }
  }

  async function consumeChatStream(
    body: ReadableStream<Uint8Array>,
    assistantBubble: ChatMessage,
  ) {
    state.messages.push(assistantBubble);
    const liveBubble = state.messages[state.messages.length - 1]!;
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let completed = false;

    const handleSseFrame = (frame: string) => {
      processSseEventBlock(frame, (ev, data) => {
        if (ev === "meta") {
          if (data?.conversation) {
            deps.upsertConversationSummary(data.conversation);
            state.activeConversationId = data.conversation.id;
          }
          if (data?.fallbackInfo?.fallbackUsed) {
            const reasonLabel =
              data.fallbackInfo.reason === "rate_limit_exceeded"
                ? "quota limit reached"
                : "missing API key";
            state.lastFallbackNotice = `Auto-switched to offline model ${data.model} (${data.fallbackInfo.fromProvider} ${reasonLabel}).`;
          }
        } else if (ev === "delta" && data?.kind === "text_delta" && data.text) {
          state.activeToolStatus = null;
          liveBubble.content += String(data.text);
        } else if (ev === "delta" && data?.kind === "tool_status") {
          const toolName = String(data?.toolName || "");
          const isRecall =
            toolName === "memory_recall" || toolName === "tool_memory_recall";
          if (data?.toolStatus === "executing") {
            state.activeToolStatus = isRecall
              ? "Recalling from neural memory"
              : `Running ${toolName || "tool"}`;
          } else if (
            data?.toolStatus === "completed" ||
            data?.toolStatus === "failed"
          ) {
            state.activeToolStatus = null;
          }
        } else if (ev === "tool_confirmation_required") {
          state.pendingToolConfirmations = data?.pendingConfirmations || [];
        } else if (ev === "done" && data?.message) {
          completed = true;
          const incomingContent =
            typeof data.message.content === "string"
              ? data.message.content
              : "";
          liveBubble.id = data.message.id;
          if (incomingContent.length > 0 || !liveBubble.content) {
            liveBubble.content = incomingContent;
          }
          liveBubble.timestamp = data.message.timestamp;
          liveBubble.status = "complete";
          if (data.conversation) {
            deps.upsertConversationSummary(data.conversation);
          }
          if (data.pendingConfirmations) {
            state.pendingToolConfirmations = data.pendingConfirmations;
          }
          void applyToolStageReactions(data.toolExecutions);
        } else if (ev === "error") {
          throw new Error(data?.message || "Streaming generation failed");
        }
      });
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep = buffer.indexOf("\n\n");
      while (sep !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        handleSseFrame(frame);
        sep = buffer.indexOf("\n\n");
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      handleSseFrame(buffer);
    }
    if (!completed && liveBubble.status === "streaming") {
      liveBubble.status = "complete";
    }
  }

  async function cancelChatGeneration(): Promise<void> {
    const requestId = state.activeChatRequestId;
    activeChatAbortController?.abort();
    if (requestId) {
      await apiRequest("/api/v1/chat/cancel", {
        method: "POST",
        body: JSON.stringify({ requestId, reason: "USER_CANCELLED" }),
      }).catch(() => undefined);
    }
    state.chatSending = false;
    state.activeChatRequestId = null;
  }

  async function confirmToolExecution(
    pending: ToolConfirmationPending,
  ): Promise<void> {
    const prompt = state.lastChatPrompt || `Confirm ${pending.toolName}`;
    state.pendingToolConfirmations = state.pendingToolConfirmations.filter(
      (p) => p.callId !== pending.callId,
    );
    await sendChatMessage(prompt, [pending.callId]);
  }

  function dismissToolConfirmation(callId: string): void {
    state.pendingToolConfirmations = state.pendingToolConfirmations.filter(
      (p) => p.callId !== callId,
    );
  }

  async function setChatModel(model: string, provider?: AIProviderId) {
    const resolvedProvider: AIProviderId =
      provider ||
      (model.startsWith("qwen3") || model.startsWith("local:")
        ? "local"
        : model.startsWith("gemini")
          ? "gemini"
          : model.startsWith("gpt") ||
              model.startsWith("o1") ||
              model.startsWith("o3") ||
              model.startsWith("o4")
            ? "openai"
            : model.startsWith("claude")
              ? "anthropic"
              : "gemini");

    const targetAgent =
      state.agents.find((a) => a.id === state.activeAgentId) || state.agents[0];

    if (targetAgent) {
      targetAgent.preferredModel = model;
      targetAgent.preferredProvider = resolvedProvider;

      if (state.isAuthenticated && !state.isGuest) {
        await ctx
          .updateAgent(targetAgent.id, {
            preferredModel: model,
            preferredProvider: resolvedProvider,
          })
          .catch(() => undefined);
        await apiRequest("/api/v1/providers/settings", {
          method: "POST",
          body: JSON.stringify({
            provider: resolvedProvider,
            selectedModel: model,
          }),
        }).catch(() => undefined);
      }
    }

    const conn = state.modelConnections.find(
      (c) => c.provider === resolvedProvider,
    );
    if (conn) {
      conn.selectedModel = model;
    }
  }

  async function clearChatMessages() {
    const convId = state.activeConversationId;
    try {
      await apiRequest("/api/v1/chat/clear", {
        method: "POST",
        body: JSON.stringify(convId ? { conversationId: convId } : {}),
      });
    } catch {
      // Fallback to clearing local message state
    }
    state.messages = [
      {
        id: `msg_welcome_${Date.now()}`,
        conversationId: convId || undefined,
        role: "assistant",
        content:
          "Conversation history cleared. I'm ready for new instructions or questions!",
        timestamp: new Date().toISOString(),
        status: "complete",
      },
    ];
    if (convId) {
      deps.localConversationMessages.set(convId, [...state.messages]);
    }
  }

  async function createCodePreview(
    language: CodePreviewLanguage,
    code: string,
  ): Promise<{ previewId: string; previewUrl: string; expiresAt: string }> {
    const baseUrl = await resolveApiBaseUrl();
    const res = (await apiRequest("/api/v1/code/preview", {
      method: "POST",
      body: JSON.stringify({ language, code }),
    })) as CodePreviewCreateResponse;
    return {
      previewId: res.previewId,
      previewUrl: `${baseUrl}${res.previewPath}`,
      expiresAt: res.expiresAt,
    };
  }

  async function deleteCodePreview(previewId: string): Promise<void> {
    if (!previewId) return;
    await apiRequest(`/api/v1/code/preview/${encodeURIComponent(previewId)}`, {
      method: "DELETE",
    }).catch(() => undefined);
  }

  async function executeCodeSnippet(
    request: CodeExecutionRequest,
    signal?: AbortSignal,
  ): Promise<CodeExecutionResult> {
    const baseUrl = await resolveApiBaseUrl();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (state.csrfToken) headers["X-CSRF-Token"] = state.csrfToken;
    if (state.sessionToken)
      headers["Authorization"] = `Bearer ${state.sessionToken}`;

    const res = await fetch(`${baseUrl}/api/v1/code/execute`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(request),
      signal,
    });
    const csrfHeader = res.headers.get("x-csrf-token");
    if (csrfHeader) {
      state.csrfToken = csrfHeader;
    }

    const data = (await res.json().catch(() => null)) as any;
    if (data && typeof data.compileOk === "boolean") {
      return data as CodeExecutionResult;
    }
    if (!res.ok) {
      throw new Error(
        data?.message || `Code execution failed with status ${res.status}`,
      );
    }
    return data as CodeExecutionResult;
  }

  return {
    sendChatMessage,
    cancelChatGeneration,
    confirmToolExecution,
    dismissToolConfirmation,
    clearChatMessages,
    createCodePreview,
    deleteCodePreview,
    executeCodeSnippet,
    setChatModel,
  };
}
