import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useAppStore } from "@vrm/app-core";
import {
  SOLARIS_SCREEN_TOOL_DEFINITIONS,
  SOLARIS_VISION_TOOL_DEFINITIONS,
} from "@vrm/shared";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { CompanionRepository } from "../electron/server/companion-repository.js";
import { ToolExecutor } from "../electron/server/tool-executor.js";
import { ContextComposerService } from "../electron/server/services/context-composer.service.js";
import { AgentRuntimeResolverService } from "../electron/server/services/agent-runtime-resolver.service.js";
import { HardwareEvaluatorService } from "../electron/server/services/hardware-evaluator.service.js";
import { LocalModelManagerService } from "../electron/server/services/local-model-manager.service.js";
import { VisionModelManagerService } from "../electron/server/services/vision-model-manager.service.js";
import { VisionEvaluationService } from "../electron/server/services/vision-evaluation.service.js";
import { createServer } from "../electron/server/server.js";
import type { AIRuntimeGateway } from "../electron/server/runtime/ai-runtime-gateway.js";
import { ToolDefinitionRegistry } from "../electron/server/tool-library/infrastructure/tool-definition-registry.js";
import { ToolLibraryRepository } from "../electron/server/tool-library/infrastructure/tool-library-repository.js";
import { ToolConfigurationService } from "../electron/server/tool-library/application/tool-configuration.service.js";
import { ToolTestService } from "../electron/server/tool-library/application/tool-test.service.js";
import { AgentSolarisBridgeService } from "../electron/server/tool-library/application/agent-solaris-bridge.service.js";
import { SolarisDirectoryGrantRegistry } from "../electron/server/tool-library/security/directory-grant-service.js";
import { F12VisionAdapterService } from "../electron/server/tool-library/vision/f12-vision-adapter.service.js";
import {
  OcrService,
  type OcrBackendAdapter,
} from "../electron/server/tool-library/vision/ocr.service.js";
import {
  ScreenCaptureService,
  type ScreenCaptureDriver,
} from "../electron/server/tool-library/screen/screen-capture.service.js";
import { buildLiveAgentBundle } from "../src/workspace/galaxy/application/agent-resource-mapper.js";
import { loadAgentGalaxy } from "../src/workspace/galaxy/application/galaxy-fixture-loader.js";
import StarSystemWorkbench from "../src/workspace/components/galaxy/StarSystemWorkbench.vue";
import ToolInspector from "../src/workspace/components/galaxy/ToolInspector.vue";

