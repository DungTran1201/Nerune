import { SOLARIS_SCREEN_TOOL_DEFINITIONS } from "@vrm/shared";
import type { SolarisToolHandlerContext } from "../../infrastructure/tool-definition-registry.js";
import { ToolLibrarySecurityError } from "../../security/file-access-policy.js";
import {
  compareImageBuffersDeterministic,
  parsePngDimensions,
  type EphemeralCaptureEntry,
  type ScreenCaptureService,
} from "../../screen/screen-capture.service.js";
import { decodeAndValidateImageBase64 } from "../../vision/f12-vision-adapter.service.js";
import type { OcrLine } from "../../vision/ocr.service.js";

function byId(id: string) {
  const found = SOLARIS_SCREEN_TOOL_DEFINITIONS.find((t) => t.id === id);
  if (!found) {
    throw new Error(`Missing Solaris screen tool definition: ${id}`);
  }
  return found;
}

function requireScreenCapture(
  ctx: SolarisToolHandlerContext,
): ScreenCaptureService {
  if (!ctx.screenCapture) {
    throw new ToolLibrarySecurityError(
      "screen_capture_unavailable",
      "Screen capture service is not initialized in this runtime.",
      503,
    );
  }
  return ctx.screenCapture;
}

async function resolveCaptureEntry(
  ctx: SolarisToolHandlerContext,
  args: Record<string, unknown>,
): Promise<EphemeralCaptureEntry> {
  const screenCapture = requireScreenCapture(ctx);
  const captureId =
    typeof args.captureId === "string" && args.captureId.trim()
      ? args.captureId.trim()
      : undefined;
  if (captureId) {
    return screenCapture.getOwnedCapture(ctx.userId, ctx.agentId, captureId);
  }
  const grantId =
    typeof args.screenGrantId === "string" && args.screenGrantId.trim()
      ? args.screenGrantId.trim()
      : undefined;
  if (grantId) {
    return screenCapture.captureOneShot(ctx.userId, ctx.agentId, grantId);
  }
  return screenCapture.getOwnedCapture(ctx.userId, ctx.agentId);
}

function groupLinesIntoZones(lines: OcrLine[], height: number) {
  const topThreshold = Math.max(1, Math.round(height * 0.2));
  const bottomThreshold = Math.max(1, Math.round(height * 0.8));
  const zones = {
    top_bar: [] as string[],
    middle_workspace: [] as string[],
    bottom_bar: [] as string[],
  };
  for (const line of lines) {
    if (line.bbox.y < topThreshold) {
      zones.top_bar.push(line.text);
    } else if (line.bbox.y > bottomThreshold) {
      zones.bottom_bar.push(line.text);
    } else {
      zones.middle_workspace.push(line.text);
    }
  }
  return [
    {
      zone: "top_bar",
      lineCount: zones.top_bar.length,
      sampleLines: zones.top_bar.slice(0, 12),
    },
    {
      zone: "middle_workspace",
      lineCount: zones.middle_workspace.length,
      sampleLines: zones.middle_workspace.slice(0, 24),
    },
    {
      zone: "bottom_bar",
      lineCount: zones.bottom_bar.length,
      sampleLines: zones.bottom_bar.slice(0, 12),
    },
  ];
}

