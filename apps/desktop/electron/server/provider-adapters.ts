import type {
  AIProviderId,
  ChatAttachment,
  StructuredToolCall,
  TokenUsage,
  ToolDefinition,
} from "@vrm/platform-contracts";
import { LOCAL_QWEN3_MODELS } from "@vrm/shared";
import { sanitizeToolFunctionName, toToolJsonSchema } from "./tool-executor.js";

export interface ProviderTestResult {
  success: boolean;
  availableModels?: string[];
  errorMessage?: string;
}

export interface ChatCompletionMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  attachments?: ChatAttachment[];
  toolCallId?: string;
  toolName?: string;
  toolCalls?: StructuredToolCall[];
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatCompletionMessage[];
  systemPrompt?: string;
  tools?: ToolDefinition[];
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  topK?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  repeatPenalty?: number;
  contextLength?: number;
  modelPath?: string;
  signal?: AbortSignal;
}

export interface ChatCompletionResponse {
  content: string;
  model: string;
  finishReason?: string;
  toolCalls?: StructuredToolCall[];
  usage?: TokenUsage;
}

export type StreamDeltaCallback = (chunk: {
  text?: string;
  usage?: TokenUsage;
}) => void;

export interface ModelProviderAdapter {
  readonly provider: AIProviderId;
  testConnection(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult>;
  generateChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse>;
  streamChatResponse?(
    apiKey: string,
    req: ChatCompletionRequest,
    onDelta: StreamDeltaCallback,
  ): Promise<ChatCompletionResponse>;
}

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed JSON tool arguments
    }
  }
  return {};
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (eventName: string | null, dataRaw: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const abortListener = () => {
    reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", abortListener, { once: true });

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIndex = buffer.indexOf("\n\n");
      while (sepIndex !== -1) {
        const frame = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        processSseFrame(frame, onEvent);
        sepIndex = buffer.indexOf("\n\n");
      }

      // Also tolerate \r\n\r\n framing
      let crlfIndex = buffer.indexOf("\r\n\r\n");
      while (crlfIndex !== -1) {
        const frame = buffer.slice(0, crlfIndex);
        buffer = buffer.slice(crlfIndex + 4);
        processSseFrame(frame, onEvent);
        crlfIndex = buffer.indexOf("\r\n\r\n");
      }
    }
    if (buffer.trim()) {
      processSseFrame(buffer, onEvent);
    }
  } finally {
    signal?.removeEventListener("abort", abortListener);
    reader.releaseLock();
  }
}

function processSseFrame(
  frame: string,
  onEvent: (eventName: string | null, dataRaw: string) => void,
): void {
  let eventName: string | null = null;
  const dataLines: string[] = [];

  for (const rawLine of frame.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice(6).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).trimStart());
    }
  }

  if (dataLines.length > 0) {
    onEvent(eventName, dataLines.join("\n"));
  }
}

function formatAttachmentTextContext(
  attachments: ChatAttachment[] | undefined,
  includeBinaryNotes: boolean,
): string {
  if (!attachments || attachments.length === 0) return "";
  const sections: string[] = [];
  for (const att of attachments) {
    if (att.kind === "text" && att.textContent) {
      sections.push(`[Attached Text File: ${att.name}]\n${att.textContent}`);
    } else if (att.kind === "url" && att.url) {
      const snippet = att.excerpt ? `\n${att.excerpt}` : "";
      sections.push(`[Referenced Website: ${att.name} (${att.url})]${snippet}`);
    } else if (includeBinaryNotes && att.kind === "audio") {
      sections.push(
        `[Attached Audio File: ${att.name}${att.mimeType ? ` (${att.mimeType})` : ""}${typeof att.sizeBytes === "number" ? `, ${Math.round(att.sizeBytes / 1024)} KB` : ""}]`,
      );
    } else if (
      !att.dataBase64 &&
      (att.kind === "image" || att.kind === "audio")
    ) {
      sections.push(`[Attached ${att.kind}: ${att.name}]`);
    }
  }
  return sections.join("\n\n");
}

