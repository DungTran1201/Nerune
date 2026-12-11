import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useAppStore } from "@vrm/app-core";
import {
  SOLARIS_ALL_TOOL_DEFINITIONS,
  SOLARIS_CATEGORY_DEFINITIONS,
} from "@vrm/shared";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import {
  ToolExecutor,
  toToolJsonSchema,
} from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { AgentRuntimeResolverService } from "../electron/server/services/agent-runtime-resolver.service.js";
import { createServer } from "../electron/server/server.js";
import { IngestGrantRegistry } from "../electron/main/ingest-grant-registry.js";
import { ToolDefinitionRegistry } from "../electron/server/tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "../electron/server/tool-library/infrastructure/tool-library-repository.js";
import { ToolConfigurationService } from "../electron/server/tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "../electron/server/tool-library/application/tool-test.service.js";
import { AgentSolarisBridgeService } from "../electron/server/tool-library/application/agent-solaris-bridge.service.js";
import { SolarisDirectoryGrantRegistry } from "../electron/server/tool-library/security/directory-grant-service.js";
import {
  adaptF13SolarisToolToGalaxy,
  buildLiveAgentBundle,
} from "../src/workspace/galaxy/application/agent-resource-mapper.js";
import { loadAgentGalaxy } from "../src/workspace/galaxy/application/galaxy-fixture-loader.js";
import StarSystemWorkbench from "../src/workspace/components/galaxy/StarSystemWorkbench.vue";
import ToolInspector from "../src/workspace/components/galaxy/ToolInspector.vue";