// Minimal valid 1x1 PNG buffer (bytes with distinct IHDR dimensions/header)
function makeFakePng(width = 640, height = 360, fillByte = 0x11): Buffer {
  const buf = Buffer.alloc(64, fillByte);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  buf[4] = 0x0d;
  buf[5] = 0x0a;
  buf[6] = 0x1a;
  buf[7] = 0x0a;
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("SOLARIS Computer Vision & Screen Understanding Tools (ADR-0023)", () => {
  enableAutoUnmount(afterEach);

  let db: DatabaseSync;
  let tempDir: string;
  let authService: AuthService;
  let companionRepo: CompanionRepository;
  let toolExecutor: ToolExecutor;
  let hardwareEvaluator: HardwareEvaluatorService;
  let visionManager: VisionModelManagerService;
  let visionEval: VisionEvaluationService;
  let grantReader: SolarisDirectoryGrantRegistry;
  let registry: ToolDefinitionRegistry;
  let libraryRepo: ToolLibraryRepository;
  let configService: ToolConfigurationService;
  let screenCaptureService: ScreenCaptureService;
  let userAId: string;
  let userBId: string;
  let tokenA: string;
  let csrfA: string;
  let tokenB: string;
  let csrfB: string;
  let agentAId: string;
  let agentBId: string;

  const mockGateway: AIRuntimeGateway = {
    name: "mock-f12-onnx",
    getHealth: async () => ({
      status: "healthy" as const,
      uptimeSeconds: 10,
      activeRequests: 0,
      queuedRequests: 0,
      maxConcurrentRequests: 4,
    }),
    testProviderConnection: async () => ({
      success: true,
      availableModels: [],
      latencyMs: 1,
    }),
    executeChatTurn: async () => {
      throw new Error("not used");
    },
    dispose: async () => {},
    visionLoadModel: vi.fn(async (input) => ({
      loaded: true,
      modelId: input.modelId,
      task: input.task,
      executionProvider: "CPUExecutionProvider" as const,
      rssMb: 192,
      modelRamMb: 48,
      loadTimeMs: 12,
    })),
    visionUnloadModel: vi.fn(async () => ({
      unloaded: true,
      previousModelId: null,
      rssMb: 120,
      reclaimedMb: 48,
    })),
    visionInferFrame: vi.fn(async (input) => ({
      requestId: "req_mock_1",
      modelId: input.modelId,
      task: input.task,
      frameWidth: 640,
      frameHeight: 480,
      executionProvider: "CPUExecutionProvider" as const,
      timings: {
        preprocessMs: 4,
        inferenceMs: 18,
        postprocessMs: 3,
        totalMs: 25,
      },
      rssMb: 196,
      modelRamMb: 48,
      timestamp: new Date().toISOString(),
      detections:
        input.task === "detection"
          ? [
              {
                label: "laptop",
                classId: 63,
                confidence: 0.91,
                bbox: { x1: 64, y1: 96, x2: 384, y2: 288 },
              },
            ]
          : input.task === "segmentation"
            ? [
                {
                  label: "window_panel",
                  classId: 1,
                  confidence: 0.88,
                  bbox: { x1: 32, y1: 24, x2: 512, y2: 360 },
                  polygon: [
                    [0.05, 0.05],
                    [0.85, 0.05],
                    [0.85, 0.75],
                  ] as Array<[number, number]>,
                },
              ]
            : [
                {
                  label: "person",
                  classId: 0,
                  confidence: 0.95,
                  bbox: { x1: 128, y1: 48, x2: 384, y2: 432 },
                  keypoints: [
                    {
                      index: 0,
                      name: "nose",
                      x: 0.4,
                      y: 0.18,
                      confidence: 0.96,
                    },
                  ],
                },
              ],
    })),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nerune-vis-scr-"));
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);

    authService = new AuthService(db);
    const regA = await authService.register(
      "vision-a@nerune.local",
      "StrongPassphrase!123",
      "Vision A",
    );
    const regB = await authService.register(
      "vision-b@nerune.local",
      "StrongPassphrase!123",
      "Vision B",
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
    const agentA = companionRepo.getActiveAgent(userAId)!;
    agentAId = agentA.id;
    agentBId = companionRepo.createAgent(userAId, {
      name: "Screen Reviewer",
      role: "QA Reviewer",
      description: "Separate agent without shared ephemeral capture access",
      personality: "Thorough",
      conversationalStyle: "Direct",
      systemInstructions: "Inspect only owned captures",
    }).id;

    toolExecutor = new ToolExecutor(companionRepo);
    hardwareEvaluator = new HardwareEvaluatorService(tempDir);
    visionManager = new VisionModelManagerService(
      db,
      tempDir,
      hardwareEvaluator,
    );
    visionEval = new VisionEvaluationService(db);
    grantReader = new SolarisDirectoryGrantRegistry();
    registry = new ToolDefinitionRegistry();
    libraryRepo = new ToolLibraryRepository(db);
    configService = new ToolConfigurationService(registry, libraryRepo);

    let captureTick = 0;
    const mockCaptureDriver: ScreenCaptureDriver = {
      captureSource: vi.fn(async (sourceId) => {
        captureTick += 1;
        return {
          pngBuffer: makeFakePng(1280, 720, captureTick === 1 ? 0x15 : 0x77),
          width: 1280,
          height: 720,
          sourceName: `Window (${sourceId})`,
        };
      }),
    };
    screenCaptureService = new ScreenCaptureService(mockCaptureDriver);
  });

  afterEach(() => {
    screenCaptureService.dispose();
    db.close();
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  function buildBridge(ocrService: OcrService) {
    const f12Vision = new F12VisionAdapterService(
      visionManager,
      visionEval,
      mockGateway,
    );
    const testService = new ToolTestService(
      registry,
      configService,
      libraryRepo,
      grantReader,
      companionRepo.autonomousMemory,
      f12Vision,
      ocrService,
      screenCaptureService,
    );
    return new AgentSolarisBridgeService(
      companionRepo,
      libraryRepo,
      registry,
      testService,
      grantReader,
      companionRepo.autonomousMemory,
    );
  }

  function registerDummyReadyModel(
    modelId: string,
    task: "detection" | "segmentation" | "pose",
    fileName: string,
  ) {
    const modelPath = path.join(tempDir, fileName);
    const size = 1024 * 64;
    fs.writeFileSync(modelPath, Buffer.alloc(size, 0x42));
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR REPLACE INTO vision_models (
        id, display_name, family, task, file_name, local_path,
        size_bytes, downloaded_bytes, status, is_custom, installed_at, updated_at
      ) VALUES (?, ?, 'yolo11', ?, ?, ?, ?, ?, 'ready', 1, ?, ?)`,
    ).run(modelId, modelId, task, fileName, modelPath, size, size, now, now);
  }

  it("registers all 10 Vision and Screen tools with schemas, presets, and real handlers", () => {
    expect(SOLARIS_VISION_TOOL_DEFINITIONS).toHaveLength(5);
    expect(SOLARIS_SCREEN_TOOL_DEFINITIONS).toHaveLength(5);

    for (const def of [
      ...SOLARIS_VISION_TOOL_DEFINITIONS,
      ...SOLARIS_SCREEN_TOOL_DEFINITIONS,
    ]) {
      expect(def.inputSchema.length).toBeGreaterThan(0);
      expect(def.outputSchema.length).toBeGreaterThan(0);
      expect(def.configSchema.length).toBeGreaterThan(0);
      expect(def.presets.length).toBeGreaterThan(0);
      expect(registry.getRegistration(def.id)?.handler).toBeTypeOf("function");
    }
  });

  it("reuses F12 Vision ONNX models for detection, segmentation, and pose without auto-downloading missing models", async () => {
    const bridge = buildBridge(new OcrService([]));
    bridge.bindTool(userAId, agentAId, { toolId: "vision_detect_objects" });
    bridge.bindTool(userAId, agentAId, { toolId: "vision_segment_image" });
    bridge.bindTool(userAId, agentAId, { toolId: "vision_estimate_pose" });

    const pngB64 = makeFakePng(640, 480).toString("base64");

    // 1. Before any F12 model is ready: fails explicitly without triggering download
    const missingRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "vision_detect_objects",
      { imageBase64: pngB64 },
    );
    expect(missingRes.success).toBe(false);
    expect(missingRes.error?.message).toContain("No ready F12 ONNX model");

    // 2. Register ready detection, segmentation, and pose models cleanly
    registerDummyReadyModel("yolo11n-det", "detection", "yolo11n-det.onnx");
    registerDummyReadyModel("yolo11n-seg", "segmentation", "yolo11n-seg.onnx");
    registerDummyReadyModel("yolo11n-pose", "pose", "yolo11n-pose.onnx");

    const detRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "vision_detect_objects",
      { imageBase64: pngB64, confidenceThreshold: 0.4 },
    );
    expect(detRes.success).toBe(true);
    expect((detRes.result as any).count).toBe(1);
    expect((detRes.result as any).detections[0].label).toBe("laptop");

    const segRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "vision_segment_image",
      { imageBase64: pngB64 },
    );
    expect(segRes.success).toBe(true);
    expect((segRes.result as any).segments[0].polygon).toHaveLength(3);

    const poseRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "vision_estimate_pose",
      { imageBase64: pngB64 },
    );
    expect(poseRes.success).toBe(true);
    expect((poseRes.result as any).poses[0].keypoints[0].name).toBe("nose");
    expect(mockGateway.visionInferFrame).toHaveBeenCalledTimes(3);
    expect(visionEval.getLoadedModelId()).toBe("yolo11n-pose");

    // 3. F08 ToolExecutor must stay isolated from F13 Vision tools (ADR-0020)
    const f08Reject = await toolExecutor.execute(
      userAId,
      "vision_detect_objects",
      {
        toolId: "vision_detect_objects",
        agentId: agentAId,
        args: {},
      },
    );
    expect(f08Reject.success).toBe(false);
    expect(f08Reject.error?.code).toBe("unknown_tool");
  });

  it("uses real OCR backend when available and reports explicit needs-config instead of faking OCR when absent", async () => {
    const pngB64 = makeFakePng(800, 600).toString("base64");

    // Unavailable OCR -> strict needs-config error on vision_read_text & honest summary in vision_analyze_image
    const noOcrBridge = buildBridge(new OcrService([]));
    noOcrBridge.bindTool(userAId, agentAId, { toolId: "vision_read_text" });
    noOcrBridge.bindTool(userAId, agentAId, { toolId: "vision_analyze_image" });

    const failOcr = await noOcrBridge.executeForAgent(
      userAId,
      agentAId,
      "vision_read_text",
      { imageBase64: pngB64 },
    );
    expect(failOcr.success).toBe(false);
    expect(failOcr.error?.message).toContain("needs-config");

    const analyzeMissing = await noOcrBridge.executeForAgent(
      userAId,
      agentAId,
      "vision_analyze_image",
      { imageBase64: pngB64 },
    );
    expect(analyzeMissing.success).toBe(true);
    expect((analyzeMissing.result as any).ocrText).toBe("");
    expect((analyzeMissing.result as any).capabilityStatus.ocr.status).toBe(
      "needs-config",
    );
    expect(
      (analyzeMissing.result as any).capabilityStatus.detection.status,
    ).toBe("needs-config");

    // Real OCR adapter -> extracts structured lines & coordinates
    const mockOcrBackend: OcrBackendAdapter = {
      id: "winrt-ocr",
      isAvailable: async () => true,
      recognize: async (_buf, language) => ({
        engine: "winrt-ocr",
        language,
        text: "File  Edit  View\nSave Workspace Changes",
        lines: [
          {
            text: "File  Edit  View",
            bbox: { x: 10, y: 12, width: 180, height: 22 },
            words: [
              { text: "File", bbox: { x: 10, y: 12, width: 40, height: 22 } },
            ],
          },
          {
            text: "Save Workspace Changes",
            bbox: { x: 120, y: 310, width: 220, height: 26 },
            words: [],
          },
        ],
        durationMs: 14,
      }),
    };
    const ocrBridge = buildBridge(new OcrService([mockOcrBackend]));
    ocrBridge.bindTool(userAId, agentAId, { toolId: "vision_read_text" });

    const okOcr = await ocrBridge.executeForAgent(
      userAId,
      agentAId,
      "vision_read_text",
      { imageBase64: pngB64 },
    );
    expect(okOcr.success).toBe(true);
    expect((okOcr.result as any).engine).toBe("winrt-ocr");
    expect((okOcr.result as any).lineCount).toBe(2);
    expect((okOcr.result as any).text).toContain("Save Workspace Changes");
  });

  it("enforces one-shot Screen Grants, agent buffer ownership, diff comparison, and SQLite payload redaction", async () => {
    const fakeOcr: OcrBackendAdapter = {
      id: "winrt-ocr",
      isAvailable: async () => true,
      recognize: async (buf, language) => {
        const isFrameB = buf[30] === 0x77;
        return {
          engine: "winrt-ocr",
          language,
          text: isFrameB
            ? "Header\nNew Alert Banner"
            : "Header\nDashboard Idle",
          lines: [
            {
              text: "Header",
              bbox: { x: 20, y: 20, width: 100, height: 24 },
              words: [],
            },
            {
              text: isFrameB ? "New Alert Banner" : "Dashboard Idle",
              bbox: { x: 100, y: 360, width: 220, height: 24 },
              words: [],
            },
          ],
          durationMs: 9,
        };
      },
    };
    const bridge = buildBridge(new OcrService([fakeOcr]));

    for (const id of [
      "screen_capture",
      "screen_read_text",
      "screen_detect_elements",
      "screen_understand",
      "screen_compare",
    ]) {
      bridge.bindTool(userAId, agentAId, { toolId: id });
    }
    bridge.bindTool(userAId, agentBId, { toolId: "screen_read_text" });

    const grantA = screenCaptureService.registerGrant({
      userId: userAId,
      sourceId: "window:101",
      sourceName: "Nerune Desktop",
      sourceKind: "window",
    });
    const grantB = screenCaptureService.registerGrant({
      userId: userBId,
      sourceId: "screen:0",
      sourceName: "Bob Display",
      sourceKind: "screen",
    });

    // User A cannot use User B's screen grant
    const crossUserCapture = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_capture",
      { screenGrantId: grantB.grantId },
    );
    expect(crossUserCapture.success).toBe(false);
    expect(crossUserCapture.error?.code).toBe("permission_denied");

    // One-shot capture A1
    const cap1 = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_capture",
      { screenGrantId: grantA.grantId, includeBase64: false },
    );
    expect(cap1.success).toBe(true);
    const captureIdA = (cap1.result as any).captureId as string;
    expect((cap1.result as any).retainedOnDisk).toBe(false);

    // Agent B cannot inspect Agent A's ephemeral capture handle
    const crossAgentRead = await bridge.executeForAgent(
      userAId,
      agentBId,
      "screen_read_text",
      { captureId: captureIdA },
    );
    expect(crossAgentRead.success).toBe(false);
    expect(crossAgentRead.error?.code).toBe("permission_denied");

    // Agent A reads text, detects elements, and understands screen layout
    const readRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_read_text",
      { captureId: captureIdA },
    );
    expect(readRes.success).toBe(true);
    expect((readRes.result as any).text).toContain("Dashboard Idle");

    const elemRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_detect_elements",
      { captureId: captureIdA },
    );
    expect(elemRes.success).toBe(true);
    expect((elemRes.result as any).count).toBeGreaterThanOrEqual(2);

    const understandRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_understand",
      { captureId: captureIdA },
    );
    expect(understandRes.success).toBe(true);
    expect((understandRes.result as any).layoutZones[0].sampleLines).toContain(
      "Header",
    );

    // Capture frame B and compare
    const cap2 = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_capture",
      { screenGrantId: grantA.grantId },
    );
    const captureIdB = (cap2.result as any).captureId as string;
    const compareRes = await bridge.executeForAgent(
      userAId,
      agentAId,
      "screen_compare",
      { captureIdA, captureIdB, gridSize: 8 },
    );
    expect(compareRes.success).toBe(true);
    expect((compareRes.result as any).changedRatio).toBeGreaterThan(0);
    expect((compareRes.result as any).textDiff.addedLines).toContain(
      "New Alert Banner",
    );
    expect((compareRes.result as any).textDiff.removedLines).toContain(
      "Dashboard Idle",
    );

    // Raw OCR / screen text must be redacted in SQLite run history
    const runs = libraryRepo.listTestRuns(userAId, "screen_read_text");
    expect(runs.length).toBeGreaterThanOrEqual(1);
    const serializedSummary = JSON.stringify(runs[0]?.resultSummary ?? {});
    expect(serializedSummary).not.toContain("Dashboard Idle");
    expect(serializedSummary).toContain("textPreviewChars");
  });

  it("exposes screen grants, status endpoints, runtime resolver, and Computer Vision / Screen Understanding Galaxy UI", async () => {
    const server = createServer({
      db,
      screenCaptureService,
      ocrService: new OcrService([]),
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const registerGrantRes = await fetch(
        `${base}/api/v1/tool-library/screen-grants`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${tokenA}`,
            "X-CSRF-Token": csrfA,
          },
          body: JSON.stringify({
            sourceId: "screen:0:0",
            sourceName: "Primary Display",
            sourceKind: "screen",
          }),
        },
      );
      expect(registerGrantRes.status).toBe(201);
      const grantData = (await registerGrantRes.json()) as any;
      expect(grantData.grant.grantId).toMatch(/^scrg_/);

      // User B sees 0 grants from User A and cannot revoke User A's grant
      const listB = await fetch(`${base}/api/v1/tool-library/screen-grants`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(((await listB.json()) as any).grants).toHaveLength(0);

      const revokeB = await fetch(
        `${base}/api/v1/tool-library/screen-grants/${encodeURIComponent(grantData.grant.grantId)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${tokenB}`,
            "X-CSRF-Token": csrfB,
          },
        },
      );
      expect(((await revokeB.json()) as any).revoked).toBe(false);

      // Status endpoint reports honest needs-config for missing OCR/YOLO
      const statusRes = await fetch(
        `${base}/api/v1/tool-library/vision-ocr-status`,
        {
          headers: { Authorization: `Bearer ${tokenA}` },
        },
      );
      expect(statusRes.status).toBe(200);
      const statusBody = (await statusRes.json()) as any;
      expect(statusBody.ocr.status).toBe("needs-config");
      expect(statusBody.vision.detection.ready).toBe(false);

      // Galaxy domain & UI verify Computer Vision and Screen Understanding Planets + Satellites
      const bridge = buildBridge(new OcrService([]));
      bridge.bindTool(userAId, agentAId, { toolId: "vision_detect_objects" });
      bridge.bindTool(userAId, agentAId, { toolId: "screen_capture" });

      const localMgr = new LocalModelManagerService(
        db,
        tempDir,
        hardwareEvaluator,
      );
      const composer = new ContextComposerService(
        companionRepo,
        toolExecutor,
        undefined,
        bridge,
      );
      const resolver = new AgentRuntimeResolverService(
        companionRepo,
        toolExecutor,
        composer,
        authService,
        localMgr,
        bridge,
      );
      const effective = resolver.resolveEffectiveConfiguration(
        userAId,
        agentAId,
      );
      expect(effective.allowedTools.map((t) => t.name)).toContain(
        "vision_detect_objects",
      );
      expect(effective.allowedTools.map((t) => t.name)).toContain(
        "screen_capture",
      );

      const agent = companionRepo.getAgentById(userAId, agentAId)!;
      const bindings = bridge.listBindings(userAId, agentAId);
      const galaxy = loadAgentGalaxy({
        liveAgents: [agent],
        liveSkills: companionRepo.listSkills(userAId),
        liveRules: companionRepo.listRules(userAId),
        liveTools: companionRepo.listTools(userAId),
        solarisCatalogTools: registry.listTools(),
        solarisBindings: bindings,
      });
      const planets = galaxy.systems[0]!.planets;
      const visionPlanet = planets.find(
        (p) => p.category === "Computer Vision",
      );
      const screenPlanet = planets.find(
        (p) => p.category === "Screen Understanding",
      );
      expect(visionPlanet).toBeTruthy();
      expect(screenPlanet).toBeTruthy();
      expect(
        visionPlanet!.tools.some((s) => s.tool.id === "vision_detect_objects"),
      ).toBe(true);
      expect(
        screenPlanet!.tools.some((s) => s.tool.id === "screen_capture"),
      ).toBe(true);

      const store = useAppStore();
      store.state.agents = [agent];
      store.state.solarisTools = registry.listTools();
      store.state.agentSolarisBindings = bindings;

      const workbench = mount(StarSystemWorkbench, {
        props: {
          system: galaxy.systems[0]!,
          bundle: buildLiveAgentBundle({
            agent,
            skills: [],
            rules: [],
            tools: companionRepo.listTools(userAId),
            solarisTools: registry.listTools(),
            solarisBindings: bindings,
          }),
          effectiveConfig: effective,
          activeTab: "tools",
          focusedAgentId: agentAId,
          activeAgentId: agentAId,
          conversationAgentId: agentAId,
          isDemo: false,
        },
        global: {
          mocks: { $t: (k: string) => k },
        },
      });
      expect(workbench.text()).toContain("Computer Vision");
      expect(workbench.text()).toContain("Screen Understanding");

      const inspector = mount(ToolInspector, {
        props: {
          satellite: screenPlanet!.tools.find(
            (s) => s.tool.id === "screen_capture",
          )!,
          planetName: "Screen Understanding",
          agentId: agentAId,
        },
      });
      expect(inspector.text()).toContain("Screen Capture");
    } finally {
      server.close();
    }
  });
});
