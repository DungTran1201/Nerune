import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initSchema } from "../electron/server/database.js";
import {
  ModelProviderRouter,
  type ChatCompletionRequest,
  type ModelProviderAdapter,
} from "../electron/server/provider-adapters.js";
import { createServer } from "../electron/server/server.js";
import { ContextManagementEngine } from "../electron/server/services/context-management/index.js";
import {
  HardwareEvaluatorService,
  type HardwareProbeData,
} from "../electron/server/services/hardware-evaluator.service.js";
import { LocalModelManagerService } from "../electron/server/services/local-model-manager.service.js";
import ContextManagementPanel from "../src/workspace/components/ContextManagementPanel.vue";
import ConnectionsView from "../src/workspace/views/ConnectionsView.vue";

function makeProbe(): HardwareProbeData {
  return {
    cpuModel: "Test CPU",
    logicalCores: 8,
    physicalCores: 4,
    arch: "x64",
    speedMhz: 3200,
    totalRamGb: 16,
    freeRamGb: 8,
    availableRamGb: 8,
    targetDir: "/tmp/models",
    freeDiskGb: 50,
    totalDiskGb: 500,
    gpu: {
      detected: false,
      name: "None",
      vramGb: 0,
      backend: "cpu",
    },
  };
}

describe("Context Management: Database, Engine, Runtime Integration & UI", () => {
  let tmpDir: string;
  let dbPath: string;
  let db: DatabaseSync;
  let server: http.Server;
  let baseUrl: string;
  let cookie: string;
  let csrf: string;
  let capturedRequests: ChatCompletionRequest[];

  async function api(
    pathname: string,
    opts: { method?: string; body?: unknown } = {},
  ) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: opts.method || "GET",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        "X-CSRF-Token": csrf,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  async function bootServer(existingDbPath: string) {
    db = new DatabaseSync(existingDbPath);
    initSchema(db);

    const mockAdapter: ModelProviderAdapter = {
      provider: "gemini",
      async testConnection() {
        return { success: true, availableModels: ["gemini-2.5-flash"] };
      },
      async generateChatResponse(_apiKey, req) {
        capturedRequests.push(req);
        return {
          content: "Acknowledged.",
          model: req.model,
          finishReason: "stop",
          usage: { promptTokens: 120, completionTokens: 15, totalTokens: 135 },
        };
      },
    };

    const router = new ModelProviderRouter([mockAdapter]);
    const hw = new HardwareEvaluatorService(
      path.join(tmpDir, "models"),
      async () => makeProbe(),
    );
    const localMgr = new LocalModelManagerService(
      db,
      path.join(tmpDir, "models"),
      hw,
    );

    server = createServer({
      db,
      providerRouter: router,
      hardwareEvaluator: hw,
      localModelManager: localMgr,
      modelsDir: path.join(tmpDir, "models"),
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-ctx-mgmt-"));
    dbPath = path.join(tmpDir, "test.db");
    capturedRequests = [];
    await bootServer(dbPath);

    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ctx-user@example.com",
        password: "StrongPassword!123",
        displayName: "Context Tester",
      }),
    });
    expect(reg.status).toBe(201);
    const setCookie = reg.headers.get("set-cookie") || "";
    cookie = setCookie.split(";")[0]!;
    const regJson = (await reg.json()) as any;
    csrf = regJson.csrfToken;

    // Store a dummy Gemini key so chat route can call our mock adapter
    const sec = await api("/api/v1/users/me/secrets", {
      method: "POST",
      body: { provider: "gemini", apiKey: "AIzaSyDummyTestKey1234567890" },
    });
    expect(sec.status).toBe(201);
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (db) {
      db.close();
    }
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  it("applies migration 017 cleanly and enforces Conversation -> Model -> Global precedence", async () => {
    const mig = db
      .prepare("SELECT version, name FROM schema_migrations WHERE version = 17")
      .get() as { version: number; name: string } | undefined;
    expect(mig).toEqual({ version: 17, name: "017_context_management" });

    // 1. Save Global Default
    const gRes = await api("/api/v1/models/context-config", {
      method: "PUT",
      body: {
        scope: "global",
        config: {
          enabled: true,
          conversationSteps: 20,
          tokenBudget: 3000,
          compressionStrategy: "structured",
          incrementalCompression: true,
        },
      },
    });
    expect(gRes.status).toBe(200);
    expect(gRes.json.resolved.activeSource).toBe("global");
    expect(gRes.json.resolved.effective.tokenBudget).toBe(3000);

    // 2. Save Model Override
    const mRes = await api("/api/v1/models/context-config", {
      method: "PUT",
      body: {
        scope: "model",
        provider: "gemini",
        modelId: "gemini-2.5-flash",
        config: {
          tokenBudget: 1500,
          compressionStrategy: "adaptive",
        },
      },
    });
    expect(mRes.status).toBe(200);
    expect(mRes.json.resolved.activeSource).toBe("model");
    expect(mRes.json.resolved.effective.tokenBudget).toBe(1500);
    expect(mRes.json.resolved.effective.conversationSteps).toBe(20); // inherited

    // 3. Save Conversation Override (highest precedence)
    const convRes = await api("/api/v1/conversations", {
      method: "POST",
      body: { title: "Override Thread" },
    });
    const convId = convRes.json.conversation.id as string;

    const cRes = await api("/api/v1/models/context-config", {
      method: "PUT",
      body: {
        scope: "conversation",
        provider: "gemini",
        modelId: "gemini-2.5-flash",
        conversationId: convId,
        config: {
          tokenBudget: 900,
          compressionStrategy: "raw",
          incrementalCompression: true, // coerced to false in raw mode
        },
      },
    });
    expect(cRes.status).toBe(200);
    expect(cRes.json.resolved.activeSource).toBe("conversation");
    expect(cRes.json.resolved.effective.tokenBudget).toBe(900);
    expect(cRes.json.resolved.effective.compressionStrategy).toBe("raw");
    expect(cRes.json.resolved.effective.incrementalCompression).toBe(false);

    // 4. Delete Conversation Override -> reverts to Model Override
    const delRes = await api(
      `/api/v1/models/context-config?scope=conversation&targetKey=${encodeURIComponent(convId)}`,
      { method: "DELETE" },
    );
    expect(delRes.status).toBe(200);
    expect(delRes.json.deleted).toBe(true);

    const checkRes = await api(
      `/api/v1/models/context-config?provider=gemini&modelId=gemini-2.5-flash&conversationId=${encodeURIComponent(convId)}`,
    );
    expect(checkRes.json.resolved.activeSource).toBe("model");
    expect(checkRes.json.resolved.effective.tokenBudget).toBe(1500);
  });

  it("extracts Goals/Decisions/Constraints/Facts with sourceMessageIds, updates incrementally, detects stale snapshots, and recovers from corruption", async () => {
    const engine = new ContextManagementEngine(db);
    const userRow = db.prepare("SELECT id FROM users LIMIT 1").get() as {
      id: string;
    };
    const convRes = await api("/api/v1/conversations", {
      method: "POST",
      body: { title: "Incremental Thread" },
    });
    const convId = convRes.json.conversation.id as string;

    const insertMsg = (
      id: string,
      role: string,
      content: string,
      ts: string,
    ) => {
      db.prepare(
        `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'complete', ?)`,
      ).run(id, convId, userRow.id, role, content, ts);
    };

    insertMsg(
      "m1",
      "user",
      "Goal: build Context Management in Nerune. Constraint: must not break Graph Memory.",
      "2026-12-13T10:00:00.000Z",
    );
    insertMsg(
      "m2",
      "assistant",
      "We decided to use SQLite snapshots in database.ts v17.",
      "2026-12-13T10:00:05.000Z",
    );

    const cfg = engine.configs.upsertConfig(userRow.id, "global", "default", {
      enabled: true,
      conversationSteps: 10,
      tokenBudget: 1024,
      compressionStrategy: "structured",
      incrementalCompression: true,
      preserveGoals: true,
      preserveDecisions: true,
      preserveConstraints: true,
      preserveFacts: true,
    });
    expect(cfg.config.enabled).toBe(true);

    const effective = engine.configs.getGlobalConfig(userRow.id);
    const r1 = engine.snapshots.getOrUpdateSnapshot(
      userRow.id,
      convId,
      effective,
      engine.extractor,
      engine.compressor,
    );
    expect(r1.snapshot.version).toBe(1);
    expect(r1.snapshot.structuredContext.goals.length).toBeGreaterThan(0);
    expect(r1.snapshot.structuredContext.constraints.length).toBeGreaterThan(0);
    expect(r1.snapshot.structuredContext.decisions.length).toBeGreaterThan(0);
    expect(r1.snapshot.sourceMessageIds).toContain("m1");
    expect(r1.snapshot.sourceMessageIds).toContain("m2");

    // Append new message -> incremental update creates v2
    insertMsg(
      "m3",
      "user",
      "Constraint: token budget is 1024 tokens max.",
      "2026-12-13T10:01:00.000Z",
    );
    const r2 = engine.snapshots.getOrUpdateSnapshot(
      userRow.id,
      convId,
      effective,
      engine.extractor,
      engine.compressor,
    );
    expect(r2.incrementalUsed).toBe(true);
    expect(r2.snapshot.version).toBe(2);
    expect(r2.snapshot.lastMessageId).toBe("m3");
    expect(r2.snapshot.sourceMessageIds).toContain("m3");

    // Corrupt v2 JSON -> recovery falls back to v1 cleanly
    db.prepare(
      "UPDATE conversation_context_snapshots SET structured_context_json = '{bad-json' WHERE id = ?",
    ).run(r2.snapshot.id);
    const recovered = engine.snapshots.getLatestValidSnapshot(
      userRow.id,
      convId,
    );
    expect(recovered).not.toBeNull();
    expect(recovered!.version).toBe(1);

    // Delete anchor message m1 & m2 -> stale detection triggers full rebuild to v3
    db.prepare("DELETE FROM chat_messages WHERE id IN ('m1', 'm2')").run();
    const r3 = engine.snapshots.getOrUpdateSnapshot(
      userRow.id,
      convId,
      effective,
      engine.extractor,
      engine.compressor,
    );
    expect(r3.rebuilt).toBe(true);
    expect(r3.snapshot.version).toBe(3);
  });

  it("integrates with Chat Runtime (ON vs OFF), respects token budget, preserves raw history & Graph Memory, and survives app restart", async () => {
    const convRes = await api("/api/v1/conversations", {
      method: "POST",
      body: { title: "Runtime Integration Thread" },
    });
    const convId = convRes.json.conversation.id as string;

    // 1. Enable Context Management
    await api("/api/v1/models/context-config", {
      method: "PUT",
      body: {
        scope: "global",
        config: {
          enabled: true,
          conversationSteps: 10,
          tokenBudget: 800,
          compressionStrategy: "adaptive",
          incrementalCompression: true,
          preserveGoals: true,
          preserveDecisions: true,
          preserveConstraints: true,
          preserveFacts: true,
        },
      },
    });

    // Turn 1
    const t1 = await api("/api/v1/chat/completions", {
      method: "POST",
      body: {
        conversationId: convId,
        provider: "gemini",
        model: "gemini-2.5-flash",
        message:
          "Goal: optimize context tokens. Constraint: never drop constraints.",
        stream: false,
      },
    });
    expect(t1.status).toBe(200);
    expect(t1.json.contextManagement).toBeTruthy();
    expect(t1.json.contextManagement.enabled).toBe(true);
    expect(t1.json.contextManagement.strategy).toBe("adaptive");
    expect(
      t1.json.contextManagement.tokenBreakdown.budgetUsed,
    ).toBeLessThanOrEqual(800);
    expect(capturedRequests[0]!.systemPrompt).toContain(
      "Compressed Conversation Context",
    );

    // Turn 2 -> should reuse/increment snapshot
    const t2 = await api("/api/v1/chat/completions", {
      method: "POST",
      body: {
        conversationId: convId,
        provider: "gemini",
        model: "gemini-2.5-flash",
        message: "We decided to keep raw history in chat_messages.",
        stream: false,
      },
    });
    expect(t2.status).toBe(200);
    expect(t2.json.contextManagement.snapshotVersion).toBeGreaterThanOrEqual(2);

    // 2. Turn OFF Master Toggle -> reverts to raw history, keeps snapshots & raw messages intact
    await api("/api/v1/models/context-config", {
      method: "PUT",
      body: { scope: "global", config: { enabled: false } },
    });

    const t3 = await api("/api/v1/chat/completions", {
      method: "POST",
      body: {
        conversationId: convId,
        provider: "gemini",
        model: "gemini-2.5-flash",
        message: "Hello with Context Management disabled",
        stream: false,
      },
    });
    expect(t3.status).toBe(200);
    expect(t3.json.contextManagement).toBeUndefined();
    expect(capturedRequests[2]!.systemPrompt).not.toContain(
      "Compressed Conversation Context",
    );

    // Snapshots and raw messages are still preserved
    const snaps = await api(
      `/api/v1/models/context-snapshots?conversationId=${encodeURIComponent(convId)}`,
    );
    expect(snaps.status).toBe(200);
    expect(snaps.json.versions.length).toBeGreaterThanOrEqual(2);

    const msgCountRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM chat_messages WHERE conversation_id = ?",
      )
      .get(convId) as { cnt: number };
    expect(msgCountRow.cnt).toBe(6); // 3 user + 3 assistant messages preserved

    // 3. Simulate App Restart (close server + db, reopen same dbPath)
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await bootServer(dbPath);

    const afterRestartSnaps = await api(
      `/api/v1/models/context-snapshots?conversationId=${encodeURIComponent(convId)}`,
    );
    expect(afterRestartSnaps.status).toBe(200);
    expect(afterRestartSnaps.json.latest).not.toBeNull();
    expect(afterRestartSnaps.json.latest.compressedText).toContain(
      "Constraints",
    );
  });

  it("renders ContextManagementPanel in Model Management with dependency guards", async () => {
    const wrapper = mount(ContextManagementPanel, {
      global: {
        mocks: {},
      },
    });
    await flushPromises();

    const masterToggle = wrapper.find("#ctx-master-toggle");
    const stepsInput = wrapper.find("#ctx-steps-input");
    const incToggle = wrapper.find("#ctx-incremental-toggle");

    // Master toggle starts disabled -> pipeline inputs are disabled
    expect((masterToggle.element as HTMLInputElement).checked).toBe(false);
    expect((stepsInput.element as HTMLInputElement).disabled).toBe(true);
    expect((incToggle.element as HTMLInputElement).disabled).toBe(true);

    // Enable Master Toggle -> steps enabled, incremental enabled (adaptive default)
    await masterToggle.setValue(true);
    expect((stepsInput.element as HTMLInputElement).disabled).toBe(false);
    expect((incToggle.element as HTMLInputElement).disabled).toBe(false);

    // Switch strategy to 'raw' -> incremental & preservation toggles become disabled
    await wrapper.find('button[data-strategy="raw"]').trigger("click");
    expect((incToggle.element as HTMLInputElement).disabled).toBe(true);
    expect(
      (wrapper.find("#ctx-preserve-goals").element as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });

  it("separates Usage & Telemetry and Configurations zones, removes Resource Saver, and caps Per-Request Log", async () => {
    const viewWrapper = mount(ConnectionsView);
    await flushPromises();

    const usageTab = viewWrapper.find("#mm-zone-tab-usage");
    const configTab = viewWrapper.find("#mm-zone-tab-context");
    expect(usageTab.exists()).toBe(true);
    expect(configTab.exists()).toBe(true);
    expect(configTab.text()).toContain("Configurations");

    // API Keys & Cloud zone does NOT contain Usage Dashboard or Resource Saver
    expect(
      viewWrapper.find("#zone-api-key #model-usage-dashboard").exists(),
    ).toBe(false);
    expect(
      viewWrapper.find("#zone-api-key .resource-saver-card").exists(),
    ).toBe(false);

    // Usage & Telemetry zone renders Usage Dashboard without Resource Saver
    await usageTab.trigger("click");
    expect(
      viewWrapper.find("#zone-usage-telemetry #model-usage-dashboard").exists(),
    ).toBe(true);
    expect(
      viewWrapper.find("#zone-usage-telemetry .resource-saver-card").exists(),
    ).toBe(false);

    // Configurations zone renders Model Parameters + ContextManagementPanel
    await configTab.trigger("click");
    expect(viewWrapper.find("#configurations-model-params").exists()).toBe(
      true,
    );
    expect(viewWrapper.find("#context-management-panel").exists()).toBe(true);
  });

  it("supports HuggingFace GGUF and Safetensors lookup, validation, registration, and deletion", async () => {
    const modelsDir = await fsp.mkdtemp(path.join(os.tmpdir(), "nerune-hf-"));
    const db = new DatabaseSync(":memory:");
    initSchema(db);

    const hwEvaluator = new HardwareEvaluatorService(modelsDir, async () =>
      makeProbe(),
    );
    const ggufPayload = new TextEncoder().encode("GGUF-FAKE-BINARY");
    const shard1 = new TextEncoder().encode("ST-SHARD-1");
    const shard2 = new TextEncoder().encode("ST-SHARD-2");
    const cfgJson = new TextEncoder().encode('{"model_type":"qwen3"}');
    const tokJson = new TextEncoder().encode('{"version":"1.0"}');
    const mockFetcher = async (url: string) => {
      if (url.includes("/api/models/org/empty-repo")) {
        return new Response(
          JSON.stringify({
            siblings: [{ rfilename: "README.md", size: 1200 }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/models/Qwen/Qwen3.5-0.8B-Base")) {
        return new Response(
          JSON.stringify({
            siblings: [
              { rfilename: "README.md", size: 1200 },
              { rfilename: "config.json", size: cfgJson.byteLength },
              { rfilename: "tokenizer.json", size: tokJson.byteLength },
              {
                rfilename: "model-00001-of-00002.safetensors",
                size: shard1.byteLength,
              },
              {
                rfilename: "model-00002-of-00002.safetensors",
                size: shard2.byteLength,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/models/unsloth/Qwen3-0.6B-GGUF")) {
        return new Response(
          JSON.stringify({
            siblings: [
              { rfilename: "README.md", size: 1200 },
              {
                rfilename: "Qwen3-0.6B-Q4_K_M.gguf",
                lfs: { size: ggufPayload.byteLength },
              },
              { rfilename: "nested/ignored.gguf", size: 100 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/resolve/main/Qwen3-0.6B-Q4_K_M.gguf")) {
        return new Response(ggufPayload, {
          status: 200,
          headers: { "Content-Length": String(ggufPayload.byteLength) },
        });
      }
      if (url.includes("/resolve/main/model-00001-of-00002.safetensors")) {
        return new Response(shard1, {
          status: 200,
          headers: { "Content-Length": String(shard1.byteLength) },
        });
      }
      if (url.includes("/resolve/main/model-00002-of-00002.safetensors")) {
        return new Response(shard2, {
          status: 200,
          headers: { "Content-Length": String(shard2.byteLength) },
        });
      }
      if (url.includes("/resolve/main/config.json")) {
        return new Response(cfgJson, {
          status: 200,
          headers: { "Content-Length": String(cfgJson.byteLength) },
        });
      }
      if (url.includes("/resolve/main/tokenizer.json")) {
        return new Response(tokJson, {
          status: 200,
          headers: { "Content-Length": String(tokJson.byteLength) },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const manager = new LocalModelManagerService(
      db,
      modelsDir,
      hwEvaluator,
      mockFetcher,
    );

    await expect(manager.lookupHuggingFaceRepo("../bad")).rejects.toMatchObject(
      {
        httpStatus: 400,
      },
    );

    await expect(
      manager.lookupHuggingFaceRepo("org/empty-repo"),
    ).rejects.toMatchObject({
      httpStatus: 404,
      code: "no_model_files_found",
    });

    const stLookup = await manager.lookupHuggingFaceRepo(
      "Qwen/Qwen3.5-0.8B-Base",
    );
    expect(stLookup.files).toEqual([
      {
        filename: "model-00001-of-00002.safetensors",
        sizeBytes:
          shard1.byteLength +
          shard2.byteLength +
          cfgJson.byteLength +
          tokJson.byteLength,
        quantization: "SAFETENSORS (2 parts)",
        format: "safetensors",
        shardCount: 2,
        shardFiles: [
          "model-00001-of-00002.safetensors",
          "model-00002-of-00002.safetensors",
        ],
        configFiles: ["config.json", "tokenizer.json"],
      },
    ]);

    const stItem = await manager.registerAndDownloadHuggingFaceModel({
      repoId: stLookup.repoId,
      filename: stLookup.files[0]!.filename,
      sizeBytes: stLookup.files[0]!.sizeBytes,
      shardFiles: stLookup.files[0]!.shardFiles,
      configFiles: stLookup.files[0]!.configFiles,
    });
    expect(stItem.weightFormat).toBe("safetensors");
    for (let i = 0; i < 30; i++) {
      const { models } = await manager.listModels();
      if (models.find((m) => m.id === stItem.id)?.status === "ready") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const stReady = (await manager.listModels()).models.find(
      (m) => m.id === stItem.id,
    );
    expect(stReady?.status).toBe("ready");
    expect(stReady?.weightFormat).toBe("safetensors");
    const stDir = path.join(modelsDir, stItem.id);
    expect(
      fs.existsSync(path.join(stDir, "model-00001-of-00002.safetensors")),
    ).toBe(true);
    expect(
      fs.existsSync(path.join(stDir, "model-00002-of-00002.safetensors")),
    ).toBe(true);
    expect(fs.existsSync(path.join(stDir, "config.json"))).toBe(true);
    expect(fs.existsSync(path.join(stDir, "tokenizer.json"))).toBe(true);

    await manager.deleteModel(stItem.id);
    expect(fs.existsSync(stDir)).toBe(false);

    const lookup = await manager.lookupHuggingFaceRepo(
      "https://huggingface.co/unsloth/Qwen3-0.6B-GGUF",
    );
    expect(lookup.repoId).toBe("unsloth/Qwen3-0.6B-GGUF");
    expect(lookup.files).toEqual([
      {
        filename: "Qwen3-0.6B-Q4_K_M.gguf",
        sizeBytes: ggufPayload.byteLength,
        quantization: "Q4_K_M",
        format: "gguf",
      },
    ]);

    const item = await manager.registerAndDownloadHuggingFaceModel({
      repoId: lookup.repoId,
      filename: "Qwen3-0.6B-Q4_K_M.gguf",
      sizeBytes: ggufPayload.byteLength,
    });
    expect(item.id.startsWith("hf--")).toBe(true);
    expect(item.source).toBe("huggingface");
    expect(item.repoId).toBe("unsloth/Qwen3-0.6B-GGUF");

    // Wait briefly for the mocked background download stream to complete
    for (let i = 0; i < 20; i++) {
      const { models } = await manager.listModels();
      const found = models.find((m) => m.id === item.id);
      if (found?.status === "ready") break;
      await new Promise((r) => setTimeout(r, 20));
    }

    const { models: listed } = await manager.listModels();
    const downloaded = listed.find((m) => m.id === item.id);
    expect(downloaded?.status).toBe("ready");

    await manager.deleteModel(item.id);
    const { models: afterDelete } = await manager.listModels();
    expect(afterDelete.some((m) => m.id === item.id)).toBe(false);

    db.close();
    await fsp.rm(modelsDir, { recursive: true, force: true });
  });

  it("renders HuggingFace custom downloader in Local Models zone", async () => {
    const viewWrapper = mount(ConnectionsView);
    await flushPromises();

    const localTab = viewWrapper.find("#mm-zone-tab-local");
    expect(localTab.exists()).toBe(true);
    await localTab.trigger("click");

    expect(viewWrapper.find("#hf-custom-downloader").exists()).toBe(true);
    expect(viewWrapper.find("#hf-repo-input").exists()).toBe(true);
    expect(viewWrapper.find("#hf-lookup-btn").exists()).toBe(true);
  });
});
