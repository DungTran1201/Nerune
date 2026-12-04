import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  type ModelProviderAdapter,
  ModelProviderRouter,
} from "../electron/server/provider-adapters.js";
import {
  createManagedServer,
  type ServerRuntimeHandle,
} from "../electron/server/server.js";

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

describe("AMEM-09 Cutover: End-to-End Autonomous Memory, Cross-Provider Capsule & Legacy Freeze", () => {
  let db: DatabaseSync;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let openaiAdapter: CapturingProviderAdapter;
  let anthropicAdapter: CapturingProviderAdapter;
  let managed: ServerRuntimeHandle;
  let baseUrl: string;
  let tokenA: string;
  let csrfA: string;
  let tokenB: string;
  let userAId: string;

  beforeEach(async () => {
    db = new DatabaseSync(":memory:");
    initSchema(db);
    authService = new AuthService(db);

    openaiAdapter = new CapturingProviderAdapter("openai", "gpt-4o");
    anthropicAdapter = new CapturingProviderAdapter(
      "anthropic",
      "claude-3-5-sonnet-20241022",
    );
    const router = new ModelProviderRouter([openaiAdapter, anthropicAdapter]);

    managed = createManagedServer({
      db,
      corsOrigins: ["http://localhost:5173"],
      providerRouter: router,
    });
    companionRepo = managed.companionRepo;
    await new Promise<void>((resolve) =>
      managed.server.listen(0, "127.0.0.1", () => resolve()),
    );
    baseUrl = `http://127.0.0.1:${(managed.server.address() as any).port}`;

    const regA = await authService.register(
      "usera.amem09@example.com",
      "ValidPass123!@#",
      "Minh",
    );
    userAId = regA.user.id;
    await authService.register(
      "userb.amem09@example.com",
      "ValidPass123!@#",
      "Other",
    );

    const loginA = await (
      await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "usera.amem09@example.com",
          password: "ValidPass123!@#",
        }),
      })
    ).json();
    tokenA = loginA.refreshToken;
    csrfA = loginA.csrfToken;

    const loginB = await (
      await fetch(`${baseUrl}/api/v1/auth/desktop-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "userb.amem09@example.com",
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
    await managed.dispose();
    db.close();
  });

  it("learns asynchronously post-turn, serves Observatory API, freezes legacy endpoints (410), and carries MemoryCapsule OpenAI -> Anthropic", async () => {
    // 1. Legacy direct CRUD routes are permanently frozen (410 Gone)
    const legacyRes = await fetch(`${baseUrl}/api/v1/memory-graph/neurons`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({ content: "Direct mutation attempt" }),
    });
    expect(legacyRes.status).toBe(410);
    expect((await legacyRes.json()).error).toBe("MEM_DIRECT_CRUD_DISABLED");

    // 2. Turn 1 (OpenAI): User shares identity, preference, and programming goal
    const turn1 = await fetch(`${baseUrl}/api/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        message:
          "My name is Minh. My favorite drink is salted caramel cold brew. My goal is to learn Rust this winter.",
      }),
    });
    expect(turn1.status).toBe(200);

    // Drain background learning scheduler queued post-turn
    const processed =
      await companionRepo.autonomousMemory.scheduler.drainOnce();
    expect(processed).toBeGreaterThanOrEqual(1);

    // 3. Inspect Read-Only Observatory Topics & Claims + Graph
    const topicsRes = await fetch(`${baseUrl}/api/v1/memory/topics`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(topicsRes.status).toBe(200);
    const topicsBody = await topicsRes.json();
    const allClaims = topicsBody.topics.flatMap((t: any) => t.claims);
    expect(allClaims.length).toBe(3);

    const graphRes = await fetch(`${baseUrl}/api/v1/memory/graph`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(graphRes.status).toBe(200);
    const graphBody = await graphRes.json();
    expect(graphBody.claims.length).toBe(3);
    expect(graphBody.synapses.length).toBeGreaterThanOrEqual(2);

    const rustClaim = allClaims.find((c: any) =>
      c.statement.includes("learn Rust"),
    );
    expect(rustClaim).toBeDefined();

    // User B sees zero claims from User A
    const topicsB = await (
      await fetch(`${baseUrl}/api/v1/memory/topics`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      })
    ).json();
    expect(topicsB.topics).toEqual([]);

    // 4. Turn 2: New conversation on Anthropic Claude reuses the MemoryCapsule!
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
    expect(anthropicAdapter.lastSystemPrompt).toContain("learn Rust");

    // 5. Governance Feedback (Corroborate) via Observatory Endpoint (requires X-CSRF-Token)
    const fbRes = await fetch(
      `${baseUrl}/api/v1/memory/claims/${rustClaim.id}/feedback`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
          "X-CSRF-Token": csrfA,
        },
        body: JSON.stringify({
          action: "corroborate",
          note: "User verified goal",
        }),
      },
    );
    expect(fbRes.status).toBe(200);
    const fbBody = await fbRes.json();
    expect(fbBody.claim.trustState).toBe("corroborated");
  });

  it("expands 2-hop Claim Synapses, enforces budget, and excludes user_private & restricted claims from recall", async () => {
    const engine = companionRepo.autonomousMemory;

    const c1 = engine.integration.integrateChangeSet(userAId, {
      changesetId: "cs_sakura_1",
      userId: userAId,
      idempotencyKey: "sakura_1",
      claimOps: [
        {
          operation: "create",
          topicCanonicalKey: "goal.sakura",
          topicLabel: "Project Sakura",
          domainKind: "goal",
          statement: "Working on Project Sakura desktop avatar renderer",
          provenanceSource: "user_direct",
          proposedVisibilityScope: "user_global",
          privacyClassification: "standard",
          confidence: 0.92,
          importance: 0.9,
          salienceScore: 0.9,
          evidenceExcerpt: "Working on Project Sakura desktop avatar renderer",
        },
        {
          operation: "create",
          topicCanonicalKey: "constraint.gpu",
          topicLabel: "GPU Performance",
          domainKind: "constraint",
          statement: "Target 60 FPS frame budget on integrated Windows GPUs",
          provenanceSource: "user_direct",
          proposedVisibilityScope: "user_global",
          privacyClassification: "standard",
          confidence: 0.9,
          importance: 0.85,
          salienceScore: 0.85,
          evidenceExcerpt:
            "Target 60 FPS frame budget on integrated Windows GPUs",
        },
        {
          operation: "create",
          topicCanonicalKey: "private.medical",
          topicLabel: "Private Medical",
          domainKind: "fact",
          statement: "Private medical note regarding Sakura clinic visit",
          provenanceSource: "user_direct",
          proposedVisibilityScope: "user_global",
          privacyClassification: "restricted",
          confidence: 0.95,
          importance: 0.9,
          salienceScore: 0.9,
          evidenceExcerpt: "Private medical note regarding Sakura clinic visit",
        },
      ],
    });

    const goalClaim = c1.claims.find((c) =>
      c.statement.includes("Project Sakura"),
    )!;
    const gpuClaim = c1.claims.find((c) => c.statement.includes("60 FPS"))!;

    engine.synRepo.upsertSynapse({
      userId: userAId,
      sourceClaimId: goalClaim.id,
      targetClaimId: gpuClaim.id,
      relType: "depends_on",
      weight: 0.94,
    });

    const capsule = engine.retrieval.retrieve(
      userAId,
      "Tell me about Project Sakura",
      { topK: 5, maxChars: 900 },
    );

    expect(capsule.selectedClaimIds).toContain(goalClaim.id);
    expect(capsule.selectedClaimIds).toContain(gpuClaim.id);
    expect(capsule.compiledText).not.toContain("Private medical note");
    expect(capsule.charCount).toBeLessThanOrEqual(900);

    const gpuScore = capsule.scoredClaims.find(
      (s) => s.claim.id === gpuClaim.id,
    )!;
    expect(gpuScore.scoreBreakdown.graphScore).toBeGreaterThan(0);
    expect(gpuScore.scoreBreakdown.explanation).toContain("graph(");
  });
});
