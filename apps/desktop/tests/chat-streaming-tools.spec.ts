import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import http from "node:http";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import {
  ModelProviderRouter,
  type ChatCompletionRequest,
  type ChatCompletionResponse,
  type ModelProviderAdapter,
  type StreamDeltaCallback,
} from "../electron/server/provider-adapters.js";
import { createServer } from "../electron/server/server.js";

class StructuredStreamingAdapter implements ModelProviderAdapter {
  public readonly provider = "gemini" as const;
  public calls: ChatCompletionRequest[] = [];

  async testConnection() {
    return { success: true, availableModels: ["gemini-2.5-flash"] };
  }

  async generateChatResponse(
    _apiKey: string,
    req: ChatCompletionRequest,
  ): Promise<ChatCompletionResponse> {
    this.calls.push(req);
    const hasToolOutput = req.messages.some((m) => m.role === "tool");
    const lastUser =
      [...req.messages].reverse().find((m) => m.role === "user")?.content || "";

    if (lastUser.includes("SLOW_STREAM") && !req.signal?.aborted) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 400);
        req.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          },
          { once: true },
        );
      });
      return {
        content: "Finished slow turn",
        model: req.model,
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
      };
    }

    if (!hasToolOutput && lastUser.includes("SET_HAPPY")) {
      return {
        content: "",
        model: req.model,
        toolCalls: [
          {
            callId: "call_happy_1",
            name: "avatar_expression",
            arguments: { expression: "happy", intensity: 0.95 },
          },
        ],
        usage: { promptTokens: 20, completionTokens: 8, totalTokens: 28 },
      };
    }

    return {
      content: hasToolOutput
        ? "Structured tool applied and confirmed."
        : `Normal reply to: ${lastUser}`,
      model: req.model,
      usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 },
    };
  }

  async streamChatResponse(
    apiKey: string,
    req: ChatCompletionRequest,
    onDelta: StreamDeltaCallback,
  ): Promise<ChatCompletionResponse> {
    const res = await this.generateChatResponse(apiKey, req);
    if (res.content) {
      const mid = Math.ceil(res.content.length / 2);
      onDelta({ text: res.content.slice(0, mid) });
      onDelta({ text: res.content.slice(mid) });
    }
    if (res.usage) {
      onDelta({ usage: res.usage });
    }
    return res;
  }
}

