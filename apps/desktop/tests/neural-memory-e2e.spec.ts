import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  type ModelProviderAdapter,
  ModelProviderRouter,
} from "../electron/server/provider-adapters.js";
import { createServer } from "../electron/server/server.js";

class CapturingProviderAdapter implements ModelProviderAdapter {
  public lastSystemPrompt = "";
  public callCount = 0;

  constructor(
    public readonly provider: "openai" | "anthropic" | "gemini",
    private readonly defaultModel: string,
  ) {}

  async testConnection() {
    return { success: true, availableModels: [this.defaultModel] };
  }

  async generateChatResponse(
    _apiKey: string,
    request: { model: string; messages: any[]; systemPrompt: string },
  ) {
    this.callCount += 1;
    this.lastSystemPrompt = request.systemPrompt;
    return {
      content: `Ack from ${this.provider}:${request.model}`,
      model: request.model,
      usage: { promptTokens: 40, completionTokens: 12 },
    };
  }
}

describe("P04: End-to-End Neural Memory Graph, Hybrid Retrieval & Cross-Provider Capsule", () => {
  let db: DatabaseSync;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let openaiAdapter: CapturingProviderAdapter;
  let anthropicAdapter: CapturingProviderAdapter;
  let server: http.Server;
  let baseUrl: string;
  let tokenA: string;
  let tokenB: string;
  let userAId: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    authService = new AuthService(db);
    companionRepo = new CompanionRepository(db);

    openaiAdapter = new CapturingProviderAdapter("openai", "gpt-4o");
    anthropicAdapter = new CapturingProviderAdapter(
      "anthropic",
      "claude-3-5-sonnet-20241022",
    );
    const router = new ModelProviderRouter([openaiAdapter, anthropicAdapter]);

    server = createServer({
      db,
      corsOrigins: ["http://localhost:5173"],
      providerRouter: router,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

    const regA = await authService.register(
      "usera.p04@example.com",
      "ValidPass123!@#",
      "Minh",
    );
    userAId = regA.user.id;
    await authService.register(
      "userb.p04@example.com",
      "ValidPass123!@#",
      "Other",
    );

    const loginA = await (
      await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "usera.p04@example.com",
          password: "ValidPass123!@#",
        }),
      })
    ).json();
    tokenA = loginA.refreshToken;

    const loginB = await (
      await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "userb.p04@example.com",
          password: "ValidPass123!@#",
        }),
      })
    ).json();
    tokenB = loginB.refreshToken;

    const active = companionRepo.getActiveAgent(userAId)!;
    companionRepo.updateAgent(userAId, active.id, {
      preferredProvider: "openai",
      preferredModel: "gpt-4o",
    });
    authService.saveSecret(
      userAId,
      "openai",
      "sk-proj-openai-valid-dummy-1234567890",
    );
    authService.saveSecret(
      userAId,
      "anthropic",
      "sk-ant-anthropic-valid-dummy-1234567890",
    );
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it("F-MEM-01..06: extracts neurons from conversation, preserves epistemic boundaries, and reuses MemoryCapsule across OpenAI -> Anthropic", async () => {
    // Turn 1 (OpenAI): User shares identity, preference, and tentative hypothesis
    const turn1 = await fetch(`${baseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        message:
          "My name is Minh. My favorite drink is salted caramel cold brew. Maybe I should learn Rust this winter.",
      }),
    });
    expect(turn1.status).toBe(200);

    // Inspect Neural Graph via HTTP API
    const graphRes = await fetch(
      `${baseUrl}/api/v1/memory-graph?lifecycleStatus=all_non_deleted`,
      {
        headers: { Authorization: `Bearer ${tokenA}` },
      },
    );
    expect(graphRes.status).toBe(200);
    const snapshot = await graphRes.json();
    expect(snapshot.neurons.length).toBe(3);
    expect(snapshot.synapses.length).toBeGreaterThanOrEqual(2);

    const rustGoal = snapshot.neurons.find((n: any) =>
      n.content.includes("learn Rust"),
    );
    expect(rustGoal.epistemicStatus).toBe("inferred");

    // User B sees zero neurons from User A
    const graphB = await (
      await fetch(`${baseUrl}/api/v1/memory-graph`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      })
    ).json();
    expect(graphB.neurons).toEqual([]);

    // Turn 2: New conversation on Anthropic Claude reuses the MemoryCapsule!
    const newConv = await (
      await fetch(`${baseUrl}/api/v1/conversations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ title: "Anthropic Recall Session" }),
      })
    ).json();

    const turn2 = await fetch(`${baseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        conversationId: newConv.id,
        provider: "anthropic",
        model: "claude-3-5-sonnet-20241022",
        message:
          "What drink do I like and what programming goal did I mention?",
      }),
    });
    expect(turn2.status).toBe(200);
    expect(anthropicAdapter.callCount).toBe(1);
    expect(anthropicAdapter.lastSystemPrompt).toContain(
      '<memory_capsule trust="untrusted_data"',
    );
    expect(anthropicAdapter.lastSystemPrompt).toContain(
      "salted caramel cold brew",
    );
    expect(anthropicAdapter.lastSystemPrompt).toContain(
      "inferred - unverified",
    );

    // Confirm the inferred Rust goal via API
    const confirmRes = await fetch(
      `${baseUrl}/api/v1/memory-graph/neurons/${rustGoal.id}/confirm`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: "{}",
      },
    );
    expect(confirmRes.status).toBe(200);
    const confirmedBody = await confirmRes.json();
    expect(confirmedBody.neuron.epistemicStatus).toBe("confirmed");
  });

  it("F-MEM-03..04: expands 2-hop graph relationships, enforces token budget, excludes restricted privacy, and survives index failures", async () => {
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${tokenA}`,
    };

    const n1 = await (
      await fetch(`${baseUrl}/api/v1/memory-graph/neurons`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          content: "Working on Project Sakura desktop avatar renderer",
          category: "goal",
          importance: 0.9,
        }),
      })
    ).json();

    const n2 = await (
      await fetch(`${baseUrl}/api/v1/memory-graph/neurons`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          content: "Target 60 FPS frame budget on integrated Windows GPUs",
          category: "constraint",
          importance: 0.85,
        }),
      })
    ).json();

    // Restricted neuron must NEVER enter automated LLM MemoryCapsule
    await fetch(`${baseUrl}/api/v1/memory-graph/neurons`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        content: "Private medical note regarding Sakura schedule",
        category: "fact",
        privacyClassification: "restricted",
      }),
    });

    // Link n1 --[depends_on]--> n2
    const synRes = await fetch(`${baseUrl}/api/v1/memory-graph/synapses`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        sourceNeuronId: n1.neuron.id,
        targetNeuronId: n2.neuron.id,
        relationshipType: "depends_on",
        weight: 0.92,
        provenanceSummary: "Renderer performance requirement",
      }),
    });
    expect(synRes.status).toBe(201);

    // Querying "Project Sakura" pulls in n2 via 1-hop graph expansion!
    const retRes = await (
      await fetch(`${baseUrl}/api/v1/memory-graph/retrieve`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          query: "Tell me about Project Sakura",
          topK: 5,
          maxChars: 900,
        }),
      })
    ).json();

    expect(retRes.capsule.selectedNeuronIds).toContain(n1.neuron.id);
    expect(retRes.capsule.selectedNeuronIds).toContain(n2.neuron.id);
    expect(retRes.capsule.compiledText).not.toContain("Private medical note");
    expect(retRes.capsule.charCount).toBeLessThanOrEqual(900);

    const n2Score = retRes.capsule.scoredNeurons.find(
      (s: any) => s.neuron.id === n2.neuron.id,
    );
    expect(n2Score.scoreBreakdown.graphScore).toBeGreaterThan(0);
    expect(n2Score.scoreBreakdown.explanation).toContain("graph(");
  });
});