describe("SOLARIS System, Filesystem & Memory Tools + Agent-F13 Bridge (ADR-0020 & ADR-0021)", () => {
  enableAutoUnmount(afterEach);

  let db: DatabaseSync;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let grantRegistry: SolarisDirectoryGrantRegistry;
  let ingestRegistry: IngestGrantRegistry;
  let registry: ToolDefinitionRegistry;
  let libraryRepo: ToolLibraryRepository;
  let configService: ToolConfigurationService;
  let testService: ToolTestService;
  let solarisBridge: AgentSolarisBridgeService;
  let composer: ContextComposerService;
  let resolver: AgentRuntimeResolverService;
  let userAId: string;
  let userBId: string;
  let tokenA: string;
  let csrfA: string;
  let tokenB: string;
  let csrfB: string;
  let tempDir: string;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nerune-solaris-mem-"));
    fs.writeFileSync(
      path.join(tempDir, "notes.md"),
      "# Project Nerune\n\nSolaris integrates desktop tools safely with directory grants.\n",
      "utf8",
    );

    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);

    authService = new AuthService(db);
    const regA = await authService.register(
      "alice@nerune.local",
      "StrongPassword!123",
      "Alice",
    );
    const regB = await authService.register(
      "bob@nerune.local",
      "StrongPassword!123",
      "Bob",
    );
    userAId = regA.user.id;
    userBId = regB.user.id;
    tokenA = regA.sessionToken;
    csrfA = regA.csrfToken;
    tokenB = regB.sessionToken;
    csrfB = regB.csrfToken;

    companionRepo = new CompanionRepository(db);
    companionRepo.seedDefaultCompanionData(userAId);
    companionRepo.seedDefaultCompanionData(userBId);

    ingestRegistry = new IngestGrantRegistry({ maxTextFileBytes: 1024 * 1024 });
    companionRepo.autonomousMemory.setIngestGrantReader(ingestRegistry);

    grantRegistry = new SolarisDirectoryGrantRegistry();
    registry = new ToolDefinitionRegistry();
    libraryRepo = new ToolLibraryRepository(db);
    configService = new ToolConfigurationService(registry, libraryRepo);
    testService = new ToolTestService(
      registry,
      configService,
      libraryRepo,
      grantRegistry,
      companionRepo.autonomousMemory,
    );
    toolExecutor = new ToolExecutor(companionRepo);
    solarisBridge = new AgentSolarisBridgeService(
      companionRepo,
      libraryRepo,
      registry,
      testService,
      grantRegistry,
      companionRepo.autonomousMemory,
    );
    composer = new ContextComposerService(
      companionRepo,
      toolExecutor,
      undefined,
      solarisBridge,
    );
    resolver = new AgentRuntimeResolverService(
      companionRepo,
      toolExecutor,
      composer,
      authService,
      undefined,
      solarisBridge,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    try {
      db.close();
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it("registers Solaris tools across system, filesystem, memory, internet, and browser with full schemas and presets", () => {
    expect(SOLARIS_CATEGORY_DEFINITIONS.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        "system",
        "filesystem",
        "memory",
        "internet",
        "browser",
      ]),
    );
    expect(SOLARIS_ALL_TOOL_DEFINITIONS.length).toBeGreaterThanOrEqual(24);

    for (const def of registry.listTools()) {
      expect(def.availability).toBe("available");
      expect(def.inputSchema.length).toBeGreaterThan(0);
      expect(def.outputSchema.length).toBeGreaterThan(0);
      expect(def.configSchema.length).toBeGreaterThan(0);
      expect(def.presets.length).toBeGreaterThan(0);
      expect(registry.getRegistration(def.id)?.handler).toBeTypeOf("function");
    }
  });

  it("executes memory_hybrid_search and memory_topic_explorer via AutonomousMemoryEngine with visibility and policy boundaries", async () => {
    const eng = companionRepo.autonomousMemory;
    const agentA = companionRepo.listAgents(userAId)[0]!;
    const agentB = companionRepo.createAgent(userAId, {
      name: "Nova",
      role: "Researcher",
    });

    const topic = eng.topicClaimRepo.upsertTopic({
      userId: userAId,
      canonicalKey: "solaris_architecture",
      label: "Solaris Architecture",
      domainKind: "fact",
    });

    const publicClaim = eng.topicClaimRepo.insertClaim({
      userId: userAId,
      topicId: topic.id,
      learnedByAgentId: agentA.id,
      statement: "Solaris enforces Directory Grant containment on local reads",
      normalizedHash: crypto.randomUUID(),
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "user_global",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.9,
      salienceScore: 0.88,
      validFrom: new Date().toISOString(),
      subjectSlot: null,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });
    eng.topicClaimRepo.upsertFtsEntry({
      claimId: publicClaim.id,
      userId: userAId,
      statement: publicClaim.statement,
      topicLabel: topic.label,
    });

    eng.topicClaimRepo.insertClaim({
      userId: userAId,
      topicId: topic.id,
      learnedByAgentId: agentB.id,
      statement: "Nova private agent memory about secret alpha",
      normalizedHash: crypto.randomUUID(),
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "agent_scoped",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.9,
      salienceScore: 0.9,
      validFrom: new Date().toISOString(),
      subjectSlot: null,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });

    eng.topicClaimRepo.insertClaim({
      userId: userAId,
      topicId: topic.id,
      learnedByAgentId: agentA.id,
      statement: "User private restricted vault note sk-secret-123456789012",
      normalizedHash: crypto.randomUUID(),
      provenanceSource: "user_direct",
      trustState: "corroborated",
      lifecycleState: "active",
      visibilityScope: "user_private",
      privacyClassification: "standard",
      confidence: 0.95,
      importance: 0.9,
      salienceScore: 0.9,
      validFrom: new Date().toISOString(),
      subjectSlot: null,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });

    solarisBridge.bindTool(userAId, agentA.id, {
      toolId: "memory_hybrid_search",
    });
    solarisBridge.bindTool(userAId, agentA.id, {
      toolId: "memory_topic_explorer",
    });

    const searchRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "memory_hybrid_search",
      { query: "Solaris Directory Grant", topK: 5 },
    );
    expect(searchRes.success).toBe(true);
    const searchOut = searchRes.result as any;
    expect(searchOut.blockedByPolicy).toBe(false);
    expect(searchOut.claims.some((c: any) => c.id === publicClaim.id)).toBe(
      true,
    );
    expect(
      searchOut.claims.some((c: any) => c.statement.includes("sk-secret")),
    ).toBe(false);
    expect(
      searchOut.claims.some((c: any) =>
        c.statement.includes("Nova private agent memory"),
      ),
    ).toBe(false);

    const claimsRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "memory_topic_explorer",
      { mode: "claims", topicId: topic.id, limit: 20 },
    );
    expect(claimsRes.success).toBe(true);
    const exploredClaims = (claimsRes.result as any).claims as any[];
    expect(exploredClaims.map((c) => c.id)).toEqual([publicClaim.id]);

    const detailRes = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "memory_topic_explorer",
      { mode: "claim_detail", claimId: publicClaim.id },
    );
    expect(detailRes.success).toBe(true);
    expect((detailRes.result as any).topics[0].id).toBe(topic.id);

    // Disable global memory usage -> tool retrieval reflects blockedByPolicy
    eng.policyService.updateGlobalProfile(userAId, {
      globalMemoryUsageEnabled: false,
    });
    const blockedSearch = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "memory_hybrid_search",
      { query: "Solaris" },
    );
    expect(blockedSearch.success).toBe(true);
    expect((blockedSearch.result as any).blockedByPolicy).toBe(true);
    expect((blockedSearch.result as any).claims).toHaveLength(0);

    const blockedExplore = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "memory_topic_explorer",
      { mode: "topics" },
    );
    expect(blockedExplore.success).toBe(false);
    expect(blockedExplore.error?.code).toBe("permission_denied");
  });

  it("enforces confirmation gates for knowledge ingestion mutations and memory governance actions", async () => {
    const agent = companionRepo.listAgents(userAId)[0]!;
    const eng = companionRepo.autonomousMemory;

    solarisBridge.bindTool(userAId, agent.id, {
      toolId: "knowledge_ingest_preview",
    });
    solarisBridge.bindTool(userAId, agent.id, {
      toolId: "knowledge_ingest_manage",
    });
    solarisBridge.bindTool(userAId, agent.id, {
      toolId: "knowledge_sources_governance",
    });

    const ingestGrant = ingestRegistry.createGrantFromDirectory(tempDir);

    const previewRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_ingest_preview",
      { grantId: ingestGrant.grantId },
    );
    expect(previewRes.success).toBe(true);
    expect((previewRes.result as any).readyCount).toBe(1);

    // Read-only action works without confirmation
    const listBatchesRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_ingest_manage",
      { action: "list_batches" },
    );
    expect(listBatchesRes.success).toBe(true);

    // Mutation MUST reject without confirmation
    const unconfirmedStart = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_ingest_manage",
      {
        action: "start_batch",
        grantId: ingestGrant.grantId,
        visibilityScope: "agent_scoped",
      },
      { confirmed: false },
    );
    expect(unconfirmedStart.success).toBe(false);
    expect(unconfirmedStart.error?.code).toBe("confirmation_required");

    // Governance: create a claim and test unconfirmed vs confirmed soft_forget & restore
    const topic = eng.topicClaimRepo.upsertTopic({
      userId: userAId,
      canonicalKey: "notes_fact",
      label: "Notes Fact",
      domainKind: "fact",
    });
    const claim = eng.topicClaimRepo.insertClaim({
      userId: userAId,
      topicId: topic.id,
      learnedByAgentId: agent.id,
      statement: "User prefers concise verification summaries",
      normalizedHash: crypto.randomUUID(),
      provenanceSource: "user_direct",
      trustState: "unverified",
      lifecycleState: "active",
      visibilityScope: "agent_scoped",
      privacyClassification: "standard",
      confidence: 0.7,
      importance: 0.7,
      salienceScore: 0.7,
      validFrom: new Date().toISOString(),
      subjectSlot: null,
      validUntil: null,
      purgeAfterAt: null,
      legacyNeuronId: null,
      legacyMemoryId: null,
    });

    const unconfirmedCorroborate = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_sources_governance",
      { action: "corroborate_claim", claimId: claim.id },
      { confirmed: false },
    );
    expect(unconfirmedCorroborate.success).toBe(false);
    expect(unconfirmedCorroborate.error?.code).toBe("confirmation_required");

    const confirmedCorroborate = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_sources_governance",
      {
        action: "corroborate_claim",
        claimId: claim.id,
        note: "Verified in Agent Galaxy",
      },
      { confirmed: true },
    );
    expect(confirmedCorroborate.success).toBe(true);
    expect((confirmedCorroborate.result as any).claim.trustState).toBe(
      "corroborated",
    );

    const forgetRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_sources_governance",
      { action: "soft_forget_claim", claimId: claim.id },
      { confirmed: true },
    );
    expect(forgetRes.success).toBe(true);
    expect((forgetRes.result as any).claim.lifecycleState).toBe(
      "soft_forgotten",
    );

    const restoreRes = await solarisBridge.executeForAgent(
      userAId,
      agent.id,
      "knowledge_sources_governance",
      { action: "restore_claim", claimId: claim.id },
      { confirmed: true },
    );
    expect(restoreRes.success).toBe(true);
    expect((restoreRes.result as any).claim.lifecycleState).toBe("active");
  });

  it("enforces per-agent F13 bridge isolation, anti-spoofing, ADR-0020 F08 separation, and ContextComposer resolution", async () => {
    const agentA = companionRepo.listAgents(userAId)[0]!;
    const agentB = companionRepo.createAgent(userAId, {
      name: "Sentinel",
      role: "Security Analyst",
    });

    const dirGrant = grantRegistry.grantDirectory(tempDir).grant!;

    // Bind file_reader + system_info to Agent A only (confirmationPolicy=always on system_info)
    solarisBridge.bindTool(userAId, agentA.id, { toolId: "file_reader" });
    solarisBridge.bindTool(userAId, agentA.id, {
      toolId: "system_info",
      confirmationPolicy: "always",
    });

    // F08 ToolExecutor MUST NOT recognize or execute F13 tools (ADR-0020)
    const f08BypassAttempt = await toolExecutor.execute(
      userAId,
      "file_reader",
      {
        toolId: "file_reader",
        agentId: agentA.id,
        args: { grantId: dirGrant.grantId, relativePath: "notes.md" },
      },
      { requireAgentBinding: true },
    );
    expect(f08BypassAttempt.success).toBe(false);
    expect(f08BypassAttempt.error?.code).toBe("unknown_tool");

    // Agent B MUST be denied tool_not_bound
    const agentBAttempt = await solarisBridge.executeForAgent(
      userAId,
      agentB.id,
      "file_reader",
      { grantId: dirGrant.grantId, relativePath: "notes.md" },
    );
    expect(agentBAttempt.success).toBe(false);
    expect(agentBAttempt.error?.code).toBe("tool_not_bound");

    // Agent A succeeds reading inside authorized grant
    const agentARead = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "file_reader",
      { grantId: dirGrant.grantId, relativePath: "notes.md" },
    );
    expect(agentARead.success).toBe(true);
    expect((agentARead.result as any).content).toContain("Solaris integrates");

    // confirmationPolicy === "always" enforces confirmation even on read-only system_info
    const sysUnconfirmed = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "system_info",
      { section: "os" },
      { confirmed: false },
    );
    expect(sysUnconfirmed.success).toBe(false);
    expect(sysUnconfirmed.error?.code).toBe("confirmation_required");

    const sysConfirmed = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "system_info",
      { section: "os" },
      { confirmed: true },
    );
    expect(sysConfirmed.success).toBe(true);

    // Anti-spoofing: conversation bound to Agent B blocks Agent A execution
    const convB = companionRepo.createConversation(userAId, {
      agentId: agentB.id,
      title: "Sentinel Session",
    });
    const spoofed = await solarisBridge.executeForAgent(
      userAId,
      agentA.id,
      "file_reader",
      { grantId: dirGrant.grantId, relativePath: "notes.md" },
      { conversationId: convB.id },
    );
    expect(spoofed.success).toBe(false);
    expect(spoofed.error?.code).toBe("permission_denied");

    // Effective Configuration + ContextComposer reflect per-agent F13 bridge tools accurately
    solarisBridge.bindTool(userAId, agentA.id, { toolId: "file_search" });
    const configA = resolver.resolveEffectiveConfiguration(userAId, agentA.id);
    const configB = resolver.resolveEffectiveConfiguration(userAId, agentB.id);
    expect(configA.allowedTools.some((t) => t.id === "file_reader")).toBe(true);
    expect(configB.allowedTools.some((t) => t.id === "file_reader")).toBe(
      false,
    );

    // Array parameters (e.g. file_search.extensions) MUST include `items` for Gemini function_declarations
    const fileSearchTool = configA.allowedTools.find(
      (t) => t.id === "file_search",
    )!;
    expect(fileSearchTool.parameters.extensions?.type).toBe("array");
    expect(fileSearchTool.parameters.extensions?.items?.type).toBe("string");
    const geminiJsonSchema = toToolJsonSchema(fileSearchTool.parameters, {
      includeDefault: false,
    });
    expect(
      (geminiJsonSchema.properties.extensions as Record<string, unknown>).items,
    ).toEqual({
      type: "string",
      description: "Extension",
    });
    expect(
      (geminiJsonSchema.properties.extensions as Record<string, unknown>)
        .default,
    ).toBeUndefined();

    // Disable file_reader for Agent A -> moves to ineligibleTools
    solarisBridge.updateBinding(userAId, agentA.id, "file_reader", {
      enabled: false,
    });
    const configAAfterDisable = resolver.resolveEffectiveConfiguration(
      userAId,
      agentA.id,
    );
    expect(
      configAAfterDisable.allowedTools.some((t) => t.id === "file_reader"),
    ).toBe(false);
    expect(
      configAAfterDisable.ineligibleTools.some(
        (i) =>
          i.tool.id === "file_reader" && i.reasonCode === "binding_disabled",
      ),
    ).toBe(true);
  });

  it("enforces HTTP agent binding routes, CSRF, and cross-tenant isolation end-to-end", async () => {
    const server = createServer({
      db,
      toolLibraryGrantReader: grantRegistry,
      ingestGrantReader: ingestRegistry,
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const agentA = companionRepo.listAgents(userAId)[0]!;

    try {
      // Cross-tenant attempt by User B on User A's agent fails
      const crossBind = await fetch(
        `${baseUrl}/api/v1/tool-library/agents/${agentA.id}/bindings`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenB}`,
            "X-CSRF-Token": csrfB,
          },
          body: JSON.stringify({ toolId: "system_info" }),
        },
      );
      expect(crossBind.status).toBe(404);

      // User A binds system_info cleanly
      const bindRes = await fetch(
        `${baseUrl}/api/v1/tool-library/agents/${agentA.id}/bindings`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
          body: JSON.stringify({ toolId: "system_info", enabled: true }),
        },
      );
      expect(bindRes.status).toBe(200);
      const bindJson = (await bindRes.json()) as any;
      expect(bindJson.binding.solarisToolId).toBe("system_info");

      // Execute via agent bridge endpoint
      const execRes = await fetch(
        `${baseUrl}/api/v1/tool-library/agents/${agentA.id}/execute`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
          body: JSON.stringify({
            toolId: "system_info",
            args: { section: "os" },
          }),
        },
      );
      expect(execRes.status).toBe(200);
      const execJson = (await execRes.json()) as any;
      expect(execJson.success).toBe(true);
      expect(execJson.toolId).toBe("system_info");

      // Unbind and confirm shared catalog remains intact
      const delRes = await fetch(
        `${baseUrl}/api/v1/tool-library/agents/${agentA.id}/bindings/system_info`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
        },
      );
      expect(delRes.status).toBe(200);

      const postExec = await fetch(
        `${baseUrl}/api/v1/tool-library/agents/${agentA.id}/execute`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
          body: JSON.stringify({
            toolId: "system_info",
            args: { section: "os" },
          }),
        },
      );
      expect(postExec.status).toBe(403);
      expect(((await postExec.json()) as any).error.code).toBe(
        "tool_not_bound",
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("projects bound F13 Solaris tools onto System, Filesystem, and Memory & Knowledge Planets and renders Authorized F13 UI", async () => {
    const store = useAppStore();
    store.state.isAuthenticated = true;
    const agent = store.state.agents[0]!;
    const now = new Date().toISOString();

    const unboundSolaris = adaptF13SolarisToolToGalaxy(
      SOLARIS_ALL_TOOL_DEFINITIONS.find(
        (t) => t.id === "memory_hybrid_search",
      )!,
      agent,
    );
    expect(unboundSolaris.agentAuthorized).toBe(false);

    store.state.agentSolarisBindings = [
      {
        id: "asb_sys",
        userId: userAId,
        agentId: agent.id,
        solarisToolId: "system_info",
        enabled: true,
        permissionScope: "read-only",
        confirmationPolicy: "inherit",
        priority: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "asb_fs",
        userId: userAId,
        agentId: agent.id,
        solarisToolId: "file_reader",
        enabled: true,
        permissionScope: "read-only",
        confirmationPolicy: "inherit",
        priority: 2,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "asb_mem",
        userId: userAId,
        agentId: agent.id,
        solarisToolId: "memory_hybrid_search",
        enabled: true,
        permissionScope: "read-only",
        confirmationPolicy: "inherit",
        priority: 3,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const bundle = buildLiveAgentBundle({
      agent,
      skills: store.state.skills,
      rules: store.state.rules,
      tools: store.state.tools,
      solarisTools: store.state.solarisTools,
      solarisBindings: store.state.agentSolarisBindings,
    });
    expect(
      bundle.tools.some((t) => t.id === "file_reader" && t.agentAuthorized),
    ).toBe(true);
    expect(
      bundle.tools.some(
        (t) => t.id === "memory_hybrid_search" && t.agentAuthorized,
      ),
    ).toBe(true);

    const galaxy = loadAgentGalaxy({
      liveAgents: [agent],
      liveSkills: store.state.skills,
      liveRules: store.state.rules,
      liveTools: store.state.tools,
      solarisCatalogTools: store.state.solarisTools,
      solarisBindings: store.state.agentSolarisBindings,
    });
    const sys = galaxy.systems[0]!;
    const planetCategories = sys.planets.map((p) => p.category);
    expect(planetCategories).toContain("System");
    expect(planetCategories).toContain("Filesystem");
    expect(planetCategories).toContain("Memory & Knowledge");

    const memPlanet = sys.planets.find(
      (p) => p.category === "Memory & Knowledge",
    )!;
    const memSat = memPlanet.tools[0]!;
    expect(memSat.tool.id).toBe("memory_hybrid_search");
    expect(memSat.tool.agentAuthorized).toBe(true);

    const workbench = mount(StarSystemWorkbench, {
      props: {
        system: sys,
        initialTab: "tools",
      },
    });
    expect(workbench.text()).toContain("Memory & Knowledge");
    expect(workbench.text()).toContain("Hybrid Memory Search");
    expect(workbench.text()).toContain("SOLARIS F13");

    const inspector = mount(ToolInspector, {
      props: {
        satellite: memSat,
        planetName: memPlanet.name,
        agentId: agent.id,
      },
    });
    await inspector.find("#tool-expand-btn").trigger("click");
    expect(inspector.text()).toContain("Authorized F13 Solaris Execution");
    expect(inspector.text()).toContain("Run Authorized F13 Tool");
  });
});
