import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AIProviderId, LocalModelItem } from "@vrm/platform-contracts";
import { useAppStore } from "@vrm/app-core";
import { initSchema } from "../electron/server/database.js";
import {
  ModelProviderRouter,
  type ModelProviderAdapter,
  type ChatCompletionRequest,
} from "../electron/server/provider-adapters.js";
import { createServer } from "../electron/server/server.js";
import {
  evaluateHardwareAgainstCatalog,
  HardwareEvaluatorService,
  type HardwareProbeData,
} from "../electron/server/services/hardware-evaluator.service.js";
import {
  LocalModelGateError,
  LocalModelManagerService,
} from "../electron/server/services/local-model-manager.service.js";
import { LocalResourceMonitorService } from "../electron/server/services/local-resource-monitor.service.js";
import { ResourceSaverService } from "../electron/server/services/resource-saver.service.js";
import { RESOURCE_SAVER_PRESETS } from "@vrm/shared";
import ConnectionsView from "../src/workspace/views/ConnectionsView.vue";

function makeProbe(
  overrides: Partial<HardwareProbeData> = {},
): HardwareProbeData {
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
    ...overrides,
  };
}

function makeSyntheticGgufResponse(bytes: Uint8Array): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const half = Math.max(1, Math.floor(bytes.byteLength / 2));
      controller.enqueue(bytes.slice(0, half));
      controller.enqueue(bytes.slice(half));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-length": String(bytes.byteLength) },
  });
}