function buildGeminiContents(messages: ChatCompletionMessage[]): any[] {
  const contents: any[] = [];
  for (const msg of messages) {
    if (msg.role === "system") continue;
    if (msg.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: sanitizeToolFunctionName(msg.toolName || "tool_action"),
              response: safeParseJsonObject(msg.content),
            },
          },
        ],
      });
      continue;
    }

    const parts: any[] = [];
    const attText = formatAttachmentTextContext(msg.attachments, false);
    const combinedText = [msg.content, attText].filter(Boolean).join("\n\n");
    if (combinedText) {
      parts.push({ text: combinedText });
    }
    if (msg.attachments) {
      for (const att of msg.attachments) {
        if (
          (att.kind === "image" || att.kind === "audio") &&
          att.dataBase64 &&
          att.mimeType
        ) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        }
      }
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      for (const tc of msg.toolCalls) {
        parts.push({
          functionCall: {
            name: sanitizeToolFunctionName(tc.name),
            args: tc.arguments,
          },
          ...(tc.thoughtSignature
            ? { thoughtSignature: tc.thoughtSignature }
            : {}),
        });
      }
    }
    contents.push({
      role: msg.role === "assistant" ? "model" : "user",
      parts: parts.length > 0 ? parts : [{ text: "" }],
    });
  }
  return contents;
}

function buildGeminiPayload(req: ChatCompletionRequest): any {
  const payload: any = {
    contents: buildGeminiContents(req.messages),
  };
  if (req.systemPrompt) {
    payload.systemInstruction = {
      parts: [{ text: req.systemPrompt }],
    };
  }
  if (req.tools && req.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: sanitizeToolFunctionName(t.name),
          description: t.description,
          // Google Gemini v1beta Schema rejects JSON Schema "default" property
          parameters: toToolJsonSchema(t.parameters, { includeDefault: false }),
        })),
      },
    ];
  }
  const genConfig: Record<string, unknown> = {};
  if (typeof req.temperature === "number") {
    genConfig.temperature = req.temperature;
  }
  if (typeof req.maxTokens === "number") {
    genConfig.maxOutputTokens = req.maxTokens;
  }
  if (typeof req.topP === "number") {
    genConfig.topP = req.topP;
  }
  if (typeof req.topK === "number") {
    genConfig.topK = req.topK;
  }
  if (Object.keys(genConfig).length > 0) {
    payload.generationConfig = genConfig;
  }
  return payload;
}

function buildOpenAiMessages(req: ChatCompletionRequest): any[] {
  const messages: any[] = [];
  if (req.systemPrompt) {
    messages.push({ role: "system", content: req.systemPrompt });
  }
  for (const msg of req.messages) {
    if (msg.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: msg.toolCallId || "call_unknown",
        content: msg.content,
      });
    } else if (
      msg.role === "assistant" &&
      msg.toolCalls &&
      msg.toolCalls.length > 0
    ) {
      messages.push({
        role: "assistant",
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.callId,
          type: "function",
          function: {
            name: sanitizeToolFunctionName(tc.name),
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      });
    } else {
      const attText = formatAttachmentTextContext(msg.attachments, true);
      const combinedText = [msg.content, attText].filter(Boolean).join("\n\n");
      const mediaBlocks = (msg.attachments || [])
        .filter((a) => a.kind === "image" && a.dataBase64 && a.mimeType)
        .map((a) => ({
          type: "image_url",
          image_url: { url: `data:${a.mimeType};base64,${a.dataBase64}` },
        }));

      if (mediaBlocks.length > 0) {
        messages.push({
          role: msg.role,
          content: [
            ...(combinedText ? [{ type: "text", text: combinedText }] : []),
            ...mediaBlocks,
          ],
        });
      } else {
        messages.push({ role: msg.role, content: combinedText });
      }
    }
  }
  return messages;
}