describe("Phase 01 Streaming, Cancellation, Concurrency & Structured Tool Loop", () => {
  let db: DatabaseSync;
  let authService: AuthService;
  let repo: CompanionRepository;
  let executor: ToolExecutor;
  let adapter: StructuredStreamingAdapter;
  let server: http.Server;
  let port: number;
  let userId: string;
  let sessionToken: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    authService = new AuthService(db);
    repo = new CompanionRepository(db);
    executor = new ToolExecutor(repo);
    adapter = new StructuredStreamingAdapter();

    const reg = await authService.register(
      "phase1-stream@example.com",
      "StrongPhaseOnePassword123!",
      "Phase1 Tester",
    );
    userId = reg.user.id;
    sessionToken = reg.sessionToken;
    authService.saveSecret(userId, "gemini", "AIzaSyPhaseOneSecretKey123456");

    server = createServer({
      db,
      providerRouter: new ModelProviderRouter([adapter]),
      toolExecutor: executor,
      maxConcurrentRequests: 2,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        port = (server.address() as any).port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it("executes native structured tool calling without Markdown regex and tracks model consistency", async () => {
    const res = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
          "X-Correlation-Id": "corr-struct-1",
        },
        body: JSON.stringify({
          message: "SET_HAPPY please",
          model: "gemini-2.5-pro",
        }),
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("x-correlation-id")).toBe("corr-struct-1");
    const data = (await res.json()) as any;
    expect(data.correlationId).toBe("corr-struct-1");
    expect(data.toolExecutions).toHaveLength(1);
    expect(data.toolExecutions[0].toolName).toBe("avatar_expression");
    expect(data.toolExecutions[0].success).toBe(true);
    expect(data.message.content).toBe("Structured tool applied and confirmed.");
    // Both turns preserve requestedModel (fixes pre-refactor preferredModel drift)
    expect(adapter.calls.every((c) => c.model === "gemini-2.5-pro")).toBe(true);
  });

  it("pauses for user confirmation when structured tool requires confirmation, then completes when confirmed", async () => {
    const tools = repo.listTools(userId);
    const exprTool = tools.find((t) => t.name.includes("Expression Engine"))!;
    repo.updateTool(userId, exprTool.id, { requiresConfirmation: true });

    const first = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ message: "SET_HAPPY now" }),
      },
    );
    expect(first.status).toBe(200);
    const firstJson = (await first.json()) as any;
    expect(firstJson.finishReason).toBe("tool_confirmation_required");
    expect(firstJson.pendingConfirmations).toHaveLength(1);
    expect(firstJson.pendingConfirmations[0].callId).toBe("call_happy_1");

    const confirmedRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          message: "SET_HAPPY now",
          confirmedToolCallIds: ["call_happy_1"],
        }),
      },
    );
    expect(confirmedRes.status).toBe(200);
    const confirmedJson = (await confirmedRes.json()) as any;
    expect(confirmedJson.finishReason).toBe("stop");
    expect(confirmedJson.toolExecutions[0].success).toBe(true);
  });

  it("streams SSE deltas over /api/v1/chat/stream", async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ message: "Hello SSE" }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const raw = await res.text();
    expect(raw).toContain("event: meta");
    expect(raw).toContain("event: delta");
    expect(raw).toContain("event: done");
    expect(raw).toContain("Normal reply to: Hello SSE");
  });

  it("cancels an in-flight request explicitly without interrupting other concurrent requests", async () => {
    const slowPromise = fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          requestId: "req-slow-abort-1",
          message: "Trigger SLOW_STREAM",
        }),
      },
    );

    await new Promise((r) => setTimeout(r, 40));

    const fastPromise = fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          requestId: "req-fast-ok-1",
          message: "Quick ping",
        }),
      },
    );

    const cancelRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/cancel`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ requestId: "req-slow-abort-1" }),
      },
    );
    expect(cancelRes.status).toBe(200);

    const [slowRes, fastRes] = await Promise.all([slowPromise, fastPromise]);
    expect(slowRes.status).toBe(499);
    expect(fastRes.status).toBe(200);
    const fastData = (await fastRes.json()) as any;
    expect(fastData.message.content).toBe("Normal reply to: Quick ping");
  });

  it("enforces maxConcurrentRequests backpressure and exposes clean runtime health", async () => {
    const req1 = fetch(`http://127.0.0.1:${port}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ message: "SLOW_STREAM 1" }),
    });
    const req2 = fetch(`http://127.0.0.1:${port}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ message: "SLOW_STREAM 2" }),
    });

    await new Promise((r) => setTimeout(r, 40));

    const req3 = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ message: "Overflow 3" }),
      },
    );
    expect(req3.status).toBe(503);
    const overloadJson = (await req3.json()) as any;
    expect(overloadJson.error).toBe("runtime_overloaded");

    const healthRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/runtime/health`,
      {
        headers: { Authorization: `Bearer ${sessionToken}` },
      },
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as any;
    expect(healthJson.gateway).toBe("local-ts-runtime");
    expect(healthJson.maxConcurrentRequests).toBe(2);

    await Promise.all([req1, req2]);
  });

  it("[IT-CHAT-EMPTY-01][IT-CHAT-URL-01][SEC-SSRF-01] rejects empty messages (400) and gracefully ignores SSRF links pasted directly inside prompt", async () => {
    const emptyRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ message: "   ", attachments: [] }),
      },
    );
    expect(emptyRes.status).toBe(400);
    const emptyJson = (await emptyRes.json()) as any;
    expect(emptyJson.error).toBe("empty_message");

    // Inline SSRF-targeted loopback URL inside prompt must be safely skipped without failing chat turn (200 OK)
    const ssrfPromptRes = await fetch(
      `http://127.0.0.1:${port}/api/v1/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          message: "Check http://127.0.0.1:9999/internal-secret please",
        }),
      },
    );
    expect(ssrfPromptRes.status).toBe(200);
    const ssrfJson = (await ssrfPromptRes.json()) as any;
    expect(ssrfJson.userMessage.content).toContain(
      "http://127.0.0.1:9999/internal-secret",
    );
    expect(ssrfJson.userMessage.attachments || []).toHaveLength(0);
    expect(ssrfJson.message.content).toContain("Normal reply to:");
  });
});
