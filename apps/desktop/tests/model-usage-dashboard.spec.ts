import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelUsageDashboardSnapshot } from "@vrm/platform-contracts";
import { useAppStore } from "@vrm/app-core";
import { initSchema } from "../electron/server/database.js";
import {
  ModelProviderRouter,
  type ChatCompletionRequest,
  type ModelProviderAdapter,
} from "../electron/server/provider-adapters.js";
import { createServer } from "../electron/server/server.js";
import {
  HardwareEvaluatorService,
  type HardwareProbeData,
} from "../electron/server/services/hardware-evaluator.service.js";
import { LocalModelManagerService } from "../electron/server/services/local-model-manager.service.js";
import { ModelUsageService } from "../electron/server/services/model-usage.service.js";
import NavigationBar from "../src/components/NavigationBar.vue";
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
      detected: true,
      name: "Test GPU",
      vramGb: 8,
      backend: "cuda",
    },
  };
}

function makeSyntheticGgufResponse(bytes: Uint8Array): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-length": String(bytes.byteLength) },
  });
}

describe("Unified Model Manager: API Key Vault, Real-Time Usage Dashboard & Quota Alerts", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let server: http.Server;
  let baseUrl: string;
  let csrfA: string;
  let cookieA: string;
  let csrfB: string;
  let cookieB: string;
  let failGeminiWith429 = false;
  let localManager: LocalModelManagerService;

  async function api(
    pathname: string,
    opts: {
      method?: string;
      body?: unknown;
      cookie?: string;
      csrf?: string;
    } = {},
  ) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method: opts.method || "GET",
      headers: {
        "Content-Type": "application/json",
        Cookie: opts.cookie ?? cookieA,
        "X-CSRF-Token": opts.csrf ?? csrfA,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-usage-test-"));
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    failGeminiWith429 = false;

    const evaluator = new HardwareEvaluatorService(tmpDir, async () =>
      makeProbe(),
    );
    localManager = new LocalModelManagerService(
      db,
      tmpDir,
      evaluator,
      async () =>
        makeSyntheticGgufResponse(new TextEncoder().encode("GGUF_TEST_MODEL")),
    );

    const mockGemini: ModelProviderAdapter = {
      provider: "gemini",
      async testConnection() {
        return {
          success: true,
          availableModels: ["gemini-2.5-flash", "gemini-2.5-pro"],
        };
      },
      async generateChatResponse(_key, req: ChatCompletionRequest) {
        if (failGeminiWith429) {
          const err: any = new Error("429 Quota exceeded for gemini");
          err.code = "rate_limit_exceeded";
          err.httpStatus = 429;
          throw err;
        }
        return {
          content: `Gemini (${req.model}) ok`,
          model: req.model,
          usage: {
            promptTokens: 120,
            completionTokens: 80,
            totalTokens: 200,
          },
        };
      },
    };

    const mockOpenAI: ModelProviderAdapter = {
      provider: "openai",
      async testConnection() {
        return { success: true, availableModels: ["gpt-4o", "gpt-4o-mini"] };
      },
      async generateChatResponse(_key, req: ChatCompletionRequest) {
        return {
          content: `OpenAI (${req.model}) ok`,
          model: req.model,
          usage: {
            promptTokens: 300,
            completionTokens: 150,
            totalTokens: 450,
          },
        };
      },
    };

    const mockLocal: ModelProviderAdapter = {
      provider: "local",
      async testConnection() {
        return { success: true, availableModels: ["qwen3-0.6b"] };
      },
      async generateChatResponse(_key, req: ChatCompletionRequest) {
        return {
          content: `Local (${req.model}) ok`,
          model: req.model,
          usage: {
            promptTokens: 40,
            completionTokens: 20,
            totalTokens: 60,
          },
        };
      },
    };

    const router = new ModelProviderRouter([mockGemini, mockOpenAI, mockLocal]);
    server = createServer({
      db,
      providerRouter: router,
      usePythonSidecar: false,
      enableMemoryScheduler: false,
      modelsDir: tmpDir,
      hardwareEvaluator: evaluator,
      localModelManager: localManager,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const regA = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "alice-usage@example.com",
        password: "Password123!",
        displayName: "Alice",
      }),
    });
    const jsonA = (await regA.json()) as any;
    csrfA = jsonA.csrfToken;
    cookieA = (regA.headers.get("set-cookie") || "").split(";")[0] || "";

    const regB = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bob-usage@example.com",
        password: "Password123!",
        displayName: "Bob",
      }),
    });
    const jsonB = (await regB.json()) as any;
    csrfB = jsonB.csrfToken;
    cookieB = (regB.headers.get("set-cookie") || "").split(";")[0] || "";
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe("1. Backend Telemetry, Multi-Provider Aggregation & Quota Guardrails", () => {
    it("persists token usage across providers/models and exposes aggregated dashboard snapshot without leaking secrets", async () => {
      const secretGemini = "AIzaSySecretKeyForAliceGemini999";
      const secretOpenAI = "sk-SecretKeyForAliceOpenAI888888";

      await api("/api/v1/users/me/secrets", {
        method: "POST",
        body: { provider: "gemini", apiKey: secretGemini },
      });
      await api("/api/v1/users/me/secrets", {
        method: "POST",
        body: { provider: "openai", apiKey: secretOpenAI },
      });

      // Trigger multi-provider, multi-model requests
      const r1 = await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "Hello Gemini Flash",
          provider: "gemini",
          model: "gemini-2.5-flash",
        },
      });
      expect(r1.status).toBe(200);

      const r2 = await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "Hello OpenAI GPT-4o",
          provider: "openai",
          model: "gpt-4o",
        },
      });
      expect(r2.status).toBe(200);

      // Verify /api/v1/models/manager unifies secrets with connections
      const mgrRes = await api("/api/v1/models/manager");
      expect(mgrRes.status).toBe(200);
      expect(mgrRes.json.secrets).toHaveLength(2);
      expect(JSON.stringify(mgrRes.json)).not.toContain(secretGemini);
      expect(JSON.stringify(mgrRes.json)).not.toContain(secretOpenAI);

      // Verify /api/v1/models/usage aggregates totals, per-request averages, bar buckets, and pie share
      const usageRes = await api("/api/v1/models/usage?window=24h");
      expect(usageRes.status).toBe(200);
      const snap = usageRes.json as ModelUsageDashboardSnapshot;

      expect(snap.window).toBe("24h");
      expect(snap.summary.totalRequests).toBe(2);
      expect(snap.summary.promptTokens).toBe(420);
      expect(snap.summary.completionTokens).toBe(230);
      expect(snap.summary.totalTokens).toBe(650);
      expect(snap.summary.avgTokensPerRequest).toBe(325);
      expect(snap.timeSeries).toHaveLength(24);
      expect(snap.providerShare).toHaveLength(2);
      expect(snap.modelBreakdown).toHaveLength(2);
      expect(snap.recentRequests).toHaveLength(2);

      // Check per-model breakdown accuracy
      const gptRow = snap.modelBreakdown.find((m) => m.modelId === "gpt-4o");
      expect(gptRow).toBeDefined();
      expect(gptRow!.totalTokens).toBe(450);
      expect(gptRow!.avgTokensPerRequest).toBe(450);

      // Security check: zero secrets in usage telemetry
      expect(JSON.stringify(snap)).not.toContain(secretGemini);
      expect(JSON.stringify(snap)).not.toContain(secretOpenAI);

      // User isolation check: Bob sees 0 usage
      const bobUsage = await api("/api/v1/models/usage?window=24h", {
        cookie: cookieB,
        csrf: csrfB,
      });
      expect(bobUsage.status).toBe(200);
      expect(bobUsage.json.summary.totalRequests).toBe(0);
      expect(bobUsage.json.summary.totalTokens).toBe(0);
    });

    it("triggers warning & critical quota alerts when consumption reaches configured thresholds and surfaces 429 cooldown", async () => {
      await api("/api/v1/users/me/secrets", {
        method: "POST",
        body: { provider: "gemini", apiKey: "AIzaSyQuotaCheckKey123456" },
      });

      // Configure tight daily quota for Gemini: 240 tokens, warn at 80% (192 tokens)
      const putQuota = await api("/api/v1/models/quotas", {
        method: "PUT",
        body: {
          provider: "gemini",
          modelId: "*",
          dailyTokenLimit: 240,
          monthlyTokenLimit: 5000,
          dailyRequestLimit: 10,
          warningThresholdPct: 80,
        },
      });
      expect(putQuota.status).toBe(200);
      expect(putQuota.json.quota.dailyTokenLimit).toBe(240);
      expect(putQuota.json.quota.warningThresholdPct).toBe(80);

      // 1 request consumes 200 tokens -> 200/240 = 83% -> triggers "warning"
      await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "First request",
          provider: "gemini",
          model: "gemini-2.5-flash",
        },
      });

      const warnDash = (await api("/api/v1/models/usage?window=1h"))
        .json as ModelUsageDashboardSnapshot;
      expect(warnDash.timeSeries).toHaveLength(12);
      expect(warnDash.alerts.some((a) => a.severity === "warning")).toBe(true);
      expect(warnDash.alerts[0]?.percentUsed).toBe(83);

      // 2nd request consumes another 200 tokens -> 400/240 = 167% -> triggers "critical"
      await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "Second request",
          provider: "gemini",
          model: "gemini-2.5-flash",
        },
      });

      const critDash = (await api("/api/v1/models/usage?window=1h"))
        .json as ModelUsageDashboardSnapshot;
      expect(critDash.alerts.some((a) => a.severity === "critical")).toBe(true);

      // Simulate 429 rate limit with local fallback -> records cooldown + fallback row
      await localManager.startDownload("qwen3-0.6b");
      await new Promise((r) => setTimeout(r, 60));
      failGeminiWith429 = true;

      const fbRes = await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "Trigger 429 cooldown",
          provider: "gemini",
          model: "gemini-2.5-flash",
        },
      });
      expect(fbRes.status).toBe(200);
      expect(fbRes.json.provider).toBe("local");

      const cdDash = (await api("/api/v1/models/usage?window=1h"))
        .json as ModelUsageDashboardSnapshot;
      expect(cdDash.alerts.some((a) => a.severity === "cooldown")).toBe(true);
      expect(cdDash.summary.rateLimitCount).toBe(1);
      expect(cdDash.summary.fallbackCount).toBe(1);

      // Delete quota rule
      const delQuota = await api(
        "/api/v1/models/quotas?provider=gemini&modelId=*",
        {
          method: "DELETE",
        },
      );
      expect(delQuota.status).toBe(200);
      expect(delQuota.json.deleted).toBe(true);

      // Invalid quota payload returns 400
      const badQuota = await api("/api/v1/models/quotas", {
        method: "PUT",
        body: { provider: "invalid_prov", dailyTokenLimit: 500 },
      });
      expect(badQuota.status).toBe(400);
      expect(badQuota.json.error).toBe("invalid_payload");
    });

    it("persists token usage and chat_messages.token_count over SSE /api/v1/chat/stream", async () => {
      await api("/api/v1/users/me/secrets", {
        method: "POST",
        body: { provider: "gemini", apiKey: "AIzaSyStreamUsageKey12345" },
      });

      const sseRes = await fetch(`${baseUrl}/api/v1/chat/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieA,
          "X-CSRF-Token": csrfA,
        },
        body: JSON.stringify({
          message: "Stream usage check",
          provider: "gemini",
          model: "gemini-2.5-flash",
        }),
      });
      expect(sseRes.status).toBe(200);
      await sseRes.text();

      const usageRes = await api("/api/v1/models/usage?window=1h");
      expect(usageRes.status).toBe(200);
      expect(usageRes.json.summary.totalRequests).toBe(1);
      expect(usageRes.json.summary.totalTokens).toBe(200);

      const msgRow = db
        .prepare(
          "SELECT token_count FROM chat_messages WHERE role = 'assistant' ORDER BY created_at DESC LIMIT 1",
        )
        .get() as { token_count: number | null } | undefined;
      expect(msgRow?.token_count).toBe(200);
    });
  });

  describe("2. Unified Navigation & Vue Dashboard UI (ConnectionsView + ModelUsageDashboard)", () => {
    it("removes separate AI Keys tab from NavigationBar and redirects 'secrets' tab to Model Manager", async () => {
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.user = {
        id: "usr_ui",
        email: "ui@example.com",
        status: "active",
        emailVerified: true,
        emailStatusNotice: "ok",
        displayName: "UI Tester",
        avatarUrl: null,
        locale: "en-US",
        timezone: "UTC",
        createdAt: new Date().toISOString(),
      };

      const nav = mount(NavigationBar);
      expect(nav.find("#nav-tab-connections").exists()).toBe(true);
      expect(nav.find("#nav-tab-secrets").exists()).toBe(false);
      expect(nav.text()).not.toContain("AI Keys");

      store.setTab("secrets");
      expect(store.state.currentTab).toBe("connections");
    });

    it("renders unified API Key Vault, real-time bar chart, pie chart, detailed rows, and quota alerts inside ConnectionsView", async () => {
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.secrets = [
        {
          provider: "gemini",
          keyHint: "...AB12",
          createdAt: "2026-12-01T00:00:00.000Z",
          updatedAt: "2026-12-06T12:00:00.000Z",
        },
      ];

      // Build deterministic snapshot via ModelUsageService directly so UI matches real backend contract
      const svc = new ModelUsageService(db);
      const userId = "usr_dash_ui";
      db.prepare(
        "INSERT INTO users (id, email, password_hash, status, created_at, updated_at) VALUES (?, ?, 'hash', 'active', ?, ?)",
      ).run(
        userId,
        "dash@example.com",
        "2026-12-01T00:00:00Z",
        "2026-12-01T00:00:00Z",
      );

      svc.upsertQuotaConfig(userId, {
        provider: "gemini",
        modelId: "*",
        dailyTokenLimit: 1000,
        warningThresholdPct: 80,
      });
      svc.recordUsage(userId, {
        provider: "gemini",
        modelId: "gemini-2.5-flash",
        requestId: "req_1",
        promptTokens: 550,
        completionTokens: 300,
        totalTokens: 850,
        latencyMs: 420,
        status: "success",
      });
      svc.recordUsage(userId, {
        provider: "openai",
        modelId: "gpt-4o",
        requestId: "req_2",
        promptTokens: 200,
        completionTokens: 150,
        totalTokens: 350,
        latencyMs: 610,
        status: "success",
      });

      const snapshot = svc.getUsageDashboard(userId, "24h");
      store.state.modelUsageDashboard = snapshot;

      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: any) => {
        const url = String(input);
        if (url.includes("/api/v1/models/usage")) {
          return new Response(JSON.stringify(snapshot), { status: 200 });
        }
        if (url.includes("/api/v1/users/me/secrets")) {
          return new Response(
            JSON.stringify({ secrets: store.state.secrets }),
            {
              status: 200,
            },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }) as any;

      try {
        const wrapper = mount(ConnectionsView);
        await flushPromises();

        // Desktop horizontal split layout & Unified API Key Vault inside Model Manager
        expect(wrapper.find(".mm-top-grid").exists()).toBe(true);
        expect(wrapper.find(".local-models-grid").exists()).toBe(true);
        expect(wrapper.find("#api-key-vault-section").exists()).toBe(true);
        expect(wrapper.find("#vault-provider-select").exists()).toBe(true);
        expect(wrapper.find("#vault-key-input").exists()).toBe(true);
        expect(wrapper.find("#vault-save-key-btn").exists()).toBe(true);
        expect(wrapper.find("#vault-item-gemini").text()).toContain("...AB12");
        expect(wrapper.find("#rotate-key-gemini").exists()).toBe(true);

        // Quota Alert Banner
        expect(wrapper.find("#quota-alerts-banner").exists()).toBe(true);
        expect(wrapper.find("#quota-alerts-banner").text()).toContain(
          "QUOTA WARNING",
        );
        expect(wrapper.find("#quota-alerts-banner").text()).toContain("85%");

        // KPI Summary Cards
        expect(wrapper.find("#kpi-total-tokens").text()).toBe("1,200");
        expect(wrapper.find("#kpi-total-requests").text()).toBe("2");
        expect(wrapper.find("#kpi-avg-tokens").text()).toBe("600");

        // Real-Time Bar Chart & Pie Chart SVGs
        expect(wrapper.find("#usage-bar-chart").exists()).toBe(true);
        expect(wrapper.find("#usage-pie-chart").exists()).toBe(true);
        expect(wrapper.findAll(".bar-seg").length).toBeGreaterThanOrEqual(2);
        expect(wrapper.findAll(".pie-arc").length).toBe(2);

        // Toggle Pie Chart to Models mode
        await wrapper.find("#pie-mode-model").trigger("click");
        expect(wrapper.text()).toContain("gemini-2.5-flash");
        expect(wrapper.text()).toContain("gpt-4o");

        // Switch to Per-Request Line-Item Log
        await wrapper.find("#usage-tab-requests").trigger("click");
        expect(wrapper.text()).toContain("850");
        expect(wrapper.text()).toContain("350");
        expect(wrapper.text()).toContain("420 ms");

        // Open Quota Drawer & test Live Toggle
        await wrapper.find("#toggle-quota-drawer-btn").trigger("click");
        expect(wrapper.find("#quota-config-drawer").exists()).toBe(true);
        expect(wrapper.find("#save-quota-btn").exists()).toBe(true);

        await wrapper.find("#usage-live-toggle").trigger("click");
        expect(wrapper.find("#usage-live-toggle").text()).toContain("PAUSED");
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});