function buildAnthropicMessages(messages: ChatCompletionMessage[]): any[] {
  const out: any[] = [];
  for (const msg of messages) {
    if (msg.role === "system") continue;
    if (msg.role === "tool") {
      out.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: msg.toolCallId || "call_unknown",
            content: msg.content,
          },
        ],
      });
    } else if (
      msg.role === "assistant" &&
      msg.toolCalls &&
      msg.toolCalls.length > 0
    ) {
      const blocks: any[] = [];
      if (msg.content) {
        blocks.push({ type: "text", text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        blocks.push({
          type: "tool_use",
          id: tc.callId,
          name: sanitizeToolFunctionName(tc.name),
          input: tc.arguments,
        });
      }
      out.push({ role: "assistant", content: blocks });
    } else {
      const attText = formatAttachmentTextContext(msg.attachments, true);
      const combinedText = [msg.content, attText].filter(Boolean).join("\n\n");
      const mediaBlocks = (msg.attachments || [])
        .filter((a) => a.kind === "image" && a.dataBase64 && a.mimeType)
        .map((a) => ({
          type: "image",
          source: {
            type: "base64",
            media_type: a.mimeType,
            data: a.dataBase64,
          },
        }));

      if (mediaBlocks.length > 0) {
        out.push({
          role: msg.role,
          content: [
            ...(combinedText ? [{ type: "text", text: combinedText }] : []),
            ...mediaBlocks,
          ],
        });
      } else {
        out.push({ role: msg.role, content: combinedText });
      }
    }
  }
  return out;
}

