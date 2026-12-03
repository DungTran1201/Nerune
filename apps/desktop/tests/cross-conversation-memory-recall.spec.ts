import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { routeMemoryTurnLocal } from "../electron/server/memory/engine/local-attention-router.js";
import { createManagedServer } from "../electron/server/server.js";
import {
  type ModelProviderAdapter,
  ModelProviderRouter,
} from "../electron/server/provider-adapters.js";
import type { AIRuntimeGateway } from "../electron/server/runtime/ai-runtime-gateway.js";

class MultiModelCaptureAdapter implements ModelProviderAdapter {
  public readonly captured: Array<{
    provider: string;
    model: string;
    systemPrompt: string;
    historyLen: number;
  }> = [];

  constructor(public readonly provider: "gemini" | "openai" | "anthropic") {}

  async testConnection() {
    return { success: true, availableModels: ["test-model"] };
  }

  async generateChatResponse(
    _key: string,
    req: { model: string; messages: any[]; systemPrompt?: string },
  ) {
    this.captured.push({
      provider: this.provider,
      model: req.model,
      systemPrompt: req.systemPrompt || "",
      historyLen: req.messages.length,
    });
    return {
      content: `Reply from ${this.provider}:${req.model}`,
      model: req.model,
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
    };
  }
}

describe("Cross-Conversation & Multi-Model Neural Memory Continuity", () => {
  let db: DatabaseSync;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let composer: ContextComposerService;
  let userId: string;
  let agentId: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    authService = new AuthService(db);
    companionRepo = new CompanionRepository(db);
    toolExecutor = new ToolExecutor(companionRepo);
    composer = new ContextComposerService(companionRepo, toolExecutor);

    const reg = await authService.register(
      "crossconv@example.com",
      "StrongPass123!@#",
      "Minh",
    );
    userId = reg.user.id;
    agentId = companionRepo.getActiveAgent(userId)!.id;
  });

  afterEach(() => {
    db.close();
  });

  it("extracts Vietnamese hobbies, drinks, Unicode constraints & mixed questions while discarding pure questions", () => {
    const hobbyRes = routeMemoryTurnLocal({
      requestId: "r_hobby",
      userId,
      agentId,
      conversationId: "c1",
      messageId: "m1",
      provenanceSource: "user_direct",
      sensitiveMemoryPolicy: "redact",
      userUtterance: "Sở thích của tôi là đọc sách và nghe nhạc lo-fi.",
      assistantReply: null,
      activeTopicsSummary: [],
    });
    expect(hobbyRes.decision).toBe("changeset");
    expect(hobbyRes.changeSet?.claimOps[0]?.topicCanonicalKey).toBe(
      "preference.hobby",
    );

    const drinkMixedRes = routeMemoryTurnLocal({
      requestId: "r_drink",
      userId,
      agentId,
      conversationId: "c1",
      messageId: "m2",
      provenanceSource: "user_direct",
      sensitiveMemoryPolicy: "redact",
      userUtterance: "Đồ uống tôi thích nhất là trà sữa matcha, bạn thấy sao?",
      assistantReply: null,
      activeTopicsSummary: [],
    });
    expect(drinkMixedRes.decision).toBe("changeset");
    expect(drinkMixedRes.changeSet?.claimOps[0]?.topicCanonicalKey).toBe(
      "preference.favorite.drink",
    );
    expect(
      drinkMixedRes.changeSet?.claimOps[0]?.statement.toLowerCase(),
    ).toContain("trà sữa matcha");
    expect(
      drinkMixedRes.changeSet?.claimOps[0]?.statement.toLowerCase(),
    ).not.toContain("bạn thấy sao");

    const unicodeConstraint = routeMemoryTurnLocal({
      requestId: "r_avoid",
      userId,
      agentId,
      conversationId: "c1",
      messageId: "m3",
      provenanceSource: "user_direct",
      sensitiveMemoryPolicy: "redact",
      userUtterance: "Đừng bao giờ gợi ý đồ uống có đường hóa học.",
      assistantReply: null,
      activeTopicsSummary: [],
    });
    expect(unicodeConstraint.decision).toBe("changeset");
    expect(unicodeConstraint.changeSet?.claimOps[0]?.domainKind).toBe(
      "constraint",
    );

    const pureQuestion = routeMemoryTurnLocal({
      requestId: "r_q",
      userId,
      agentId,
      conversationId: "c1",
      messageId: "m4",
      provenanceSource: "user_direct",
      sensitiveMemoryPolicy: "redact",
      userUtterance: "Đồ uống tôi thích là gì?",
      assistantReply: null,
      activeTopicsSummary: [],
    });
    expect(pureQuestion.decision).toBe("discard");
  });

  it("recalls learned drinks & hobbies in brand-new conversations and across switched models (Gemini -> OpenAI -> Anthropic)", async () => {
    const eng = companionRepo.autonomousMemory;

    // Simulate Conversation 1 learning natural Vietnamese statements
    const turns = [
      {
        id: "m_c1_1",
        text: "Sở thích của tôi là đọc sách khoa học và chụp ảnh.",
      },
      {
        id: "m_c1_2",
        text: "Đồ uống tôi thích nhất là trà sữa matcha ít đường.",
      },
    ];
    for (const t of turns) {
      eng.scheduler.enqueueTurn({
        userId,
        conversationId: "conv_1",
        messageId: t.id,
        agentId,
        provenanceSource: "user_direct",
        userUtterance: t.text,
        assistantReply: "Mình đã ghi nhớ rồi!",
      });
    }
    const drained = await eng.scheduler.drainOnce(10);
    expect(drained).toBe(2);

    const agent = companionRepo.getAgentById(userId, agentId)!;

    // Conversation 2 with small/fast OpenAI model asking broad & cross-lingual questions
    const qViDrink = composer.prepareContext(
      userId,
      agent,
      "Đồ uống tôi thích là gì?",
      {
        conversationId: "conv_2_brand_new",
        requestedProvider: "openai",
        requestedModel: "gpt-4o-mini",
      },
    );
    expect(qViDrink.autonomousCapsule?.compiledText).toContain(
      "trà sữa matcha",
    );

    const qViHobby = composer.prepareContext(
      userId,
      agent,
      "Sở thích của tôi là gì?",
      {
        conversationId: "conv_2_brand_new",
        requestedProvider: "anthropic",
        requestedModel: "claude-3-5-haiku-20241022",
      },
    );
    expect(qViHobby.autonomousCapsule?.compiledText).toContain("đọc sách");

    const qCrossLingual = composer.prepareContext(
      userId,
      agent,
      "What do I like to drink?",
      {
        conversationId: "conv_3_another_new",
        requestedProvider: "gemini",
        requestedModel: "gemini-2.5-flash-lite",
      },
    );
    expect(qCrossLingual.autonomousCapsule?.compiledText).toContain(
      "trà sữa matcha",
    );

    const qBroadRemember = composer.prepareContext(
      userId,
      agent,
      "Bạn nhớ gì về tôi?",
      {
        conversationId: "conv_4_another_new",
      },
    );
    expect(
      qBroadRemember.autonomousCapsule?.selectedClaimIds.length,
    ).toBeGreaterThanOrEqual(2);

    // ToolExecutor.memory_recall sets exhausted:true and includes core fallback so small models never loop
    const tools = companionRepo.listTools(userId);
    const recallTool = tools.find((t) => t.name.includes("Memory Recall"))!;
    const toolRes = await toolExecutor.execute(userId, recallTool.id, {
      toolId: recallTool.id,
      args: { query: "totally unmatched phrase zzz", limit: 5 },
    });
    expect(toolRes.success).toBe(true);
    const payload = toolRes.result as any;
    expect(payload.exhausted).toBe(true);
    expect(payload.memories.length).toBeGreaterThanOrEqual(1);
  });

  it("uses Ephemeral LLM Config Resolver only when regex discards nuanced utterances and never persists secrets in SQLite", async () => {
    const geminiAdapter = new MultiModelCaptureAdapter("gemini");
    const openaiAdapter = new MultiModelCaptureAdapter("openai");

    let llmRouterCalledWithKey: string | null = null;
    const mockGateway: AIRuntimeGateway = {
      name: "ephemeral-llm-mock",
      getHealth: async () => ({
        status: "healthy",
        uptimeSeconds: 1,
        activeRequests: 0,
        queuedRequests: 0,
        maxConcurrentRequests: 16,
      }),
      testProviderConnection: async () => ({
        success: true,
        availableModels: ["gemini-2.5-flash"],
      }),
      executeChatTurn: async (req) => {
        const adapter =
          req.provider === "openai" ? openaiAdapter : geminiAdapter;
        const out = await adapter.generateChatResponse(req.apiKey, {
          model: req.model,
          messages: req.history,
          systemPrompt: req.systemPrompt,
        });
        return {
          requestId: req.requestId,
          model: out.model,
          content: out.content,
          finishReason: "stop",
          usage: out.usage,
          toolExecutions: [],
          pendingConfirmations: [],
          latencyMs: 2,
        };
      },
      routeMemoryTurn: async (req) => {
        if (req.llmConfig) {
          llmRouterCalledWithKey = req.llmConfig.apiKey;
          return {
            type: "memory_route_result",
            requestId: req.requestId || "mr_llm",
            decision: "changeset",
            changeSet: {
              changesetId: "cs_llm_bacxiu",
              userId: req.userId,
              idempotencyKey: `turn:${req.messageId}`,
              claimOps: [
                {
                  operation: "create",
                  topicCanonicalKey: "preference.favorite.drink",
                  topicLabel: "Favorite Drink",
                  domainKind: "preference",
                  subjectSlot: "favorite:drink",
                  statement: "Thích uống bạc xỉu mỗi sáng để tỉnh táo làm việc",
                  provenanceSource: req.provenanceSource,
                  proposedVisibilityScope: "user_global",
                  privacyClassification: "standard",
                  confidence: 0.9,
                  importance: 0.85,
                  salienceScore: 0.85,
                  evidenceExcerpt: "bạc xỉu",
                },
              ],
            },
          };
        }
        return routeMemoryTurnLocal({ ...req, requestId: "mr_local" });
      },
      dispose: async () => {},
    };

    const managed = createManagedServer({
      db,
      providerRouter: new ModelProviderRouter([geminiAdapter, openaiAdapter]),
      runtimeGateway: mockGateway,
      enableMemoryScheduler: false,
    });

    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (managed.server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const loginRes = await (
        await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "crossconv@example.com",
            password: "StrongPass123!@#",
          }),
        })
      ).json();
      const authHeaders = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${loginRes.refreshToken}`,
      };

      const secretApiKey = "AIzaSyEphemeralSecretNeverInJobsTable9876";
      authService.saveSecret(userId, "gemini", secretApiKey);
      authService.saveSecret(userId, "openai", "sk-openai-dummy-1234567890");

      // Nuanced turn in Conv 1 using Gemini (regex alone cannot parse "không có ly bạc xỉu...")
      const chatRes1 = await fetch(`${baseUrl}/api/v1/chat/completions`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          conversationId: "conv_1",
          provider: "gemini",
          model: "gemini-2.5-pro",
          message: "Cứ sáng nào không có ly bạc xỉu là tui làm việc không nổi.",
        }),
      });
      expect(chatRes1.status).toBe(200);

      // Verify payload stored in SQLite contains ZERO API key secrets
      const jobRows = db
        .prepare(
          "SELECT payload_json FROM memory_learning_jobs WHERE user_id = ?",
        )
        .all(userId) as Array<{ payload_json: string }>;
      expect(jobRows.length).toBeGreaterThanOrEqual(1);
      for (const row of jobRows) {
        expect(row.payload_json).not.toContain(secretApiKey);
        expect(row.payload_json).not.toContain("AIzaSy");
      }

      // Creating a new conversation triggers bounded drain + Ephemeral LLM resolver commits claim
      const newConvRes = await fetch(`${baseUrl}/api/v1/conversations`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ title: "Fresh Model Thread" }),
      });
      expect(newConvRes.status).toBe(201);
      const createdConv = (await newConvRes.json()).conversation;
      expect(llmRouterCalledWithKey).toBe(secretApiKey);

      // Immediately switch to OpenAI small model in the new conversation and ask about drinks
      const chatRes2 = await fetch(`${baseUrl}/api/v1/chat/completions`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          conversationId: createdConv.id,
          provider: "openai",
          model: "gpt-4o-mini",
          message: "Đồ uống tôi thích là gì?",
        }),
      });
      expect(chatRes2.status).toBe(200);

      expect(openaiAdapter.captured.length).toBe(1);
      expect(openaiAdapter.captured[0]!.systemPrompt).toContain("bạc xỉu");
    } finally {
      await managed.dispose();
    }
  });
});