describe("Model Manager: Hardware Evaluation, Local Qwen3 Gate, Parameters & Fallback", () => {
  let tmpDir: string;
  let db: DatabaseSync;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-mm-test-"));
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
  });

  afterEach(async () => {
    db.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  });

  describe("1. Hardware Compatibility Evaluator", () => {
    it("marks both Qwen3-0.6B and Qwen3-1.7B recommended on high-spec GPU machine", () => {
      const report = evaluateHardwareAgainstCatalog(makeProbe());
      expect(report.overallTier).toBe("high");
      expect(report.modelEligibility["qwen3-0.6b"]!.eligible).toBe(true);
      expect(report.modelEligibility["qwen3-0.6b"]!.tier).toBe("recommended");
      expect(report.modelEligibility["qwen3-1.7b"]!.eligible).toBe(true);
      expect(report.modelEligibility["qwen3-1.7b"]!.tier).toBe("recommended");
      expect(report.modelEligibility["qwen3-4b-instruct-2507"]!.eligible).toBe(
        true,
      );
      expect(report.modelEligibility["qwen3-4b-instruct-2507"]!.tier).toBe(
        "recommended",
      );
      expect(report.modelEligibility["qwen3-0.6b"]!.blockingReasons).toEqual(
        [],
      );
    });

    it("blocks Qwen3-4B-Instruct-2507 on 8GB machine while allowing smaller Qwen3 models", () => {
      const report = evaluateHardwareAgainstCatalog(
        makeProbe({
          logicalCores: 4,
          physicalCores: 4,
          totalRamGb: 8,
          freeRamGb: 3.5,
          availableRamGb: 3.5,
          freeDiskGb: 10,
          gpu: { detected: false, name: "CPU Only", vramGb: 0, backend: "cpu" },
        }),
      );
      expect(report.modelEligibility["qwen3-0.6b"]!.eligible).toBe(true);
      expect(report.modelEligibility["qwen3-1.7b"]!.eligible).toBe(true);
      expect(report.modelEligibility["qwen3-4b-instruct-2507"]!.eligible).toBe(
        false,
      );
      expect(report.modelEligibility["qwen3-4b-instruct-2507"]!.tier).toBe(
        "incompatible",
      );
    });

    it("allows Qwen3-0.6B (compatible) while blocking Qwen3-1.7B on entry 4GB laptop", () => {
      const report = evaluateHardwareAgainstCatalog(
        makeProbe({
          logicalCores: 2,
          physicalCores: 2,
          totalRamGb: 4,
          freeRamGb: 2,
          availableRamGb: 2,
          freeDiskGb: 2,
          gpu: { detected: false, name: "CPU Only", vramGb: 0, backend: "cpu" },
        }),
      );
      expect(report.overallTier).toBe("entry");
      expect(report.modelEligibility["qwen3-0.6b"]!.eligible).toBe(true);
      expect(report.modelEligibility["qwen3-0.6b"]!.tier).toBe("compatible");
      expect(
        report.modelEligibility["qwen3-0.6b"]!.warnings.length,
      ).toBeGreaterThan(0);

      expect(report.modelEligibility["qwen3-1.7b"]!.eligible).toBe(false);
      expect(report.modelEligibility["qwen3-1.7b"]!.tier).toBe("incompatible");
      expect(
        report.modelEligibility["qwen3-1.7b"]!.blockingReasons.length,
      ).toBeGreaterThanOrEqual(3);
    });

    it("blocks both models on insufficient RAM / disk / 32-bit arch", () => {
      const report = evaluateHardwareAgainstCatalog(
        makeProbe({
          arch: "ia32",
          logicalCores: 1,
          totalRamGb: 2,
          availableRamGb: 0.7,
          freeDiskGb: 0.5,
          gpu: { detected: false, name: "CPU Only", vramGb: 0, backend: "cpu" },
        }),
      );
      expect(report.overallTier).toBe("insufficient");
      expect(report.modelEligibility["qwen3-0.6b"]!.eligible).toBe(false);
      expect(report.modelEligibility["qwen3-1.7b"]!.eligible).toBe(false);
    });
  });

  describe("2. LocalModelManagerService (Mocked Download — Zero Real Model Download)", () => {
    it("blocks download with 422 when hardware requirements are not met", async () => {
      const evaluator = new HardwareEvaluatorService(tmpDir, async () =>
        makeProbe({ totalRamGb: 2, availableRamGb: 0.8, freeDiskGb: 0.5 }),
      );
      let fetched = false;
      const manager = new LocalModelManagerService(
        db,
        tmpDir,
        evaluator,
        async () => {
          fetched = true;
          throw new Error("Should never fetch when hardware gate fails");
        },
      );

      await expect(manager.startDownload("qwen3-0.6b")).rejects.toMatchObject({
        name: "LocalModelGateError",
        code: "hardware_requirements_not_met",
        httpStatus: 422,
      });
      expect(fetched).toBe(false);
    });

    it("streams synthetic GGUF fixture, verifies sha256, and deletes cleanly", async () => {
      const evaluator = new HardwareEvaluatorService(tmpDir, async () =>
        makeProbe(),
      );
      const syntheticBytes = new TextEncoder().encode(
        "GGUF_SYNTHETIC_QWEN3_TEST",
      );
      const sha256 = crypto
        .createHash("sha256")
        .update(syntheticBytes)
        .digest("hex");

      const manager = new LocalModelManagerService(
        db,
        tmpDir,
        evaluator,
        async () => makeSyntheticGgufResponse(syntheticBytes),
      );

      await manager.startDownload("qwen3-0.6b", { expectedSha256: sha256 });

      // Wait briefly for async stream writer to finish
      let readyPath: string | null = null;
      for (let i = 0; i < 30; i++) {
        readyPath = manager.getReadyModelPath("qwen3-0.6b");
        if (readyPath) break;
        await new Promise((r) => setTimeout(r, 20));
      }

      expect(readyPath).not.toBeNull();
      expect(readyPath!.startsWith(path.resolve(tmpDir))).toBe(true);
      expect(fs.existsSync(readyPath!)).toBe(true);

      const { models } = await manager.listModels();
      const qwen06 = models.find((m) => m.id === "qwen3-0.6b")!;
      expect(qwen06.status).toBe("ready");
      expect(qwen06.percent).toBe(100);

      await manager.deleteModel("qwen3-0.6b");
      expect(fs.existsSync(readyPath!)).toBe(false);
      expect(manager.getReadyModelPath("qwen3-0.6b")).toBeNull();
    });

    it("rejects traversal filenames and handles cancellation cleanly", async () => {
      const evaluator = new HardwareEvaluatorService(tmpDir, async () =>
        makeProbe(),
      );
      const manager = new LocalModelManagerService(
        db,
        tmpDir,
        evaluator,
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      );

      expect(() => manager.resolveSafeModelPath("../evil.gguf")).toThrow(
        LocalModelGateError,
      );

      await manager.startDownload("qwen3-0.6b");
      const cancelled = await manager.cancelDownload("qwen3-0.6b");
      expect(cancelled).toBe(true);
      await new Promise((r) => setTimeout(r, 30));

      const { models } = await manager.listModels();
      expect(models.find((m) => m.id === "qwen3-0.6b")?.status).toBe(
        "cancelled",
      );
    });
  });

  describe("3. HTTP API, Parameter Customization & Auto-Fallback Resilience", () => {
    let server: http.Server;
    let baseUrl: string;
    let csrfToken: string;
    let cookieHeader: string;
    let capturedCloudRequests: ChatCompletionRequest[];
    let capturedLocalRequests: ChatCompletionRequest[];
    let failCloudWith429 = false;
    let localManager: LocalModelManagerService;
    let evaluator: HardwareEvaluatorService;
    let currentProbe: HardwareProbeData;

    async function api(
      pathname: string,
      opts: { method?: string; body?: unknown } = {},
    ) {
      const res = await fetch(`${baseUrl}${pathname}`, {
        method: opts.method || "GET",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json };
    }

    beforeEach(async () => {
      capturedCloudRequests = [];
      capturedLocalRequests = [];
      failCloudWith429 = false;
      currentProbe = makeProbe();

      evaluator = new HardwareEvaluatorService(
        tmpDir,
        async () => currentProbe,
      );
      localManager = new LocalModelManagerService(
        db,
        tmpDir,
        evaluator,
        async () =>
          makeSyntheticGgufResponse(
            new TextEncoder().encode("GGUF_TEST_MODEL"),
          ),
      );

      const mockGemini: ModelProviderAdapter = {
        provider: "gemini",
        async testConnection() {
          return { success: true, availableModels: ["gemini-2.5-flash"] };
        },
        async generateChatResponse(_key, req) {
          capturedCloudRequests.push(req);
          if (failCloudWith429) {
            const err: any = new Error("429 Quota exceeded for gemini");
            err.code = "rate_limit_exceeded";
            err.httpStatus = 429;
            throw err;
          }
          return {
            content: "Cloud Gemini reply",
            model: req.model,
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
          };
        },
      };

      const mockLocal: ModelProviderAdapter = {
        provider: "local",
        async testConnection() {
          return {
            success: true,
            availableModels: ["qwen3-0.6b", "qwen3-1.7b"],
          };
        },
        async generateChatResponse(_key, req) {
          capturedLocalRequests.push(req);
          return {
            content: `Local Qwen3 (${req.model}) offline reply`,
            model: req.model,
            usage: { promptTokens: 8, completionTokens: 6, totalTokens: 14 },
          };
        },
      };

      const router = new ModelProviderRouter([mockGemini, mockLocal]);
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

      const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "modelmanager@example.com",
          password: "Password123!",
          displayName: "Model Manager Tester",
        }),
      });
      const regJson = (await regRes.json()) as any;
      csrfToken = regJson.csrfToken;
      const setCookie = regRes.headers.get("set-cookie") || "";
      cookieHeader = setCookie.split(";")[0] || "";
    });

    afterEach(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("persists and clamps per-model parameters and resets to defaults", async () => {
      const saveRes = await api("/api/v1/models/config", {
        method: "PUT",
        body: {
          provider: "gemini",
          modelId: "gemini-2.5-flash",
          parameters: {
            temperature: 99,
            maxTokens: 12,
            topP: 0.72,
            topK: 25,
          },
        },
      });
      expect(saveRes.status).toBe(200);
      expect(saveRes.json.config.parameters.temperature).toBe(2);
      expect(saveRes.json.config.parameters.maxTokens).toBe(64);
      expect(saveRes.json.config.parameters.topP).toBe(0.72);
      expect(saveRes.json.config.parameters.topK).toBe(25);

      const snapshot = await api("/api/v1/models/manager");
      expect(snapshot.status).toBe(200);
      expect(snapshot.json.modelConfigs).toHaveLength(1);
      expect(snapshot.json.localModels).toHaveLength(4);
      expect(snapshot.json.hardwareReport.overallTier).toBe("high");

      const delRes = await api(
        "/api/v1/models/config?provider=gemini&modelId=gemini-2.5-flash",
        { method: "DELETE" },
      );
      expect(delRes.status).toBe(200);
      expect(delRes.json.deleted).toBe(true);
    });

    it("rejects local download on HTTP API when hardware check fails (422)", async () => {
      currentProbe = makeProbe({
        totalRamGb: 2,
        availableRamGb: 0.6,
        freeDiskGb: 0.5,
      });

      const res = await api("/api/v1/models/local/download", {
        method: "POST",
        body: { modelId: "qwen3-0.6b" },
      });
      expect(res.status).toBe(422);
      expect(res.json.error).toBe("hardware_requirements_not_met");
      expect(Array.isArray(res.json.blockingReasons)).toBe(true);
    });

    it("auto-falls back to installed Qwen3-0.6B when API key is missing, and applies local model parameters", async () => {
      await localManager.startDownload("qwen3-0.6b");
      await new Promise((r) => setTimeout(r, 60));

      await api("/api/v1/models/config", {
        method: "PUT",
        body: {
          provider: "local",
          modelId: "qwen3-0.6b",
          parameters: {
            temperature: 0.35,
            maxTokens: 768,
            topP: 0.88,
            topK: 16,
            repeatPenalty: 1.15,
            contextLength: 4096,
          },
        },
      });

      // No Gemini key saved -> falls back to qwen3-0.6b seamlessly
      const chatRes = await api("/api/v1/chat/completions", {
        method: "POST",
        body: { message: "Hello without API key!" },
      });
      expect(chatRes.status).toBe(200);
      expect(chatRes.json.provider).toBe("local");
      expect(chatRes.json.model).toBe("qwen3-0.6b");
      expect(chatRes.json.fallbackInfo).toMatchObject({
        fallbackUsed: true,
        fromProvider: "gemini",
        reason: "missing_provider_key",
      });
      expect(chatRes.json.message.content).toContain(
        "Local Qwen3 (qwen3-0.6b)",
      );
      expect(capturedLocalRequests).toHaveLength(1);
      expect(capturedLocalRequests[0]?.temperature).toBe(0.35);
      expect(capturedLocalRequests[0]?.maxTokens).toBe(768);
      expect(capturedLocalRequests[0]?.topP).toBe(0.88);
      expect(capturedLocalRequests[0]?.modelPath).toBeTruthy();

      // Disable autoFallback -> returns 400 missing_provider_key
      await api("/api/v1/models/preferences", {
        method: "PATCH",
        body: { autoFallbackToLocal: false },
      });
      const blockedRes = await api("/api/v1/chat/completions", {
        method: "POST",
        body: { message: "Should fail without key when fallback disabled" },
      });
      expect(blockedRes.status).toBe(400);
      expect(blockedRes.json.error).toBe("missing_provider_key");
    });

    it("auto-falls back to Qwen3-0.6B when cloud provider hits 429 quota limit", async () => {
      await localManager.startDownload("qwen3-0.6b");
      await new Promise((r) => setTimeout(r, 60));

      const secretRes = await api("/api/v1/users/me/secrets", {
        method: "POST",
        body: { provider: "gemini", apiKey: "AIzaSyMockQuotaKey123456" },
      });
      expect(secretRes.status).toBe(201);
      failCloudWith429 = true;

      const chatRes = await api("/api/v1/chat/completions", {
        method: "POST",
        body: { message: "Test quota fallback" },
      });
      expect(chatRes.status).toBe(200);
      expect(capturedCloudRequests).toHaveLength(1);
      expect(capturedLocalRequests).toHaveLength(1);
      expect(chatRes.json.provider).toBe("local");
      expect(chatRes.json.fallbackInfo).toMatchObject({
        fallbackUsed: true,
        fromProvider: "gemini",
        reason: "rate_limit_exceeded",
      });

      // Also verify SSE streaming endpoint handles 429 quota fallback seamlessly
      const sseRes = await fetch(`${baseUrl}/api/v1/chat/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieHeader,
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({ message: "Test SSE quota fallback" }),
      });
      expect(sseRes.status).toBe(200);
      const sseBody = await sseRes.text();
      expect(sseBody).toContain("event: meta");
      expect(sseBody).toContain("rate_limit_exceeded");
      expect(sseBody).toContain("Local Qwen3 (qwen3-0.6b)");
      expect(sseBody).toContain("event: done");
    });

    it("runs directly on local provider with custom parameters when explicitly chosen", async () => {
      await localManager.startDownload("qwen3-0.6b");
      await new Promise((r) => setTimeout(r, 60));

      const chatRes = await api("/api/v1/chat/completions", {
        method: "POST",
        body: {
          message: "Direct local inference",
          provider: "local" satisfies AIProviderId,
          model: "qwen3-0.6b",
        },
      });
      expect(chatRes.status).toBe(200);
      expect(chatRes.json.provider).toBe("local");
      expect(chatRes.json.fallbackInfo).toBeUndefined();
      expect(capturedCloudRequests).toHaveLength(0);
    });
  });

  describe("4. Model Manager Vue UI (ConnectionsView)", () => {
    it("disables download button on incompatible hardware and allows parameter editing", async () => {
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = true;
      store.state.hardwareReport = evaluateHardwareAgainstCatalog(
        makeProbe({
          totalRamGb: 4,
          availableRamGb: 2,
          freeDiskGb: 2,
          logicalCores: 2,
          gpu: { detected: false, name: "CPU Only", vramGb: 0, backend: "cpu" },
        }),
      );
      store.state.localModels = store.state.localModels.map(
        (m): LocalModelItem => ({
          ...m,
          status: "not_downloaded",
          eligibility: store.state.hardwareReport!.modelEligibility[m.id]!,
        }),
      );

      const wrapper = mount(ConnectionsView);
      expect(wrapper.text()).toContain("Model Manager");
      expect(wrapper.text()).toContain("Host Hardware Readiness");

      // Verify separated API Key vs Local Model zones and interactive zone switcher tabs
      expect(wrapper.find("#mm-zone-nav").exists()).toBe(true);
      const apiZone = wrapper.find("#zone-api-key");
      const localZone = wrapper.find("#zone-local-model");
      expect(apiZone.exists()).toBe(true);
      expect(localZone.exists()).toBe(true);
      expect(apiZone.find("#api-key-vault-section").exists()).toBe(true);
      expect(apiZone.find(".providers-list").exists()).toBe(true);
      expect(localZone.find("#hardware-eval-card").exists()).toBe(true);
      expect(localZone.find("#local-resource-dashboard").exists()).toBe(true);
      expect(localZone.find(".local-models-grid").exists()).toBe(true);

      await wrapper.find("#mm-zone-tab-usage").trigger("click");
      expect(
        wrapper.find("#zone-usage-telemetry #model-usage-dashboard").exists(),
      ).toBe(true);

      await wrapper.find("#mm-zone-tab-api").trigger("click");
      expect(wrapper.find("#zone-api-key").exists()).toBe(true);
      expect(wrapper.find("#zone-local-model").exists()).toBe(false);

      await wrapper.find("#mm-zone-tab-local").trigger("click");
      expect(wrapper.find("#zone-api-key").exists()).toBe(false);
      expect(wrapper.find("#zone-local-model").exists()).toBe(true);

      await wrapper.find("#mm-zone-tab-all").trigger("click");
      expect(wrapper.find("#zone-api-key").exists()).toBe(true);
      expect(wrapper.find("#zone-local-model").exists()).toBe(true);

      const dl06Btn = wrapper.find('[id="download-local-qwen3-0.6b"]');
      const dl17Btn = wrapper.find('[id="download-local-qwen3-1.7b"]');
      expect(dl06Btn.exists()).toBe(true);
      expect(dl17Btn.exists()).toBe(true);
      expect((dl06Btn.element as HTMLButtonElement).disabled).toBe(false);
      expect((dl17Btn.element as HTMLButtonElement).disabled).toBe(true);

      // Open Configurations zone and save model inference parameters
      await wrapper.find("#mm-zone-tab-context").trigger("click");
      expect(wrapper.find("#configurations-model-params").exists()).toBe(true);
      await wrapper.find("#save-config-params-btn").trigger("click");
      await wrapper.vm.$nextTick();
      expect(store.state.modelConfigs.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe("5. ResourceSaverService Deterministic Optimization", () => {
    it("optimizes history, memories, attachments, and parameter caps when balanced/aggressive while leaving off untouched", () => {
      const svc = new ResourceSaverService();
      const history = Array.from({ length: 14 }, (_, idx) => ({
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        content: `Message #${idx + 1} with context payload text`,
      }));
      const memories = Array.from({ length: 10 }, (_, idx) => ({
        id: `mem_${idx}`,
        category: "fact" as const,
        content: `Memory item ${idx + 1} detail`,
        createdAt: new Date().toISOString(),
        confidence: 0.9,
      }));
      const params = {
        temperature: 0.7,
        maxTokens: 4096,
        topP: 0.9,
        contextLength: 16384,
      };

      const offRes = svc.optimizeChatContext({
        config: RESOURCE_SAVER_PRESETS.off,
        history,
        memories,
        candidateMemories: [],
        attachments: [],
        parameters: params,
      });
      expect(offRes.applied).toBe(false);
      expect(offRes.history).toHaveLength(14);
      expect(offRes.parameters.maxTokens).toBe(4096);

      const balRes = svc.optimizeChatContext(
        {
          config: RESOURCE_SAVER_PRESETS.balanced,
          history,
          memories,
          candidateMemories: [],
          attachments: [
            {
              id: "att_1",
              kind: "text",
              name: "big.md",
              textContent: "X".repeat(3500),
            },
          ],
          parameters: params,
        },
        "usr_saver",
      );
      expect(balRes.applied).toBe(true);
      expect(balRes.history).toHaveLength(10);
      expect(balRes.turnsTrimmed).toBe(4);
      expect(balRes.memories).toHaveLength(6);
      expect(balRes.memoriesTrimmed).toBe(4);
      expect(balRes.attachmentsCompacted).toBe(1);
      expect(balRes.parameters.maxTokens).toBe(1024);
      expect(balRes.parameters.contextLength).toBe(4096);
      expect(balRes.savedTokensEst).toBeGreaterThan(200);
      expect(svc.getRuntimeStats("usr_saver").turnsTrimmedCount).toBe(4);
    });
  });

  describe("6. Local Model Real-Time Resource Telemetry & Dashboard", () => {
    it("serves live RAM, GPU, storage, and sidecar telemetry on GET /api/v1/models/local/telemetry", async () => {
      const evaluator = new HardwareEvaluatorService(tmpDir, async () =>
        makeProbe(),
      );
      const localMgr = new LocalModelManagerService(
        db,
        tmpDir,
        evaluator,
        async () =>
          makeSyntheticGgufResponse(new TextEncoder().encode("GGUF_TELEMETRY")),
      );
      await localMgr.startDownload("qwen3-0.6b");
      for (
        let i = 0;
        i < 40 && !localMgr.getReadyModelPath("qwen3-0.6b");
        i++
      ) {
        await new Promise((r) => setTimeout(r, 25));
      }

      const monitor = new LocalResourceMonitorService(
        evaluator,
        localMgr,
        tmpDir,
        async () => ({
          detected: true,
          name: "NVIDIA GeForce RTX 4070",
          backend: "cuda",
          vramTotalMb: 12288,
          vramUsedMb: 3420,
          utilizationPct: 46,
          temperatureC: 58,
        }),
      );

      const srv = createServer({
        db,
        usePythonSidecar: false,
        enableMemoryScheduler: false,
        modelsDir: tmpDir,
        hardwareEvaluator: evaluator,
        localModelManager: localMgr,
        localResourceMonitor: monitor,
      });

      await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
      const port = (srv.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;

      try {
        const unauth = await fetch(`${base}/api/v1/models/local/telemetry`);
        expect(unauth.status).toBe(401);

        const reg = await fetch(`${base}/api/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "lrd@example.com",
            password: "Password123!",
            displayName: "LRD Tester",
          }),
        });
        const cookie =
          (reg.headers.get("set-cookie") || "").split(";")[0] || "";

        const res = await fetch(`${base}/api/v1/models/local/telemetry`, {
          headers: { Cookie: cookie },
        });
        expect(res.status).toBe(200);
        const snap = await res.json();
        expect(snap.ram.totalMb).toBeGreaterThan(0);
        expect(snap.ram.controlPlaneRssMb).toBeGreaterThan(0);
        expect(snap.gpu.name).toBe("NVIDIA GeForce RTX 4070");
        expect(snap.gpu.vramUsedMb).toBe(3420);
        expect(snap.gpu.utilizationPct).toBe(46);
        expect(snap.storage.readyModelsCount).toBe(1);
        expect(snap.storage.modelsBytes).toBeGreaterThan(0);

        const store = useAppStore();
        store.state.isAuthenticated = true;
        store.state.isGuest = false;
        store.state.localResourceTelemetry = {
          ...snap,
          runtime: {
            ...snap.runtime,
            loadedLocalModels: [
              {
                key: "qwen3-0.6b::4096",
                modelPath: "/tmp/models/Qwen3-0.6B-Q4_K_M.gguf",
                contextLength: 4096,
                idleSeconds: 12.5,
              },
            ],
          },
        };

        const wrapper = mount(ConnectionsView);
        expect(
          wrapper.find("#local-model-card-qwen3-4b-instruct-2507").exists(),
        ).toBe(true);
        expect(
          wrapper.find("#download-local-qwen3-4b-instruct-2507").exists(),
        ).toBe(true);
        expect(wrapper.find("#local-resource-dashboard").exists()).toBe(true);
        expect(wrapper.find("#lrd-ram-card").exists()).toBe(true);
        expect(wrapper.find("#lrd-gpu-card").text()).toContain("46%");
        expect(wrapper.find("#lrd-gpu-card").text()).toContain(
          "NVIDIA GeForce RTX 4070",
        );
        expect(wrapper.find("#lrd-storage-card").exists()).toBe(true);
        expect(wrapper.find("#local-resource-sparkline").exists()).toBe(true);
        expect(wrapper.find("#lrd-resident-strip").text()).toContain(
          "Qwen3-0.6B-Q4_K_M.gguf",
        );

        await wrapper.find("#local-res-live-toggle").trigger("click");
        expect(wrapper.find("#local-res-live-toggle").text()).toContain(
          "PAUSED",
        );

        // Verify deactivate endpoint unloads RAM and delete endpoint unloads RAM + removes file
        const deactRes = await fetch(`${base}/api/v1/models/local/deactivate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "X-CSRF-Token": "test-csrf",
          },
          body: JSON.stringify({ modelId: "qwen3-0.6b" }),
        });
        expect(deactRes.status).toBe(200);
        const deactJson = await deactRes.json();
        expect(deactJson.deactivated).toBe(true);
        expect(typeof deactJson.unloadedCount).toBe("number");

        const delRes = await fetch(`${base}/api/v1/models/local/qwen3-0.6b`, {
          method: "DELETE",
          headers: { Cookie: cookie, "X-CSRF-Token": "test-csrf" },
        });
        expect(delRes.status).toBe(200);
        const delJson = await delRes.json();
        expect(delJson.deleted).toBe(true);
        expect(typeof delJson.unloadedCount).toBe("number");
        expect(localMgr.getReadyModelPath("qwen3-0.6b")).toBeNull();
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    });
  });
});