// ==========================================
// GOOGLE GEMINI ADAPTER
// ==========================================
function requireGeminiModelName(model: string): string {
  const clean = (model || "").trim().replace(/^models\//, "");
  if (!clean) {
    const err: any = new Error("Gemini model name is required");
    err.code = "invalid_request";
    err.httpStatus = 400;
    throw err;
  }
  return clean;
}

export class GeminiAdapter implements ModelProviderAdapter {
  public readonly provider = "gemini" as const;
  private readonly baseUrl: string;

  constructor(baseUrl = "https://generativelanguage.googleapis.com") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  public async testConnection(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult> {
    if (!apiKey || apiKey.trim().length < 8) {
      return {
        success: false,
        errorMessage: "API key is missing or too short",
      };
    }

    try {
      const url = `${this.baseUrl}/v1beta/models`;
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey.trim(),
        },
        signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const msg =
          errJson?.error?.message || `HTTP ${res.status} ${res.statusText}`;
        if (res.status === 400 || res.status === 403) {
          return {
            success: false,
            errorMessage: `Invalid Gemini API Key: ${msg}`,
          };
        }
        if (res.status === 429) {
          return {
            success: false,
            errorMessage: `Gemini quota exceeded: ${msg}`,
          };
        }
        return {
          success: false,
          errorMessage: `Gemini verification failed: ${msg}`,
        };
      }

      const data = await res.json().catch(() => ({}));
      const modelsList = Array.isArray(data?.models)
        ? data.models
            .map((m: any) => m.name?.replace(/^models\//, ""))
            .filter((name: string) => name && name.includes("gemini"))
        : [];

      return {
        success: true,
        availableModels: modelsList,
      };
    } catch (err: any) {
      return {
        success: false,
        errorMessage:
          err.name === "AbortError"
            ? "Verification timed out"
            : `Network error: ${err.message}`,
      };
    }
  }

  public async generateChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    const cleanModel = requireGeminiModelName(req.model);
    const url = `${this.baseUrl}/v1beta/models/${cleanModel}:generateContent`;
    const payload = buildGeminiPayload(req);

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("Gemini", res, [400, 403]);
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];
    const parts: any[] = Array.isArray(candidate?.content?.parts)
      ? candidate.content.parts
      : [];
    const textParts: string[] = [];
    const toolCalls: StructuredToolCall[] = [];

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (typeof part?.text === "string" && !part?.thought) {
        textParts.push(part.text);
      }
      if (part?.functionCall?.name) {
        const sig = part.thoughtSignature || part.thought_signature;
        toolCalls.push({
          callId: `gemini_call_${i}_${Date.now()}`,
          name: String(part.functionCall.name),
          arguments: safeParseJsonObject(part.functionCall.args),
          ...(typeof sig === "string" && sig ? { thoughtSignature: sig } : {}),
        });
      }
    }

    const text = textParts.join("");
    if (!text && toolCalls.length === 0 && candidate?.finishReason) {
      throw new Error(
        `Gemini generation stopped early: ${candidate.finishReason}`,
      );
    }

    return {
      content:
        text ||
        (toolCalls.length > 0
          ? ""
          : "I didn't receive a textual response from Gemini."),
      model: cleanModel,
      finishReason: candidate?.finishReason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        promptTokens: data?.usageMetadata?.promptTokenCount,
        completionTokens: data?.usageMetadata?.candidatesTokenCount,
        totalTokens: data?.usageMetadata?.totalTokenCount,
      },
    };
  }

  public async streamChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
    onDelta: StreamDeltaCallback,
  ): Promise<ChatCompletionResponse> {
    const cleanModel = requireGeminiModelName(req.model);
    const url = `${this.baseUrl}/v1beta/models/${cleanModel}:streamGenerateContent?alt=sse`;
    const payload = buildGeminiPayload(req);

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("Gemini", res, [400, 403]);
    }
    if (!res.body) {
      return this.generateChatResponse(apiKey, req);
    }

    let content = "";
    let usage: TokenUsage | undefined;
    let finishReason: string | undefined;
    const toolCalls: StructuredToolCall[] = [];

    await consumeSseStream(
      res.body,
      (_evt, dataRaw) => {
        if (dataRaw === "[DONE]") return;
        let data: any;
        try {
          data = JSON.parse(dataRaw);
        } catch {
          return;
        }
        const candidate = data?.candidates?.[0];
        if (candidate?.finishReason) {
          finishReason = candidate.finishReason;
        }
        const parts: any[] = Array.isArray(candidate?.content?.parts)
          ? candidate.content.parts
          : [];
        for (const part of parts) {
          if (
            typeof part?.text === "string" &&
            part.text.length > 0 &&
            !part?.thought
          ) {
            content += part.text;
            onDelta({ text: part.text });
          }
          if (part?.functionCall?.name) {
            const sig = part.thoughtSignature || part.thought_signature;
            toolCalls.push({
              callId: `gemini_call_${toolCalls.length}_${Date.now()}`,
              name: String(part.functionCall.name),
              arguments: safeParseJsonObject(part.functionCall.args),
              ...(typeof sig === "string" && sig
                ? { thoughtSignature: sig }
                : {}),
            });
          }
        }
        if (data?.usageMetadata) {
          usage = {
            promptTokens: data.usageMetadata.promptTokenCount,
            completionTokens: data.usageMetadata.candidatesTokenCount,
            totalTokens: data.usageMetadata.totalTokenCount,
          };
          onDelta({ usage });
        }
      },
      req.signal,
    );

    return {
      content,
      model: cleanModel,
      finishReason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage,
    };
  }
}

// ==========================================
// OPENAI ADAPTER
// ==========================================
export class OpenAIAdapter implements ModelProviderAdapter {
  public readonly provider = "openai" as const;
  private readonly baseUrl: string;

