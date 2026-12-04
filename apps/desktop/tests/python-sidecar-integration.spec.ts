import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import http from "node:http";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  createManagedServer,
  type ServerRuntimeHandle,
} from "../electron/server/server.js";
import { resolvePythonRuntimeSpec } from "../electron/server/runtime/python-interpreter.js";

describe("Phase 02 E2E: Node Control Plane <-> Python AI Sidecar Integration", () => {
  let db: DatabaseSync;
  let managed: ServerRuntimeHandle;
  let apiBaseUrl: string;
  let mockOpenAiServer: http.Server;
  let mockOpenAiBaseUrl: string;
  let sessionToken: string;
  let userId: string;
  let openAiCallCount = 0;

  beforeEach(async () => {
    const spec = await resolvePythonRuntimeSpec();
    if (!spec) {
      throw new Error(
        "Python >=3.11 runtime must be present for Phase 02 E2E test",
      );
    }

    openAiCallCount = 0;

    // Real local TCP HTTP OpenAI-compatible SSE server hit directly by Python's httpx.AsyncClient
    mockOpenAiServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const bodyStr = Buffer.concat(chunks).toString("utf8");
      const reqJson = bodyStr ? JSON.parse(bodyStr) : {};

      if (req.method === "GET" && req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ data: [{ id: "gpt-4o" }, { id: "gpt-4o-mini" }] }),
        );
        return;
      }

      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        openAiCallCount++;
        const msgs = Array.isArray(reqJson.messages) ? reqJson.messages : [];
        const hasToolMsg = msgs.some((m: any) => m.role === "tool");
        const lastUser =
          [...msgs].reverse().find((m: any) => m.role === "user")?.content ||
          "";

        if (lastUser.includes("SLOW_PYTHON_SSE")) {
          if (reqJson.stream === false) {
            await new Promise((r) => setTimeout(r, 1500));
            if (res.destroyed) return;
            res.writeHead(200, { "Content-Type": "application/json" });
            if (!hasToolMsg && lastUser.includes("TOOL_HAPPY")) {
              res.end(
                JSON.stringify({
                  choices: [
                    {
                      message: {
                        role: "assistant",
                        content: "",
                        tool_calls: [
                          {
                            id: "call_py_happy_1",
                            type: "function",
                            function: {
                              name: "avatar_expression",
                              arguments:
                                '{"expression":"happy","intensity":0.85}',
                            },
                          },
                        ],
                      },
                      finish_reason: "tool_calls",
                    },
                  ],
                  usage: {
                    prompt_tokens: 18,
                    completion_tokens: 9,
                    total_tokens: 27,
                  },
                }),
              );
              return;
            }

            const reply = hasToolMsg
              ? "Python tool loop finished!"
              : `Python echoed: ${lastUser}`;
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: { role: "assistant", content: reply },
                    finish_reason: "stop",
                  },
                ],
                usage: {
                  prompt_tokens: 18,
                  completion_tokens: 9,
                  total_tokens: 27,
                },
              }),
            );
            return;
          }

          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(
            `data: ${JSON.stringify({ choices: [{ delta: { content: "Part 1 " } }] })}\n\n`,
          );
          await new Promise((r) => setTimeout(r, 1500));
          if (!res.destroyed) {
            res.write(
              `data: ${JSON.stringify({ choices: [{ delta: { content: "Part 2" }, finish_reason: "stop" }] })}\n\n`,
            );
            res.write("data: [DONE]\n\n");
            res.end();
          }
          return;
        }

        if (reqJson.stream === false) {
          res.writeHead(200, { "Content-Type": "application/json" });
          if (!hasToolMsg && lastUser.includes("TOOL_HAPPY")) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: "assistant",
                      content: "",
                      tool_calls: [
                        {
                          id: "call_py_happy_1",
                          type: "function",
                          function: {
                            name: "avatar_expression",
                            arguments:
                              '{"expression":"happy","intensity":0.85}',
                          },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
                usage: {
                  prompt_tokens: 18,
                  completion_tokens: 9,
                  total_tokens: 27,
                },
              }),
            );
            return;
          }

          const reply = hasToolMsg
            ? "Python tool loop finished!"
            : `Python echoed: ${lastUser}`;
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: { role: "assistant", content: reply },
                  finish_reason: "stop",
                },
              ],
              usage: {
                prompt_tokens: 18,
                completion_tokens: 9,
                total_tokens: 27,
              },
            }),
          );
          return;
        }

        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (!hasToolMsg && lastUser.includes("TOOL_HAPPY")) {
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_py_happy_1",
                        function: {
                          name: "avatar_expression",
                          arguments: '{"expression":"happy","intensity":0.85}',
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            })}\n\n`,
          );
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        const reply = hasToolMsg
          ? "Python tool loop finished!"
          : `Python echoed: ${lastUser}`;
        const mid = Math.ceil(reply.length / 2);
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(0, mid) } }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({ choices: [{ delta: { content: reply.slice(mid) }, finish_reason: "stop" }] })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            choices: [],
            usage: {
              prompt_tokens: 18,
              completion_tokens: 9,
              total_tokens: 27,
            },
          })}\n\n`,
        );
        res.write("data: [DONE]\n\n");
        res.end();
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      mockOpenAiServer.listen(0, "127.0.0.1", () => {
        const addr = mockOpenAiServer.address() as { port: number };
        mockOpenAiBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    db = new DatabaseSync(":memory:");
    initSchema(db);
    const authService = new AuthService(db);
    const reg = await authService.register(
      "python-e2e@example.com",
      "StrongPythonSidecarPass123!",
      "Sidecar User",
    );
    userId = reg.user.id;
    sessionToken = reg.sessionToken;
    authService.saveSecret(
      userId,
      "openai",
      "sk-sidecar-ephemeral-secret-123456",
    );

    managed = createManagedServer({
      db,
      usePythonSidecar: true,
      maxConcurrentRequests: 4,
      providerBaseUrls: { openai: mockOpenAiBaseUrl },
    });

    await new Promise<void>((resolve) => {
      managed.server.listen(0, "127.0.0.1", () => {
        const addr = managed.server.address() as { port: number };
        apiBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await managed.dispose();
    mockOpenAiServer.closeAllConnections?.();
    await new Promise<void>((resolve) =>
      mockOpenAiServer.close(() => resolve()),
    );
    db.close();
  }, 15000);

  it("reports healthy Python sidecar runtime and executes provider connectivity test via NDJSON", async () => {
    const healthRes = await fetch(`${apiBaseUrl}/api/v1/runtime/health`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as any;
    expect(health.gateway).toBe("python-ai-sidecar");
    expect(health.status).toBe("healthy");

    const testRes = await fetch(`${apiBaseUrl}/api/v1/providers/test`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ provider: "openai", selectedModel: "gpt-4o" }),
    });
    expect(testRes.status).toBe(200);
    const testJson = (await testRes.json()) as any;
    expect(testJson.success).toBe(true);
    expect(testJson.availableModels).toContain("gpt-4o");
  }, 25000);

  it("streams SSE chat + mediates structured tool calls through TypeScript ToolExecutor across real Python sidecar", async () => {
    const res = await fetch(`${apiBaseUrl}/api/v1/chat/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
        "X-Correlation-Id": "corr-py-stream-1",
      },
      body: JSON.stringify({
        message: "TOOL_HAPPY please",
        provider: "openai",
        model: "gpt-4o",
      }),
    });

    expect(res.status).toBe(200);
    const sseBody = await res.text();
    expect(sseBody).toContain("event: meta");
    expect(sseBody).toContain("event: delta");
    expect(sseBody).toContain("event: done");
    expect(sseBody).toContain("Python tool loop finished!");
    expect(sseBody).toContain("call_py_happy_1");
    expect(openAiCallCount).toBe(2);
  }, 25000);

  it("enforces TypeScript requiresConfirmation gate even when Python proposes tool execution", async () => {
    const repo = new CompanionRepository(db);
    const exprTool = repo
      .listTools(userId)
      .find((t) => t.name.includes("Expression Engine"))!;
    repo.updateTool(userId, exprTool.id, { requiresConfirmation: true });

    const res = await fetch(`${apiBaseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        message: "TOOL_HAPPY gated",
        provider: "openai",
        model: "gpt-4o",
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.finishReason).toBe("tool_confirmation_required");
    expect(data.pendingConfirmations).toHaveLength(1);
    expect(data.pendingConfirmations[0].callId).toBe("call_py_happy_1");
  }, 25000);

  it("handles concurrent chats and mid-stream cancellation cleanly across sidecar", async () => {
    // Ensure sidecar has completed cold startup before starting concurrent SSE race timing
    const warmup = await fetch(`${apiBaseUrl}/api/v1/runtime/health`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(warmup.status).toBe(200);

    const slow = fetch(`${apiBaseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        requestId: "py-slow-cancel-1",
        message: "SLOW_PYTHON_SSE",
        provider: "openai",
        model: "gpt-4o",
      }),
    });

    const fast = fetch(`${apiBaseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        requestId: "py-fast-concurrent-1",
        message: "Hello concurrent",
        provider: "openai",
        model: "gpt-4o",
      }),
    });

    await new Promise((r) => setTimeout(r, 120));
    await fetch(`${apiBaseUrl}/api/v1/chat/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({ requestId: "py-slow-cancel-1" }),
    });

    const [slowRes, fastRes] = await Promise.all([slow, fast]);
    expect(slowRes.status).toBe(499);
    expect(fastRes.status).toBe(200);
    const fastJson = (await fastRes.json()) as any;
    expect(fastJson.message.content).toBe("Python echoed: Hello concurrent");
  }, 25000);

  it("recovers automatically after Python sidecar crash without crashing Node server", async () => {
    const initialHealth = await fetch(`${apiBaseUrl}/api/v1/runtime/health`, {
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(initialHealth.status).toBe(200);

    // Simulate unexpected Python process crash
    const child = (managed.runtimeLifecycle.gateway as any).child;
    expect(child).toBeDefined();
    child.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 150));

    // Next chat request automatically respawns sidecar and succeeds
    const recoveredRes = await fetch(`${apiBaseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        message: "Recovered after crash",
        provider: "openai",
        model: "gpt-4o",
      }),
    });

    expect(recoveredRes.status).toBe(200);
    const data = (await recoveredRes.json()) as any;
    expect(data.message.content).toBe("Python echoed: Recovered after crash");
  }, 25000);
});
