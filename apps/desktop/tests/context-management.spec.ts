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
});