export const SOLARIS_SCREEN_TOOLS = [
  {
    definition: byId("screen_capture"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const screenCapture = requireScreenCapture(ctx);
      const grantId =
        typeof args.screenGrantId === "string" ? args.screenGrantId.trim() : "";
      if (!grantId) {
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          "Field 'screenGrantId' is required.",
          400,
        );
      }
      const ttl =
        typeof config.captureTtlSeconds === "number" &&
        Number.isFinite(config.captureTtlSeconds)
          ? config.captureTtlSeconds
          : 90;
      const entry = await screenCapture.captureOneShot(
        ctx.userId,
        ctx.agentId,
        grantId,
        ttl,
      );

      return {
        captureId: entry.captureId,
        sourceId: entry.sourceId,
        sourceName: entry.sourceName,
        width: entry.width,
        height: entry.height,
        retainedOnDisk: false,
        expiresAt: new Date(entry.expiresAt).toISOString(),
        ...(args.includeBase64 === true
          ? {
              imageBase64: `data:image/png;base64,${entry.buffer.toString("base64")}`,
            }
          : {}),
      };
    },
  },
  {
    definition: byId("screen_read_text"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const entry = await resolveCaptureEntry(ctx, args);
      if (!ctx.ocrService) {
        throw new ToolLibrarySecurityError(
          "ocr_backend_unavailable",
          "Real OCR engine is not configured in this runtime (needs-config).",
          503,
        );
      }
      const language =
        typeof args.language === "string" && args.language.trim()
          ? args.language.trim()
          : typeof config.defaultLanguage === "string" &&
              config.defaultLanguage.trim()
            ? config.defaultLanguage.trim()
            : "en-US";

      const ocr = await ctx.ocrService.recognize(entry.buffer, language);
      return {
        captureId: entry.captureId,
        sourceName: entry.sourceName,
        engine: ocr.engine,
        language: ocr.language,
        text: ocr.text,
        lineCount: ocr.lines.length,
        lines: ocr.lines,
        durationMs: ocr.durationMs,
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("screen_detect_elements"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const entry = await resolveCaptureEntry(ctx, args);
      const maxElements =
        typeof config.maxElements === "number" &&
        Number.isFinite(config.maxElements)
          ? Math.max(10, Math.min(200, Math.round(config.maxElements)))
          : 80;

      const elements: Array<{
        elementType: "text_region" | "visual_object";
        label: string;
        bbox: Record<string, unknown>;
        confidence: number;
        source: string;
      }> = [];

      let ocrCapability: Record<string, unknown> = { status: "needs-config" };
      if (ctx.ocrService) {
        const ocrStatus = await ctx.ocrService.getStatus();
        if (ocrStatus.available) {
          try {
            const ocr = await ctx.ocrService.recognize(entry.buffer);
            ocrCapability = { status: "ready", engine: ocr.engine };
            for (const line of ocr.lines) {
              elements.push({
                elementType: "text_region",
                label: line.text,
                bbox: line.bbox as unknown as Record<string, unknown>,
                confidence: 1,
                source: ocr.engine,
              });
            }
          } catch (err) {
            ocrCapability = {
              status: "error",
              reason:
                err instanceof Error ? err.message : "OCR execution failed.",
            };
          }
        } else {
          ocrCapability = {
            status: "needs-config",
            reason: ocrStatus.reason,
          };
        }
      }

      let detectionCapability: Record<string, unknown> = {
        status: "needs-config",
      };
      if (ctx.f12Vision) {
        const readiness = await ctx.f12Vision.getTaskReadiness(
          ctx.userId,
          "detection",
        );
        if (readiness.ready) {
          try {
            const inf = await ctx.f12Vision.runInference(
              ctx.userId,
              "detection",
              {
                buffer: entry.buffer,
                imageBase64: entry.buffer.toString("base64"),
                mimeType: entry.mimeType,
                width: entry.width,
                height: entry.height,
              },
              { modelId: readiness.modelId ?? undefined },
            );
            detectionCapability = {
              status: "ready",
              modelId: inf.modelId,
            };
            for (const det of inf.detections) {
              elements.push({
                elementType: "visual_object",
                label: det.label,
                bbox: det.bbox as unknown as Record<string, unknown>,
                confidence: det.confidence,
                source: inf.modelId,
              });
            }
          } catch (err) {
            detectionCapability = {
              status: "error",
              reason:
                err instanceof Error ? err.message : "YOLO inference failed.",
            };
          }
        } else {
          detectionCapability = {
            status: "needs-config",
            reason: readiness.reason,
          };
        }
      }

      const trimmed = elements.slice(0, maxElements);
      return {
        captureId: entry.captureId,
        sourceName: entry.sourceName,
        dimensions: { width: entry.width, height: entry.height },
        count: trimmed.length,
        elements: trimmed,
        capabilityStatus: {
          ocr: ocrCapability,
          detection: detectionCapability,
        },
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("screen_understand"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const entry = await resolveCaptureEntry(ctx, args);
      let textSummary = "";
      let lines: OcrLine[] = [];
      let ocrCapability: Record<string, unknown> = { status: "needs-config" };

      if (ctx.ocrService) {
        const ocrStatus = await ctx.ocrService.getStatus();
        if (ocrStatus.available) {
          try {
            const ocr = await ctx.ocrService.recognize(entry.buffer);
            textSummary = ocr.text;
            lines = ocr.lines;
            ocrCapability = { status: "ready", engine: ocr.engine };
          } catch (err) {
            ocrCapability = {
              status: "error",
              reason:
                err instanceof Error ? err.message : "OCR execution failed.",
            };
          }
        } else {
          ocrCapability = {
            status: "needs-config",
            reason: ocrStatus.reason,
          };
        }
      }

      const includeDetections = config.includeDetections !== false;
      let visualDetections: unknown[] = [];
      let detectionCapability: Record<string, unknown> = includeDetections
        ? { status: "needs-config" }
        : { status: "disabled" };

      if (includeDetections && ctx.f12Vision) {
        const readiness = await ctx.f12Vision.getTaskReadiness(
          ctx.userId,
          "detection",
        );
        if (readiness.ready) {
          try {
            const inf = await ctx.f12Vision.runInference(
              ctx.userId,
              "detection",
              {
                buffer: entry.buffer,
                imageBase64: entry.buffer.toString("base64"),
                mimeType: entry.mimeType,
                width: entry.width,
                height: entry.height,
              },
              { modelId: readiness.modelId ?? undefined },
            );
            visualDetections = inf.detections;
            detectionCapability = {
              status: "ready",
              modelId: inf.modelId,
            };
          } catch (err) {
            detectionCapability = {
              status: "error",
              reason:
                err instanceof Error ? err.message : "YOLO inference failed.",
            };
          }
        } else {
          detectionCapability = {
            status: "needs-config",
            reason: readiness.reason,
          };
        }
      }

      return {
        captureId: entry.captureId,
        sourceName: entry.sourceName,
        dimensions: { width: entry.width, height: entry.height },
        layoutZones: groupLinesIntoZones(lines, entry.height),
        textSummary,
        lineCount: lines.length,
        visualDetections,
        capabilityStatus: {
          ocr: ocrCapability,
          detection: detectionCapability,
        },
        retainedOnDisk: false,
      };
    },
  },
  {
    definition: byId("screen_compare"),
    handler: async (
      args: Record<string, unknown>,
      config: Record<string, unknown>,
      ctx: SolarisToolHandlerContext,
    ) => {
      const resolveFrame = (
        captureIdKey: "captureIdA" | "captureIdB",
        b64Key: "imageBase64A" | "imageBase64B",
      ): { buffer: Buffer; width: number; height: number } => {
        const cid =
          typeof args[captureIdKey] === "string"
            ? (args[captureIdKey] as string).trim()
            : "";
        if (cid) {
          const cap = requireScreenCapture(ctx).getOwnedCapture(
            ctx.userId,
            ctx.agentId,
            cid,
          );
          return { buffer: cap.buffer, width: cap.width, height: cap.height };
        }
        const rawB64 =
          typeof args[b64Key] === "string"
            ? (args[b64Key] as string).trim()
            : "";
        if (rawB64) {
          const decoded = decodeAndValidateImageBase64(rawB64);
          const pngDim = parsePngDimensions(decoded.buffer);
          return {
            buffer: decoded.buffer,
            width: pngDim?.width || decoded.width || 1280,
            height: pngDim?.height || decoded.height || 720,
          };
        }
        throw new ToolLibrarySecurityError(
          "invalid_arguments",
          `Provide either '${captureIdKey}' or '${b64Key}' to compare frames.`,
          400,
        );
      };

      const frameA = resolveFrame("captureIdA", "imageBase64A");
      const frameB = resolveFrame("captureIdB", "imageBase64B");
      const gridSize =
        typeof config.gridSize === "number" && Number.isFinite(config.gridSize)
          ? config.gridSize
          : 8;

      const diff = compareImageBuffersDeterministic(
        frameA.buffer,
        frameB.buffer,
        Math.max(frameA.width, frameB.width),
        Math.max(frameA.height, frameB.height),
        gridSize,
      );

      let textDiff: Record<string, unknown> = {
        available: false,
        status: "needs-config",
        addedLines: [],
        removedLines: [],
      };
      if (ctx.ocrService) {
        const ocrStatus = await ctx.ocrService.getStatus();
        if (ocrStatus.available) {
          try {
            const [ocrA, ocrB] = await Promise.all([
              ctx.ocrService.recognize(frameA.buffer),
              ctx.ocrService.recognize(frameB.buffer),
            ]);
            const linesA = new Set(ocrA.lines.map((l) => l.text));
            const linesB = new Set(ocrB.lines.map((l) => l.text));
            textDiff = {
              available: true,
              status: "ready",
              ocrEngine: ocrA.engine,
              addedLines: Array.from(linesB).filter((t) => !linesA.has(t)),
              removedLines: Array.from(linesA).filter((t) => !linesB.has(t)),
            };
          } catch (err) {
            textDiff = {
              available: false,
              status: "error",
              reason: err instanceof Error ? err.message : "OCR diff failed.",
              addedLines: [],
              removedLines: [],
            };
          }
        }
      }

      return {
        similarityScore: diff.similarityScore,
        changedRatio: diff.changedRatio,
        gridSize: diff.gridSize,
        changedRegions: diff.changedRegions,
        textDiff,
        retainedOnDisk: false,
      };
    },
  },
];
