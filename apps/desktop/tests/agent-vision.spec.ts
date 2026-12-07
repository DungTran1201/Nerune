import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { mount, flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@vrm/app-core";
import { initSchema } from "../electron/server/database.js";
import {
  createManagedServer,
  type ServerRuntimeHandle,
} from "../electron/server/server.js";
import {
  HardwareEvaluatorService,
  type HardwareProbeData,
} from "../electron/server/services/hardware-evaluator.service.js";
import { resolvePythonRuntimeSpec } from "../electron/server/runtime/python-interpreter.js";
import { VisionModelManagerService } from "../electron/server/services/vision-model-manager.service.js";
import NavigationBar from "../src/components/NavigationBar.vue";
import AgentVisionView from "../src/workspace/views/AgentVisionView.vue";

function makeProbe(
  overrides: Partial<HardwareProbeData> = {},
): HardwareProbeData {
  return {
    cpuModel: "Test Vision CPU",
    logicalCores: 8,
    physicalCores: 4,
    arch: "x64",
    speedMhz: 3400,
    totalRamGb: 16,
    freeRamGb: 8,
    availableRamGb: 8,
    targetDir: "/tmp/models",
    freeDiskGb: 50,
    totalDiskGb: 500,
    gpu: {
      detected: false,
      name: "CPU Only",
      vramGb: 0,
      backend: "cpu",
    },
    ...overrides,
  };
}

function makeSyntheticOnnxResponse(bytes: Uint8Array): Response {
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

async function generateRealDetectionOnnx(
  targetPath: string,
): Promise<{ onnxPath: string; jpegBase64: string }> {
  const spec = await resolvePythonRuntimeSpec();
  if (!spec) {
    throw new Error("Python >=3.11 runtime required for real ONNX E2E test");
  }
  const pyScript = `
import base64, io, sys, numpy as np
from pathlib import Path
from PIL import Image
sys.path.insert(0, ${JSON.stringify(path.resolve(spec.runtimeSrcDir, "../tests"))})
from test_vision_yolo_engine import build_yolo_constant_onnx, make_jpeg_b64
det = np.zeros((1, 84, 256), dtype=np.float32)
det[0, :4, 0] = [160.0, 160.0, 100.0, 120.0]
det[0, 4 + 0, 0] = 0.92
build_yolo_constant_onnx(Path(${JSON.stringify(targetPath)}), [("output0", det)], input_size=320)
print(make_jpeg_b64(320, 240))
`;
  const jpegBase64 = await new Promise<string>((resolve, reject) => {
    execFile(
      spec.command,
      [...spec.prefixArgs, "-c", pyScript],
      {
        timeout: 15000,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONPATH: spec.runtimeSrcDir,
        },
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr || err.message));
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
  return { onnxPath: targetPath, jpegBase64 };
}

describe("F12 Agent Vision: YOLO Detection, Segmentation, Pose & Real-Time Evaluation", () => {
  let tmpDir: string;
  let db: DatabaseSync;
  let managed: ServerRuntimeHandle | null = null;
  let baseUrl: string;
  let cookie: string;
  let csrf: string;
  let visionManager: VisionModelManagerService;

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
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ycw-vision-test-"));
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
  });

  afterEach(async () => {
    if (managed) {
      await managed.dispose();
      managed = null;
    }
    try {
      db.close();
    } catch {}
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it("runs Migration 011 cleanly, validates custom ONNX imports, and gates downloads by hardware", async () => {
    const migRows = db
      .prepare(
        "SELECT version, name FROM schema_migrations ORDER BY version ASC",
      )
      .all() as Array<{ version: number; name: string }>;
    expect(
      migRows.some((r) => r.version === 11 && r.name === "011_agent_vision"),
    ).toBe(true);

    const lowSpecHw = new HardwareEvaluatorService(tmpDir, async () =>
      makeProbe({ totalRamGb: 2, availableRamGb: 0.2, logicalCores: 1 }),
    );
    const fakeBytes = new Uint8Array(128).fill(7);
    const lowMgr = new VisionModelManagerService(
      db,
      tmpDir,
      lowSpecHw,
      async () => makeSyntheticOnnxResponse(fakeBytes),
    );

    await expect(
      lowMgr.startDownload("usr_test", "yolo11n-detect"),
    ).rejects.toMatchObject({
      code: "hardware_requirements_not_met",
      httpStatus: 422,
    });

    // Reject path traversal & spoofed HTML
    expect(() => lowMgr.resolveSafeVisionPath("../evil.onnx")).toThrow();
    expect(() => lowMgr.resolveSafeVisionPath("bad.txt")).toThrow();

    const tinyPath = path.join(tmpDir, "tiny.onnx");
    await fsp.writeFile(tinyPath, "tiny", "utf8");
    await expect(
      lowMgr.importCustomModel({
        sourcePath: tinyPath,
        displayName: "Tiny",
        task: "detection",
      }),
    ).rejects.toMatchObject({ code: "invalid_onnx_size", httpStatus: 400 });

    const htmlPath = path.join(tmpDir, "spoof.onnx");
    await fsp.writeFile(
      htmlPath,
      "<html><body>not a valid onnx model binary file at all — padding over 64 bytes</body></html>",
      "utf8",
    );
    await expect(
      lowMgr.importCustomModel({
        sourcePath: htmlPath,
        displayName: "Spoof",
        task: "detection",
      }),
    ).rejects.toMatchObject({ code: "invalid_onnx_binary", httpStatus: 400 });

    const integrity = db.prepare("PRAGMA integrity_check;").get() as {
      integrity_check?: string;
    };
    expect(integrity.integrity_check).toBe("ok");
  });

  it("executes real Python ONNX sidecar load -> infer -> dashboard -> reset -> unload lifecycle", async () => {
    const hw = new HardwareEvaluatorService(tmpDir, async () => makeProbe());
    const syntheticOnnx = new Uint8Array(256).fill(1);
    visionManager = new VisionModelManagerService(db, tmpDir, hw, async () =>
      makeSyntheticOnnxResponse(syntheticOnnx),
    );

    managed = createManagedServer({
      db,
      modelsDir: tmpDir,
      hardwareEvaluator: hw,
      visionModelManager: visionManager,
      usePythonSidecar: true,
    });
    await new Promise<void>((resolve) => {
      managed!.server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = managed.server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "vision@local.test",
        password: "Password123!",
        displayName: "Vision Tester",
      }),
    });
    expect(regRes.status).toBe(201);
    const setCookie = regRes.headers.get("set-cookie") || "";
    cookie = setCookie.split(";")[0]!;
    const regJson = (await regRes.json()) as { csrfToken: string };
    csrf = regJson.csrfToken;

    // 1. List curated catalog (Detection, Segmentation, Pose)
    const listRes = await api("/api/v1/vision/models");
    expect(listRes.status).toBe(200);
    const tasks = new Set(listRes.json.models.map((m: any) => m.task));
    expect(tasks.has("detection")).toBe(true);
    expect(tasks.has("segmentation")).toBe(true);
    expect(tasks.has("pose")).toBe(true);

    // 2. Download & cancel lifecycle
    const dlRes = await api("/api/v1/vision/models/download", {
      method: "POST",
      body: { modelId: "yolo11n-seg" },
    });
    expect(dlRes.status).toBe(202);
    await new Promise((r) => setTimeout(r, 80));
    const listAfterDl = await api("/api/v1/vision/models");
    const segItem = listAfterDl.json.models.find(
      (m: any) => m.id === "yolo11n-seg",
    );
    expect(segItem.status).toBe("ready");

    // 3. Per-model parameter clamping & persistence
    const cfgRes = await api("/api/v1/vision/models/config", {
      method: "PUT",
      body: {
        modelId: "yolo11n-seg",
        isActive: true,
        parameters: {
          confidenceThreshold: 1.5, // clamped to 0.95
          iouThreshold: 0.5,
          inputSize: 416,
          maskAlpha: 0.7,
        },
      },
    });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.json.config.parameters.confidenceThreshold).toBe(0.95);
    expect(cfgRes.json.config.parameters.inputSize).toBe(416);

    // 4. Import real ONNX model & run real Python sidecar inference
    const rawOnnxFile = path.join(tmpDir, "real-detect.onnx");
    const { jpegBase64 } = await generateRealDetectionOnnx(rawOnnxFile);

    const impRes = await api("/api/v1/vision/models/import", {
      method: "POST",
      body: {
        sourcePath: rawOnnxFile,
        displayName: "Custom YOLO Detect",
        task: "detection",
      },
    });
    expect(impRes.status).toBe(201);
    const customId = impRes.json.model.id as string;

    const loadRes = await api("/api/v1/vision/runtime/load", {
      method: "POST",
      body: { modelId: customId },
    });
    expect(loadRes.status).toBe(200);
    expect(loadRes.json.loadResult.loaded).toBe(true);

    const inferRes = await api("/api/v1/vision/infer", {
      method: "POST",
      body: {
        modelId: customId,
        imageBase64: jpegBase64,
        parameters: { inputSize: 320, confidenceThreshold: 0.35 },
      },
    });
    expect(inferRes.status).toBe(200);
    expect(inferRes.json.dropped).toBe(false);
    expect(inferRes.json.result.detections.length).toBe(1);
    expect(inferRes.json.result.detections[0].label).toBe("person");
    expect(inferRes.json.dashboard.summary.totalFrames).toBe(1);
    expect(inferRes.json.dashboard.summary.currentRssMb).toBeGreaterThan(0);

    // 5. Commit evaluation run & reset
    const resetRes = await api("/api/v1/vision/eval/reset", {
      method: "POST",
      body: { commitRun: true },
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.json.committedRun.framesProcessed).toBe(1);
    expect(resetRes.json.dashboard.runHistory.length).toBe(1);

    // 6. Unload model (0 MB active model RAM)
    const unloadRes = await api("/api/v1/vision/runtime/unload", {
      method: "POST",
      body: {},
    });
    expect(unloadRes.status).toBe(200);
    expect(unloadRes.json.unloadResult.unloaded).toBe(true);
    expect(unloadRes.json.dashboard.summary.isModelLoaded).toBe(false);
  }, 30000);

  it("renders AgentVisionView, filters models, cleans up camera tracks on unmount, and remains isolated from ChatView", async () => {
    const store = useAppStore();
    store.state.isAuthenticated = true;
    store.state.isGuest = false;
    store.state.windowMode = "combined";
    store.state.menubarDock = "floating";
    store.state.currentTab = "vision";

    // Mock navigator.mediaDevices with track.stop() spy
    const stopSpy = vi.fn();
    const mockStream = {
      getTracks: () => [{ stop: stopSpy }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          {
            deviceId: "cam-1",
            kind: "videoinput",
            label: "Built-in Webcam",
          },
        ]),
        getUserMedia: vi.fn(async () => mockStream),
      },
    });

    // Verify NavigationBar shows Agent Vision tab
    const nav = mount(NavigationBar);
    expect(nav.find("#nav-tab-vision").exists()).toBe(true);
    expect(nav.find("#nav-tab-vision").text()).toContain("Agent Vision");
    nav.unmount();

    // Verify AgentVisionView mounts with Detection/Segmentation/Pose models & Dashboard
    const wrapper = mount(AgentVisionView);
    await flushPromises();

    expect(wrapper.find("#agent-vision-view").exists()).toBe(true);
    expect(wrapper.find("#vision-eval-dashboard").exists()).toBe(true);
    expect(wrapper.text()).toContain("Standalone · Not Linked to Chat");

    // Filter to Pose task
    await wrapper.find("#vision-task-tab-pose").trigger("click");
    const visibleCards = wrapper.findAll(".vision-model-card");
    expect(visibleCards.length).toBeGreaterThan(0);
    expect(
      visibleCards.every((c) => c.text().toLowerCase().includes("pose")),
    ).toBe(true);

    // Start camera and verify track.stop() is called on Stop and on Unmount
    await wrapper.find("#vision-start-camera-btn").trigger("click");
    await flushPromises();
    expect(wrapper.find("#vision-stop-camera-btn").exists()).toBe(true);

    await wrapper.find("#vision-stop-camera-btn").trigger("click");
    expect(stopSpy).toHaveBeenCalledTimes(1);

    // Start again and unmount -> must auto-stop camera tracks
    await wrapper.find("#vision-start-camera-btn").trigger("click");
    await flushPromises();
    wrapper.unmount();
    expect(stopSpy).toHaveBeenCalledTimes(2);

    // Confirm ChatView has zero Agent Vision / YOLO coupling
    const chatSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/workspace/views/ChatView.vue"),
      "utf8",
    );
    expect(chatSrc.toLowerCase()).not.toContain("agentvision");
    expect(chatSrc.toLowerCase()).not.toContain("vision/infer");
  });
});
