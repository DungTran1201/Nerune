import { SOLARIS_VISION_TOOL_DEFINITIONS } from "@vrm/shared";
import type { SolarisToolHandlerContext } from "../../infrastructure/tool-definition-registry.js";
import { ToolLibrarySecurityError } from "../../security/file-access-policy.js";
import type { F12VisionAdapterService } from "../../vision/f12-vision-adapter.service.js";
import type { OcrService } from "../../vision/ocr.service.js";

function byId(id: string) {
  const found = SOLARIS_VISION_TOOL_DEFINITIONS.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing Solaris vision tool definition: ${id}`);
  }
  return found;
}

function requireF12Vision(
  ctx: SolarisToolHandlerContext,
): F12VisionAdapterService {
  if (!ctx.f12Vision) {
    throw new ToolLibrarySecurityError(
      "vision_runtime_unavailable",
      "F12 Vision adapter is not initialized in this runtime.",
      503,
    );
  }
  return ctx.f12Vision;
}

function requireOcr(ctx: SolarisToolHandlerContext): OcrService {
  if (!ctx.ocrService) {
    throw new ToolLibrarySecurityError(
      "ocr_backend_unavailable",
      "OCR service is not initialized in this runtime (needs-config).",
      503,
    );
  }
  return ctx.ocrService;
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export const SOLARIS_VISION_TOOLS = [
  {
    definition: byId("vision_detect_objects"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const f12 = requireF12Vision(ctx);
      const image = await f12.resolveImageInput(args, ctx.grantReader);
      const defaultConf = clampNumber(
        config.defaultConfidence,
        0.35,
        0.1,
        0.95,
      );
      const confidenceThreshold = clampNumber(
        args.confidenceThreshold,
        defaultConf,
        0.1,
        0.95,
      );
      const modelId =
        typeof args.modelId === "string" && args.modelId.trim()
          ? args.modelId.trim()
          : undefined;

      const result = await f12.runInference(ctx.userId, "detection", image, {
        modelId,
        paramOverrides: { confidenceThreshold },
      });

      return {
        modelId: result.modelId,
        task: result.task,
        executionProvider: result.executionProvider,
        count: result.detections.length,
        detections: result.detections,
        imageDimensions: {
          width: image.width,
          height: image.height,
          mimeType: image.mimeType,
        },
        inferenceMs: result.timings.inferenceMs,
        rssMb: result.rssMb,
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("vision_segment_image"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const f12 = requireF12Vision(ctx);
      const image = await f12.resolveImageInput(args, ctx.grantReader);
      const confidenceThreshold = clampNumber(
        config.defaultConfidence,
        0.35,
        0.1,
        0.9,
      );
      const modelId =
        typeof args.modelId === "string" && args.modelId.trim()
          ? args.modelId.trim()
          : undefined;

      const result = await f12.runInference(ctx.userId, "segmentation", image, {
        modelId,
        paramOverrides: { confidenceThreshold },
      });

      return {
        modelId: result.modelId,
        executionProvider: result.executionProvider,
        count: result.detections.length,
        segments: result.detections.map((d) => ({
          label: d.label,
          classId: d.classId,
          confidence: d.confidence,
          bbox: d.bbox,
          polygon: d.polygon ?? [],
        })),
        imageDimensions: {
          width: image.width,
          height: image.height,
          mimeType: image.mimeType,
        },
        inferenceMs: result.timings.inferenceMs,
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("vision_estimate_pose"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const f12 = requireF12Vision(ctx);
      const image = await f12.resolveImageInput(args, ctx.grantReader);
      const defaultKp = clampNumber(
        config.defaultKeypointThreshold,
        0.3,
        0.1,
        0.9,
      );
      const keypointThreshold = clampNumber(
        args.keypointThreshold,
        defaultKp,
        0.1,
        0.9,
      );

      const result = await f12.runInference(ctx.userId, "pose", image, {
        paramOverrides: { keypointThreshold },
      });

      return {
        modelId: result.modelId,
        executionProvider: result.executionProvider,
        count: result.detections.length,
        poses: result.detections.map((d) => ({
          label: d.label,
          confidence: d.confidence,
          bbox: d.bbox,
          keypoints: d.keypoints ?? [],
        })),
        imageDimensions: {
          width: image.width,
          height: image.height,
          mimeType: image.mimeType,
        },
        inferenceMs: result.timings.inferenceMs,
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("vision_analyze_image"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const f12 = requireF12Vision(ctx);
      const image = await f12.resolveImageInput(args, ctx.grantReader);

      const readiness = await f12.getTaskReadiness(ctx.userId, "detection");
      let detections: unknown[] = [];
      let yoloStatus: Record<string, unknown>;

      if (readiness.ready) {
        try {
          const inf = await f12.runInference(ctx.userId, "detection", image, {
            modelId: readiness.modelId ?? undefined,
          });
          detections = inf.detections;
          yoloStatus = {
            status: "ready",
            modelId: inf.modelId,
            executionProvider: inf.executionProvider,
            inferenceMs: inf.timings.inferenceMs,
          };
        } catch (err) {
          yoloStatus = {
            status: "error",
            reason:
              err instanceof Error ? err.message : "YOLO inference failed.",
          };
        }
      } else {
        yoloStatus = {
          status: "needs-config",
          modelId: readiness.modelId,
          reason: readiness.reason,
        };
      }

      const includeOcr = config.includeOcr !== false;
      let ocrText = "";
      let ocrLineCount = 0;
      let ocrStatus: Record<string, unknown>;

      if (!includeOcr) {
        ocrStatus = { status: "disabled" };
      } else if (!ctx.ocrService) {
        ocrStatus = {
          status: "needs-config",
          engine: null,
          reason: "OCR service is not initialized.",
        };
      } else {
        const status = await ctx.ocrService.getStatus();
        if (!status.available) {
          ocrStatus = {
            status: "needs-config",
            engine: null,
            reason: status.reason,
          };
        } else {
          try {
            const ocrRes = await ctx.ocrService.recognize(image.buffer);
            ocrText = ocrRes.text;
            ocrLineCount = ocrRes.lines.length;
            ocrStatus = {
              status: "ready",
              engine: ocrRes.engine,
              durationMs: ocrRes.durationMs,
            };
          } catch (err) {
            ocrStatus = {
              status: "error",
              reason:
                err instanceof Error ? err.message : "OCR execution failed.",
            };
          }
        }
      }

      return {
        dimensions: {
          width: image.width,
          height: image.height,
          mimeType: image.mimeType,
          byteLength: image.buffer.byteLength,
        },
        detectionCount: detections.length,
        detections,
        ocrText,
        ocrLineCount,
        capabilityStatus: {
          detection: yoloStatus,
          ocr: ocrStatus,
        },
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("vision_read_text"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const f12 = requireF12Vision(ctx);
      const ocr = requireOcr(ctx);
      const image = await f12.resolveImageInput(args, ctx.grantReader);
      const language =
        typeof args.language === "string" && args.language.trim()
          ? args.language.trim()
          : typeof config.defaultLanguage === "string" &&
              config.defaultLanguage.trim()
            ? config.defaultLanguage.trim()
            : "en-US";

      const result = await ocr.recognize(image.buffer, language);
      return {
        engine: result.engine,
        language: result.language,
        text: result.text,
        lineCount: result.lines.length,
        lines: result.lines,
        durationMs: result.durationMs,
        imageDimensions: {
          width: image.width,
          height: image.height,
          mimeType: image.mimeType,
        },
        retainedOnDisk: false,
      };
    },
  },
];
