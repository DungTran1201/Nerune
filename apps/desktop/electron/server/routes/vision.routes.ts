import type { VisionTaskType } from "@vrm/platform-contracts";
import { sanitizeVisionModelParameters } from "@vrm/shared";
import type { HttpRequestContext } from "../http/http-helpers.js";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import type { VisionEvaluationService } from "../services/vision-evaluation.service.js";
import {
  VisionModelError,
  type VisionModelManagerService,
} from "../services/vision-model-manager.service.js";
import { createLogger } from "../services/logger.js";

const logger = createLogger("VisionRoutes");

const VALID_TASKS = new Set<VisionTaskType>([
  "detection",
  "segmentation",
  "pose",
]);

const inFlightInferenceByUser = new Set<string>();

export async function handleVisionRoutes(
  ctx: HttpRequestContext,
  runtime: RuntimeLifecycleManager,
  visionManager: VisionModelManagerService,
  visionEval: VisionEvaluationService,
): Promise<boolean> {
  const {
    method,
    pathname,
    body,
    rateHeaders,
    sessionUser,
    sendJson,
    sendError,
  } = ctx;
  if (!sessionUser) return false;
  if (!pathname.startsWith("/api/v1/vision")) return false;
  const userId = sessionUser.user.id;

  try {
    if (method === "GET" && pathname === "/api/v1/vision/models") {
      const refresh = ctx.url.searchParams.get("refresh") === "1";
      const list = await visionManager.listModels(
        userId,
        visionEval.getLoadedModelId(),
        refresh,
      );
      sendJson(
        200,
        {
          models: list.models,
          activeModelId: list.activeModelId,
          loadedModelId: visionEval.getLoadedModelId(),
          configs: list.configs,
          hardwareReport: list.hardwareReport,
          dashboard: visionEval.buildSnapshot(userId),
        },
        rateHeaders,
      );
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/models/download") {
      const modelId =
        typeof body?.modelId === "string" ? body.modelId.trim() : "";
      if (!modelId) {
        sendError(400, "invalid_payload", "modelId is required");
        return true;
      }
      const model = await visionManager.startDownload(userId, modelId);
      sendJson(202, { model }, rateHeaders);
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/models/cancel") {
      const modelId =
        typeof body?.modelId === "string" ? body.modelId.trim() : "";
      if (!modelId) {
        sendError(400, "invalid_payload", "modelId is required");
        return true;
      }
      const cancelled = visionManager.cancelDownload(modelId);
      sendJson(200, { cancelled, modelId }, rateHeaders);
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/models/import") {
      const sourcePath =
        typeof body?.sourcePath === "string" ? body.sourcePath.trim() : "";
      const displayName =
        typeof body?.displayName === "string" ? body.displayName.trim() : "";
      const task = body?.task as VisionTaskType;
      if (!sourcePath || !VALID_TASKS.has(task)) {
        sendError(
          400,
          "invalid_payload",
          "sourcePath and valid task (detection | segmentation | pose) are required",
        );
        return true;
      }
      const model = await visionManager.importCustomModel({
        sourcePath,
        displayName,
        task,
      });
      sendJson(201, { model }, rateHeaders);
      return true;
    }

    if (method === "DELETE" && pathname.startsWith("/api/v1/vision/models/")) {
      const modelId = decodeURIComponent(
        pathname.slice("/api/v1/vision/models/".length),
      ).trim();
      if (!modelId || modelId === "config") {
        return false;
      }
      if (
        visionEval.getLoadedModelId() === modelId &&
        runtime.gateway.visionUnloadModel
      ) {
        const unloaded = await runtime.gateway
          .visionUnloadModel({ reason: "MODEL_DELETED" })
          .catch(() => null);
        visionEval.markModelUnloaded(userId, unloaded?.rssMb ?? 0);
      }
      await visionManager.deleteModel(modelId);
      sendJson(200, { deleted: true, modelId }, rateHeaders);
      return true;
    }

    if (method === "PUT" && pathname === "/api/v1/vision/models/config") {
      const modelId =
        typeof body?.modelId === "string" ? body.modelId.trim() : "";
      if (!modelId) {
        sendError(400, "invalid_payload", "modelId is required");
        return true;
      }
      const config = visionManager.saveModelParameters(
        userId,
        modelId,
        body?.parameters || {},
        typeof body?.isActive === "boolean" ? body.isActive : undefined,
      );
      sendJson(200, { config }, rateHeaders);
      return true;
    }

    if (method === "DELETE" && pathname === "/api/v1/vision/models/config") {
      const modelId =
        ctx.url.searchParams.get("modelId") ||
        (typeof body?.modelId === "string" ? body.modelId : "");
      if (!modelId.trim()) {
        sendError(400, "invalid_payload", "modelId is required");
        return true;
      }
      const config = visionManager.resetModelParameters(userId, modelId.trim());
      sendJson(200, { config }, rateHeaders);
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/runtime/load") {
      const modelId =
        typeof body?.modelId === "string" ? body.modelId.trim() : "";
      if (!modelId) {
        sendError(400, "invalid_payload", "modelId is required");
        return true;
      }
      const ready = visionManager.getReadyModel(modelId);
      if (!ready) {
        sendError(
          409,
          "vision_model_not_ready",
          `Vision model '${modelId}' must be downloaded or imported before loading`,
        );
        return true;
      }
      if (!runtime.gateway.visionLoadModel) {
        sendError(
          503,
          "vision_runtime_unavailable",
          "Python ONNX vision runtime is not available",
        );
        return true;
      }

      const configs = visionManager.getUserConfigs(userId);
      const userCfg = configs.find((c) => c.modelId === modelId);
      const saved = visionManager.saveModelParameters(
        userId,
        modelId,
        userCfg?.parameters || {},
        true,
      );

      const loadRes = await runtime.gateway.visionLoadModel({
        modelId: ready.id,
        task: ready.task,
        modelPath: ready.localPath,
        executionProvider: saved.parameters.executionProvider,
      });

      visionEval.markModelLoaded(
        userId,
        ready.id,
        ready.task,
        loadRes.executionProvider,
        loadRes.rssMb,
        loadRes.modelRamMb,
      );

      sendJson(
        200,
        {
          loadResult: loadRes,
          dashboard: visionEval.buildSnapshot(userId),
        },
        rateHeaders,
      );
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/runtime/unload") {
      if (!runtime.gateway.visionUnloadModel) {
        visionEval.markModelUnloaded(userId, 0);
        sendJson(
          200,
          {
            unloadResult: {
              unloaded: false,
              previousModelId: null,
              rssMb: 0,
              reclaimedMb: 0,
            },
            dashboard: visionEval.buildSnapshot(userId),
          },
          rateHeaders,
        );
        return true;
      }
      const unloadRes = await runtime.gateway.visionUnloadModel({
        reason: "USER_UNLOAD",
      });
      visionEval.markModelUnloaded(userId, unloadRes.rssMb);
      sendJson(
        200,
        {
          unloadResult: unloadRes,
          dashboard: visionEval.buildSnapshot(userId),
        },
        rateHeaders,
      );
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/infer") {
      const modelId =
        typeof body?.modelId === "string" ? body.modelId.trim() : "";
      const imageBase64 =
        typeof body?.imageBase64 === "string" ? body.imageBase64 : "";
      if (!modelId || !imageBase64) {
        sendError(
          400,
          "invalid_payload",
          "modelId and imageBase64 are required",
        );
        return true;
      }

      const ready = visionManager.getReadyModel(modelId);
      if (!ready) {
        sendError(
          409,
          "vision_model_not_ready",
          `Vision model '${modelId}' is not ready on disk`,
        );
        return true;
      }
      if (!runtime.gateway.visionInferFrame) {
        sendError(
          503,
          "vision_runtime_unavailable",
          "Python ONNX vision runtime is not available",
        );
        return true;
      }

      // Single-flight latest-frame-wins backpressure: never accumulate frame queues in RAM
      if (inFlightInferenceByUser.has(userId)) {
        visionEval.recordDroppedFrame(userId);
        sendJson(
          200,
          {
            dropped: true,
            reason: "single_flight_backpressure",
            dashboard: visionEval.buildSnapshot(userId),
          },
          rateHeaders,
        );
        return true;
      }

      const configs = visionManager.getUserConfigs(userId);
      const userCfg = configs.find((c) => c.modelId === modelId);
      const params = sanitizeVisionModelParameters(
        body?.parameters || userCfg?.parameters,
        userCfg?.parameters,
      );

      inFlightInferenceByUser.add(userId);
      try {
        const result = await runtime.gateway.visionInferFrame({
          modelId: ready.id,
          task: ready.task,
          modelPath: ready.localPath,
          imageBase64,
          parameters: params,
        });
        visionEval.recordInference(userId, result);
        sendJson(
          200,
          {
            dropped: false,
            result,
            dashboard: visionEval.buildSnapshot(userId),
          },
          rateHeaders,
        );
        return true;
      } finally {
        inFlightInferenceByUser.delete(userId);
      }
    }

    if (method === "GET" && pathname === "/api/v1/vision/dashboard") {
      sendJson(
        200,
        { dashboard: visionEval.buildSnapshot(userId) },
        rateHeaders,
      );
      return true;
    }

    if (method === "POST" && pathname === "/api/v1/vision/eval/reset") {
      const saveRun = body?.commitRun !== false;
      const savedRun = saveRun ? visionEval.commitSessionRun(userId) : null;
      visionEval.resetSessionState(userId);
      sendJson(
        200,
        {
          committedRun: savedRun,
          dashboard: visionEval.buildSnapshot(userId),
        },
        rateHeaders,
      );
      return true;
    }

    return false;
  } catch (err: any) {
    if (err instanceof VisionModelError) {
      sendError(err.httpStatus, err.code, err.message);
      return true;
    }
    const status = typeof err?.httpStatus === "number" ? err.httpStatus : 500;
    const code = typeof err?.code === "string" ? err.code : "vision_error";
    logger.warn("vision_route_error", {
      meta: { method, pathname, code, error: err?.message },
    });
    sendError(status, code, err?.message || "Vision operation failed");
    return true;
  }
}
