import fsp from "node:fs/promises";
import type {
  VisionInferenceResult,
  VisionModelParameters,
  VisionTaskType,
} from "@vrm/platform-contracts";
import type { AIRuntimeGateway } from "../../runtime/ai-runtime-gateway.js";
import type { VisionEvaluationService } from "../../services/vision-evaluation.service.js";
import type { VisionModelManagerService } from "../../services/vision-model-manager.service.js";
import type { DirectoryGrantReader } from "../security/directory-grant-service.js";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "bmp"]);

export interface DecodedImageInput {
  buffer: Buffer;
  imageBase64: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/bmp";
  width: number;
  height: number;
}

export function decodeAndValidateImageBase64(raw: string): DecodedImageInput {
  let cleanB64 = raw.trim();
  const dataUrlMatch = cleanB64.match(
    /^data:image\/[a-z0-9+.-]+;base64,(.*)$/i,
  );
  if (dataUrlMatch) {
    cleanB64 = dataUrlMatch[1] || "";
  }
  const buffer = Buffer.from(cleanB64, "base64");
  return inspectImageBuffer(buffer);
}

export function inspectImageBuffer(buffer: Buffer): DecodedImageInput {
  if (buffer.byteLength < 8 || buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new ToolLibrarySecurityError(
      "invalid_image",
      `Image byte length (${buffer.byteLength}) must be between 8 bytes and 8 MB.`,
      400,
    );
  }

  let mimeType: DecodedImageInput["mimeType"] | null = null;
  let width = 0;
  let height = 0;

  // PNG
  if (
    buffer.byteLength >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    mimeType = "image/png";
    width = buffer.readUInt32BE(16);
    height = buffer.readUInt32BE(20);
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    mimeType = "image/jpeg";
    // Scan SOF markers for JPEG dimensions if present
    let offset = 2;
    while (offset + 8 < buffer.byteLength) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1]!;
      const len = buffer.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        height = buffer.readUInt16BE(offset + 5);
        width = buffer.readUInt16BE(offset + 7);
        break;
      }
      offset += 2 + Math.max(2, len);
    }
  } else if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    mimeType = "image/webp";
  } else if (
    buffer[0] === 0x42 &&
    buffer[1] === 0x4d &&
    buffer.byteLength >= 26
  ) {
    mimeType = "image/bmp";
    width = buffer.readInt32LE(18);
    height = Math.abs(buffer.readInt32LE(22));
  }

  if (!mimeType) {
    throw new ToolLibrarySecurityError(
      "unsupported_image_format",
      "Image must be valid PNG, JPEG, WEBP, or BMP bytes.",
      415,
    );
  }

  return {
    buffer,
    imageBase64: buffer.toString("base64"),
    mimeType,
    width,
    height,
  };
}

/**
 * Reuses F12 VisionModelManagerService, VisionEvaluationService, and AIRuntimeGateway
 * under ADR-0018 single-model residency and ADR-0023 Agent Bridge governance.
 */
export class F12VisionAdapterService {
  private readonly inFlightByUser = new Set<string>();

  constructor(
    private readonly visionManager?: VisionModelManagerService,
    private readonly visionEval?: VisionEvaluationService,
    private readonly runtimeGateway?: AIRuntimeGateway,
  ) {}

  public async resolveImageInput(
    args: Record<string, unknown>,
    grantReader: DirectoryGrantReader,
  ): Promise<DecodedImageInput> {
    if (typeof args.imageBase64 === "string" && args.imageBase64.trim()) {
      return decodeAndValidateImageBase64(args.imageBase64);
    }
    const grantId = typeof args.grantId === "string" ? args.grantId.trim() : "";
    const relativePath =
      typeof args.relativePath === "string" ? args.relativePath.trim() : "";
    if (!grantId) {
      throw new ToolLibrarySecurityError(
        "invalid_arguments",
        "Supply either 'imageBase64' or an authorized 'grantId' + 'relativePath'.",
        400,
      );
    }
    const target = grantReader.resolveTargetInGrant(grantId, relativePath);
    const ext = target.relativePath.split(".").pop()?.toLowerCase() || "";
    if (!ALLOWED_IMAGE_EXTS.has(ext)) {
      throw new ToolLibrarySecurityError(
        "unsupported_image_format",
        `File extension '.${ext}' is not a supported image format.`,
        415,
      );
    }
    const buf = await fsp.readFile(target.targetRealPath);
    return inspectImageBuffer(buf);
  }