  constructor(baseUrl = "https://api.openai.com") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  public async testConnection(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult> {
    if (!apiKey || apiKey.trim().length < 8) {
      return {
        success: false,
        errorMessage: "API key is missing or too short",
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey.trim()}`,
          "Content-Type": "application/json",
        },
        signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const msg =
          errJson?.error?.message || `HTTP ${res.status} ${res.statusText}`;
        if (res.status === 401) {
          return {
            success: false,
            errorMessage: `Invalid OpenAI API Key: ${msg}`,
          };
        }
        if (res.status === 429) {
          return {
            success: false,
            errorMessage: `OpenAI quota or rate limit exceeded: ${msg}`,
          };
        }
        return {
          success: false,
          errorMessage: `OpenAI verification failed: ${msg}`,
        };
      }

      const data = await res.json().catch(() => ({}));
      const modelsList = Array.isArray(data?.data)
        ? data.data
            .map((m: any) => m.id)
            .filter(
              (id: string) =>
                id &&
                (id.startsWith("gpt-") ||
                  id.startsWith("o1") ||
                  id.startsWith("o3") ||
                  id.startsWith("o4")),
            )
        : [];

      return {
        success: true,
        availableModels:
          modelsList.length > 0
            ? modelsList.slice(0, 8)
            : ["gpt-4o", "gpt-4o-mini"],
      };
    } catch (err: any) {
      return {
        success: false,
        errorMessage:
          err.name === "AbortError"
            ? "Verification timed out"
            : `Network error: ${err.message}`,
      };
    }
  }

  public async generateChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    const model = req.model || "gpt-4o";
    const payload = buildOpenAiPayload(model, req, false);

    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("OpenAI", res, [401]);
    }

    const data = await res.json();
    const message = data?.choices?.[0]?.message;
    const content = message?.content || "";
    const toolCalls: StructuredToolCall[] = Array.isArray(message?.tool_calls)
      ? message.tool_calls
          .filter((tc: any) => tc?.function?.name)
          .map((tc: any, idx: number) => ({
            callId: String(tc.id || `openai_call_${idx}`),
            name: String(tc.function.name),
            arguments: safeParseJsonObject(tc.function.arguments),
          }))
      : [];

    return {
      content,
      model,
      finishReason: data?.choices?.[0]?.finish_reason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        promptTokens: data?.usage?.prompt_tokens,
        completionTokens: data?.usage?.completion_tokens,
        totalTokens: data?.usage?.total_tokens,
      },
    };
  }

  public async streamChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
    onDelta: StreamDeltaCallback,
  ): Promise<ChatCompletionResponse> {
    const model = req.model || "gpt-4o";
    const payload = buildOpenAiPayload(model, req, true);

    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("OpenAI", res, [401]);
    }
    if (!res.body) {
      return this.generateChatResponse(apiKey, req);
    }

    let content = "";
    let usage: TokenUsage | undefined;
    let finishReason: string | undefined;
    const partialToolCalls = new Map<
      number,
      { callId: string; name: string; rawArgs: string }
    >();

    await consumeSseStream(
      res.body,
      (_evt, dataRaw) => {
        if (dataRaw === "[DONE]") return;
        let data: any;
        try {
          data = JSON.parse(dataRaw);
        } catch {
          return;
        }
        const choice = data?.choices?.[0];
        if (choice?.finish_reason) {
          finishReason = choice.finish_reason;
        }
        const deltaText = choice?.delta?.content;
        if (typeof deltaText === "string" && deltaText.length > 0) {
          content += deltaText;
          onDelta({ text: deltaText });
        }
        if (Array.isArray(choice?.delta?.tool_calls)) {
          for (const tc of choice.delta.tool_calls) {
            const idx = typeof tc.index === "number" ? tc.index : 0;
            const entry = partialToolCalls.get(idx) || {
              callId: tc.id || `openai_call_${idx}`,
              name: "",
              rawArgs: "",
            };
            if (tc.id) entry.callId = tc.id;
            if (tc.function?.name) entry.name += tc.function.name;
            if (tc.function?.arguments) entry.rawArgs += tc.function.arguments;
            partialToolCalls.set(idx, entry);
          }
        }
        if (data?.usage) {
          usage = {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          };
          onDelta({ usage });
        }
      },
      req.signal,
    );

    const toolCalls: StructuredToolCall[] = Array.from(
      partialToolCalls.values(),
    )
      .filter((tc) => tc.name)
      .map((tc) => ({
        callId: tc.callId,
        name: tc.name,
        arguments: safeParseJsonObject(tc.rawArgs),
      }));

    return {
      content,
      model,
      finishReason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage,
    };
  }
}

function buildOpenAiPayload(
  model: string,
  req: ChatCompletionRequest,
  stream: boolean,
): any {
  const payload: any = {
    model,
    messages: buildOpenAiMessages(req),
    temperature: typeof req.temperature === "number" ? req.temperature : 0.7,
    stream,
  };
  if (stream) {
    payload.stream_options = { include_usage: true };
  }
  if (typeof req.maxTokens === "number") {
    payload.max_tokens = req.maxTokens;
  }
  if (req.tools && req.tools.length > 0) {
    payload.tools = req.tools.map((t) => ({
      type: "function",
      function: {
        name: sanitizeToolFunctionName(t.name),
        description: t.description,
        parameters: toToolJsonSchema(t.parameters),
      },
    }));
  }
  return payload;
}

// ==========================================
// ANTHROPIC CLAUDE ADAPTER
// ==========================================
export class AnthropicAdapter implements ModelProviderAdapter {
  public readonly provider = "anthropic" as const;
  private readonly baseUrl: string;

  constructor(baseUrl = "https://api.anthropic.com") {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  public async testConnection(
    apiKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult> {
    if (!apiKey || apiKey.trim().length < 8) {
      return {
        success: false,
        errorMessage: "API key is missing or too short",
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        method: "GET",
        headers: {
          "x-api-key": apiKey.trim(),
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        signal,
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        const msg =
          errJson?.error?.message || `HTTP ${res.status} ${res.statusText}`;
        if (res.status === 401) {
          return {
            success: false,
            errorMessage: `Invalid Anthropic API Key: ${msg}`,
          };
        }
        if (res.status === 429) {
          return {
            success: false,
            errorMessage: `Anthropic rate limit exceeded: ${msg}`,
          };
        }
        return {
          success: false,
          errorMessage: `Anthropic verification failed: ${msg}`,
        };
      }

      const data = await res.json().catch(() => ({}));
      const modelsList = Array.isArray(data?.data)
        ? data.data
            .map((m: any) => m.id)
            .filter((id: string) => id && id.includes("claude"))
        : [];

      return {
        success: true,
        availableModels:
          modelsList.length > 0
            ? modelsList.slice(0, 6)
            : ["claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022"],
      };
    } catch (err: any) {
      return {
        success: false,
        errorMessage:
          err.name === "AbortError"
            ? "Verification timed out"
            : `Network error: ${err.message}`,
      };
    }
  }

  public async generateChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    const model = req.model || "claude-3-5-sonnet-20241022";
    const payload = buildAnthropicPayload(model, req, false);

    const res = await fetch(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey.trim(),
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("Anthropic", res, [401]);
    }

    const data = await res.json();
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    const text = blocks
      .filter((c: any) => c.type === "text")
      .map((c: any) => c.text)
      .join("\n");
    const toolCalls: StructuredToolCall[] = blocks
      .filter((c: any) => c.type === "tool_use" && c.name)
      .map((c: any, idx: number) => ({
        callId: String(c.id || `anthropic_call_${idx}`),
        name: String(c.name),
        arguments: safeParseJsonObject(c.input),
      }));

    return {
      content:
        text ||
        (toolCalls.length > 0 ? "" : "Received empty completion from Claude."),
      model,
      finishReason: data?.stop_reason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: {
        promptTokens: data?.usage?.input_tokens,
        completionTokens: data?.usage?.output_tokens,
        totalTokens:
          (data?.usage?.input_tokens || 0) + (data?.usage?.output_tokens || 0),
      },
    };
  }

  public async streamChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
    onDelta: StreamDeltaCallback,
  ): Promise<ChatCompletionResponse> {
    const model = req.model || "claude-3-5-sonnet-20241022";
    const payload = buildAnthropicPayload(model, req, true);

    const res = await fetch(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey.trim(),
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: req.signal,
    });

    if (!res.ok) {
      await throwMappedProviderError("Anthropic", res, [401]);
    }
    if (!res.body) {
      return this.generateChatResponse(apiKey, req);
    }

    let content = "";
    let finishReason: string | undefined;
    let promptTokens = 0;
    let completionTokens = 0;
    const blockBuilders = new Map<
      number,
      { type: string; callId: string; name: string; rawJson: string }
    >();

    await consumeSseStream(
      res.body,
      (_evt, dataRaw) => {
        if (dataRaw === "[DONE]") return;
        let data: any;
        try {
          data = JSON.parse(dataRaw);
        } catch {
          return;
        }
        if (data.type === "message_start" && data.message?.usage) {
          promptTokens = data.message.usage.input_tokens || 0;
        } else if (data.type === "content_block_start" && data.content_block) {
          const idx = typeof data.index === "number" ? data.index : 0;
          if (data.content_block.type === "tool_use") {
            blockBuilders.set(idx, {
              type: "tool_use",
              callId: data.content_block.id || `anthropic_call_${idx}`,
              name: data.content_block.name || "",
              rawJson: "",
            });
          }
        } else if (data.type === "content_block_delta" && data.delta) {
          const idx = typeof data.index === "number" ? data.index : 0;
          if (data.delta.type === "text_delta" && data.delta.text) {
            content += data.delta.text;
            onDelta({ text: data.delta.text });
          } else if (
            data.delta.type === "input_json_delta" &&
            data.delta.partial_json
          ) {
            const builder = blockBuilders.get(idx);
            if (builder) builder.rawJson += data.delta.partial_json;
          }
        } else if (data.type === "message_delta") {
          if (data.delta?.stop_reason) {
            finishReason = data.delta.stop_reason;
          }
          if (data.usage?.output_tokens) {
            completionTokens = data.usage.output_tokens;
          }
        }
      },
      req.signal,
    );

    const toolCalls: StructuredToolCall[] = Array.from(blockBuilders.values())
      .filter((b) => b.type === "tool_use" && b.name)
      .map((b) => ({
        callId: b.callId,
        name: b.name,
        arguments: safeParseJsonObject(b.rawJson),
      }));

    const usage: TokenUsage | undefined =
      promptTokens > 0 || completionTokens > 0
        ? {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
          }
        : undefined;
    if (usage) onDelta({ usage });

    return {
      content,
      model,
      finishReason,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage,
    };
  }
}

function buildAnthropicPayload(
  model: string,
  req: ChatCompletionRequest,
  stream: boolean,
): any {
  const payload: any = {
    model,
    messages: buildAnthropicMessages(req.messages),
    max_tokens: req.maxTokens || 4096,
    stream,
  };
  if (req.systemPrompt) {
    payload.system = req.systemPrompt;
  }
  if (typeof req.temperature === "number") {
    payload.temperature = req.temperature;
  }
  if (req.tools && req.tools.length > 0) {
    payload.tools = req.tools.map((t) => ({
      name: sanitizeToolFunctionName(t.name),
      description: t.description,
      input_schema: toToolJsonSchema(t.parameters),
    }));
  }
  return payload;
}

const AUTH_ERROR_HINT_RE =
  /(api[_\s-]*key|invalid[_\s-]*key|key[_\s-]*expired|permission|unauthorized|unauthenticated|forbidden|credential)/i;

async function throwMappedProviderError(
  providerLabel: string,
  res: Response,
  authStatuses: number[],
): Promise<never> {
  const rawBody = await res.text().catch(() => "");
  let errJson: any = {};
  try {
    errJson = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    errJson = {};
  }
  const msg =
    errJson?.error?.message ||
    rawBody.slice(0, 300) ||
    `HTTP ${res.status} ${res.statusText}`;
  const apiStatus = String(errJson?.error?.status || "").toUpperCase();

  const isExplicitAuth = res.status === 401 || res.status === 403;
  const is400AuthHint =
    res.status === 400 &&
    authStatuses.includes(400) &&
    (AUTH_ERROR_HINT_RE.test(msg) ||
      apiStatus === "PERMISSION_DENIED" ||
      apiStatus === "UNAUTHENTICATED");

  if (isExplicitAuth || is400AuthHint) {
    const err: any = new Error(`${providerLabel} authentication error: ${msg}`);
    err.code = "provider_auth_error";
    err.httpStatus = 401;
    throw err;
  }
  if (res.status === 400) {
    const err: any = new Error(
      `${providerLabel} rejected request (400): ${msg}`,
    );
    err.code = "invalid_request";
    err.httpStatus = 400;
    throw err;
  }
  if (res.status === 429) {
    const err: any = new Error(
      `${providerLabel} quota or rate limit exceeded: ${msg}`,
    );
    err.code = "rate_limit_exceeded";
    err.httpStatus = 429;
    throw err;
  }
  throw new Error(`${providerLabel} API error (${res.status}): ${msg}`);
}

// ==========================================
// LOCAL OFFLINE PROVIDER ADAPTER (Qwen3 GGUF / Local OpenAI-compatible Server)
// ==========================================
export class LocalAdapter implements ModelProviderAdapter {
  public readonly provider = "local" as const;
  private readonly baseUrl: string | undefined;

  constructor(baseUrl = process.env.YCW_LOCAL_LLM_URL) {
    this.baseUrl = baseUrl ? baseUrl.replace(/\/+$/, "") : undefined;
  }

  public async testConnection(
    _apiKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderTestResult> {
    const availableModels = LOCAL_QWEN3_MODELS.map((m) => m.id);
    if (!this.baseUrl) {
      return {
        success: true,
        availableModels,
      };
    }
    try {
      const res = await fetch(`${this.baseUrl}/v1/models`, {
        method: "GET",
        signal,
      });
      if (!res.ok) {
        return {
          success: false,
          errorMessage: `Local inference server returned HTTP ${res.status}`,
        };
      }
      return {
        success: true,
        availableModels,
      };
    } catch (err: any) {
      return {
        success: false,
        errorMessage: err?.message || "Local inference endpoint is unreachable",
      };
    }
  }

  public async generateChatResponse(
    _apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    if (!this.baseUrl) {
      const err: any = new Error(
        `Local model "${req.model}" requires the Python AI runtime with llama-cpp-python or a running local server (YCW_LOCAL_LLM_URL).`,
      );
      err.code = "local_runtime_missing";
      err.httpStatus = 503;
      throw err;
    }

    const payload = buildOpenAiPayload(req.model || "qwen3-0.6b", req, false);
    const res = await fetch(`${this.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: req.signal,
    });
    if (!res.ok) {
      await throwMappedProviderError("Local Runtime", res, []);
    }
    const data = (await res.json()) as any;
    const choice = data?.choices?.[0];
    return {
      content: String(choice?.message?.content || ""),
      model: req.model,
      finishReason: choice?.finish_reason,
      usage: {
        promptTokens: data?.usage?.prompt_tokens,
        completionTokens: data?.usage?.completion_tokens,
        totalTokens: data?.usage?.total_tokens,
      },
    };
  }
}

// ==========================================
// ADAPTER REGISTRY / ROUTER
// ==========================================
export class ModelProviderRouter {
  private adapters: Map<string, ModelProviderAdapter> = new Map();

  constructor(adapters?: ModelProviderAdapter[]) {
    if (adapters) {
      for (const a of adapters) {
        this.adapters.set(a.provider, a);
      }
    } else {
      this.adapters.set("gemini", new GeminiAdapter());
      this.adapters.set("openai", new OpenAIAdapter());
      this.adapters.set("anthropic", new AnthropicAdapter());
      this.adapters.set("local", new LocalAdapter());
    }
  }

  public getAdapter(provider: AIProviderId | string): ModelProviderAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) {
      throw new Error(`Unsupported model provider: "${provider}"`);
    }
    return adapter;
  }

  public registerAdapter(adapter: ModelProviderAdapter): void {
    this.adapters.set(adapter.provider, adapter);
  }
}

export const defaultProviderRouter = new ModelProviderRouter();