  public async getTaskReadiness(
    userId: string,
    task: VisionTaskType,
    requestedModelId?: string,
  ): Promise<{
    ready: boolean;
    modelId: string | null;
    reason?: string;
  }> {
    if (!this.visionManager) {
      return {
        ready: false,
        modelId: null,
        reason: "F12 VisionModelManagerService is not configured.",
      };
    }
    if (!this.runtimeGateway?.visionInferFrame) {
      return {
        ready: false,
        modelId: null,
        reason: "Python ONNX vision runtime is unavailable.",
      };
    }
    const list = await this.visionManager.listModels(
      userId,
      this.visionEval?.getLoadedModelId() ?? null,
    );
    const candidate = requestedModelId
      ? list.models.find((m) => m.id === requestedModelId && m.task === task)
      : list.models.find(
          (m) =>
            m.id === list.activeModelId &&
            m.task === task &&
            m.status === "ready",
        ) || list.models.find((m) => m.task === task && m.status === "ready");

    if (!candidate || candidate.status !== "ready" || !candidate.localPath) {
      return {
        ready: false,
        modelId: null,
        reason: `No ready F12 ONNX model installed for task '${task}'. Download or import one in Agent Vision.`,
      };
    }
    if (!candidate.eligibility.eligible) {
      return {
        ready: false,
        modelId: candidate.id,
        reason: `Model '${candidate.displayName}' is incompatible with current hardware: ${candidate.eligibility.blockingReasons.join("; ")}`,
      };
    }
    return { ready: true, modelId: candidate.id };
  }

  public async runInference(
    userId: string,
    task: VisionTaskType,
    image: DecodedImageInput,
    options: {
      modelId?: string;
      paramOverrides?: Partial<VisionModelParameters>;
    } = {},
  ): Promise<VisionInferenceResult> {
    if (!this.visionManager) {
      throw new ToolLibrarySecurityError(
        "vision_manager_unavailable",
        "F12 VisionModelManagerService is not initialized.",
        503,
      );
    }
    if (!this.runtimeGateway?.visionInferFrame) {
      throw new ToolLibrarySecurityError(
        "vision_runtime_unavailable",
        "Python ONNX vision runtime is unavailable (needs-config).",
        503,
      );
    }
    if (this.inFlightByUser.has(userId)) {
      this.visionEval?.recordDroppedFrame(userId);
      throw new ToolLibrarySecurityError(
        "vision_busy",
        "Another vision inference is currently in flight (single-flight RAM protection).",
        429,
      );
    }

    const list = await this.visionManager.listModels(
      userId,
      this.visionEval?.getLoadedModelId() ?? null,
    );
    const model = options.modelId
      ? list.models.find((m) => m.id === options.modelId && m.task === task)
      : list.models.find(
          (m) =>
            m.id === list.activeModelId &&
            m.task === task &&
            m.status === "ready",
        ) || list.models.find((m) => m.task === task && m.status === "ready");

    if (!model || model.status !== "ready" || !model.localPath) {
      throw new ToolLibrarySecurityError(
        "vision_model_not_ready",
        `No ready F12 ONNX model available for '${task}'. Install or import one via Agent Vision first.`,
        409,
        "Open Agent Vision to download or import an .onnx YOLO model.",
      );
    }
    if (!model.eligibility.eligible) {
      throw new ToolLibrarySecurityError(
        "hardware_incompatible",
        `Vision model '${model.displayName}' exceeds hardware limits: ${model.eligibility.blockingReasons.join("; ")}`,
        409,
      );
    }

    const mergedParams: VisionModelParameters = {
      ...model.activeParameters,
      ...(options.paramOverrides ?? {}),
    };

    this.inFlightByUser.add(userId);
    try {
      // Single-model residency (ADR-0018): if another model is loaded, Python runtime unloads it on load
      const loadedId = this.visionEval?.getLoadedModelId();
      if (loadedId !== model.id && this.runtimeGateway.visionLoadModel) {
        const loadRes = await this.runtimeGateway.visionLoadModel({
          modelId: model.id,
          task: model.task,
          modelPath: model.localPath,
          executionProvider: mergedParams.executionProvider,
        });
        this.visionEval?.markModelLoaded(
          userId,
          model.id,
          model.task,
          loadRes.executionProvider,
          loadRes.rssMb,
          loadRes.modelRamMb,
        );
      }

      const result = await this.runtimeGateway.visionInferFrame({
        modelId: model.id,
        task: model.task,
        modelPath: model.localPath,
        imageBase64: image.imageBase64,
        parameters: mergedParams,
      });
      this.visionEval?.recordInference(userId, result);
      return result;
    } finally {
      this.inFlightByUser.delete(userId);
    }
  }
}
