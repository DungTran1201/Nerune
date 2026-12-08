import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  HardwareEvaluationReport,
  VisionModelCatalogItem,
  VisionModelConfigEntry,
  VisionModelEligibility,
  VisionModelParameters,
  VisionModelStatus,
  VisionTaskType,
} from "@vrm/platform-contracts";
import {
  CURATED_YOLO_VISION_MODELS,
  DEFAULT_VISION_MODEL_PARAMETERS,
  sanitizeVisionModelParameters,
} from "@vrm/shared";
import { HardwareEvaluatorService } from "./hardware-evaluator.service.js";
import { createLogger } from "./logger.js";

const logger = createLogger("VisionModelManager");

const MAX_CUSTOM_ONNX_BYTES = 512 * 1024 * 1024;
const BYTES_PER_GB = 1024 ** 3;

export class VisionModelError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string,
    public readonly blockingReasons: string[] = [],
  ) {
    super(message);
    this.name = "VisionModelError";
  }
}

export type VisionModelFetcher = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<Response>;

interface ActiveVisionDownloadState {
  controller: AbortController;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  startedAt: number;
}

export class VisionModelManagerService {
  public readonly visionDir: string;
  private readonly activeDownloads = new Map<
    string,
    ActiveVisionDownloadState
  >();

  constructor(
    private readonly db: DatabaseSync,
    modelsDir: string,
    public readonly hardwareEvaluator: HardwareEvaluatorService = new HardwareEvaluatorService(
      modelsDir,
    ),
    private readonly fetcher: VisionModelFetcher = (url, init) =>
      fetch(url, init),
  ) {
    this.visionDir = path.join(path.resolve(modelsDir), "vision");
    this.ensureCatalogSeeded();
  }

  private hasTables(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vision_models'",
      )
      .get();
    return Boolean(row);
  }

  public resolveSafeVisionPath(fileName: string): string {
    const cleanName = path.basename(fileName);
    if (
      !cleanName ||
      cleanName !== fileName ||
      cleanName.includes("..") ||
      !cleanName.toLowerCase().endsWith(".onnx")
    ) {
      throw new VisionModelError(
        "invalid_model_path",
        400,
        "Invalid ONNX model filename",
      );
    }
    const root = path.resolve(this.visionDir);
    const resolved = path.resolve(root, cleanName);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      throw new VisionModelError(
        "invalid_model_path",
        400,
        "Model path escapes managed vision directory",
      );
    }
    return resolved;
  }

  private ensureCatalogSeeded(): void {
    if (!this.hasTables()) return;
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO vision_models (
        id, display_name, family, task, file_name, download_url,
        local_path, size_bytes, downloaded_bytes, status, is_custom, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, 'not_downloaded', 0, ?)`,
    );

    for (const spec of CURATED_YOLO_VISION_MODELS) {
      stmt.run(
        spec.id,
        spec.displayName,
        spec.family,
        spec.task,
        spec.fileName,
        spec.downloadUrl,
        spec.sizeBytes,
        now,
      );
    }
  }

  private evaluateEligibility(
    modelId: string,
    sizeBytes: number,
    req: {
      minRamGb: number;
      recommendedRamGb: number;
      minFreeRamGb: number;
      minDiskGb: number;
      minCpuCores: number;
    },
    hw: HardwareEvaluationReport,
  ): VisionModelEligibility {
    const reasons: string[] = [];
    const warnings: string[] = [];

    if (hw.memory.totalGb < req.minRamGb) {
      reasons.push(
        `Total RAM ${hw.memory.totalGb} GB < required ${req.minRamGb} GB`,
      );
    }
    if (hw.memory.availableGb < req.minFreeRamGb) {
      reasons.push(
        `Free RAM ${hw.memory.availableGb} GB < required ${req.minFreeRamGb} GB`,
      );
    }
    const needDiskGb = Math.max(
      req.minDiskGb,
      Math.round((sizeBytes / BYTES_PER_GB) * 200) / 100,
    );
    if (hw.storage.freeGb < needDiskGb) {
      reasons.push(
        `Free disk ${hw.storage.freeGb} GB < required ${needDiskGb} GB`,
      );
    }
    if (hw.cpu.logicalCores < req.minCpuCores) {
      reasons.push(
        `CPU cores ${hw.cpu.logicalCores} < required ${req.minCpuCores}`,
      );
    }

    const recommended =
      reasons.length === 0 &&
      hw.memory.totalGb >= req.recommendedRamGb &&
      hw.cpu.logicalCores >= 4;
    if (reasons.length === 0 && !recommended) {
      warnings.push(
        "Runs in CPU nano mode; lower inputSize (416/320) for higher FPS",
      );
    }

    const baseFps = hw.gpu.detected
      ? 28
      : Math.min(24, Math.max(8, hw.cpu.logicalCores * 2));
    return {
      modelId,
      eligible: reasons.length === 0,
      tier:
        reasons.length > 0
          ? "incompatible"
          : recommended
            ? "recommended"
            : "compatible",
      estimatedFps: reasons.length > 0 ? 0 : baseFps,
      blockingReasons: reasons,
      warnings,
    };
  }

  public getUserConfigs(userId: string): VisionModelConfigEntry[] {
    if (!this.hasTables()) return [];
    const rows = this.db
      .prepare(
        "SELECT model_id, parameters_json, is_active, updated_at FROM vision_model_configs WHERE user_id = ?",
      )
      .all(userId) as Array<{
      model_id: string;
      parameters_json: string;
      is_active: number;
      updated_at: string;
    }>;

    return rows.map((row) => {
      let parsed: Partial<VisionModelParameters> = {};
      try {
        parsed = JSON.parse(row.parameters_json);
      } catch {
        parsed = {};
      }
      const spec = CURATED_YOLO_VISION_MODELS.find(
        (m) => m.id === row.model_id,
      );
      return {
        modelId: row.model_id,
        parameters: sanitizeVisionModelParameters(
          parsed,
          spec?.defaultParameters || DEFAULT_VISION_MODEL_PARAMETERS,
        ),
        isActive: Boolean(row.is_active),
        updatedAt: row.updated_at,
      };
    });
  }

  public getActiveModelId(userId: string): string | null {
    if (!this.hasTables()) return null;
    const row = this.db
      .prepare(
        "SELECT model_id FROM vision_model_configs WHERE user_id = ? AND is_active = 1 ORDER BY updated_at DESC LIMIT 1",
      )
      .get(userId) as { model_id: string } | undefined;
    return row?.model_id || CURATED_YOLO_VISION_MODELS[0]?.id || null;
  }

  public saveModelParameters(
    userId: string,
    modelId: string,
    rawParams: Partial<VisionModelParameters>,
    setActive?: boolean,
  ): VisionModelConfigEntry {
    this.ensureCatalogSeeded();
    const row = this.db
      .prepare("SELECT id FROM vision_models WHERE id = ?")
      .get(modelId) as { id: string } | undefined;
    if (!row) {
      throw new VisionModelError(
        "unknown_vision_model",
        404,
        `Vision model '${modelId}' not found`,
      );
    }

    const spec = CURATED_YOLO_VISION_MODELS.find((m) => m.id === modelId);
    const sanitized = sanitizeVisionModelParameters(
      rawParams,
      spec?.defaultParameters || DEFAULT_VISION_MODEL_PARAMETERS,
    );
    const now = new Date().toISOString();

    if (setActive) {
      this.db
        .prepare(
          "UPDATE vision_model_configs SET is_active = 0 WHERE user_id = ?",
        )
        .run(userId);
    }

    const existing = this.db
      .prepare(
        "SELECT id, is_active FROM vision_model_configs WHERE user_id = ? AND model_id = ?",
      )
      .get(userId, modelId) as { id: string; is_active: number } | undefined;

    const isActiveFlag =
      setActive !== undefined
        ? setActive
          ? 1
          : 0
        : (existing?.is_active ?? 0);

    if (existing) {
      this.db
        .prepare(
          "UPDATE vision_model_configs SET parameters_json = ?, is_active = ?, updated_at = ? WHERE id = ?",
        )
        .run(JSON.stringify(sanitized), isActiveFlag, now, existing.id);
    } else {
      this.db
        .prepare(
          `INSERT INTO vision_model_configs (id, user_id, model_id, parameters_json, is_active, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `vmcfg_${crypto.randomUUID()}`,
          userId,
          modelId,
          JSON.stringify(sanitized),
          isActiveFlag,
          now,
        );
    }

    return {
      modelId,
      parameters: sanitized,
      isActive: Boolean(isActiveFlag),
      updatedAt: now,
    };
  }

  public resetModelParameters(
    userId: string,
    modelId: string,
  ): VisionModelConfigEntry {
    const spec = CURATED_YOLO_VISION_MODELS.find((m) => m.id === modelId);
    const defaults = spec?.defaultParameters || DEFAULT_VISION_MODEL_PARAMETERS;
    return this.saveModelParameters(userId, modelId, defaults);
  }

  public async listModels(
    userId: string,
    loadedModelId: string | null = null,
    refreshHardware = false,
  ): Promise<{
    models: VisionModelCatalogItem[];
    activeModelId: string | null;
    configs: VisionModelConfigEntry[];
    hardwareReport: HardwareEvaluationReport;
  }> {
    this.ensureCatalogSeeded();
    const hardwareReport = await this.hardwareEvaluator.evaluate({
      modelsDir: this.visionDir,
      forceRefresh: refreshHardware,
    });

    const rows = this.db
      .prepare(
        "SELECT * FROM vision_models ORDER BY is_custom ASC, task ASC, id ASC",
      )
      .all() as Array<Record<string, any>>;
    const configs = this.getUserConfigs(userId);
    const activeModelId = this.getActiveModelId(userId);

    const models: VisionModelCatalogItem[] = rows.map((row) => {
      const id = String(row.id);
      const spec = CURATED_YOLO_VISION_MODELS.find((m) => m.id === id);
      const active = this.activeDownloads.get(id);
      let status = (row.status || "not_downloaded") as VisionModelStatus;
      let downloadedBytes = Number(row.downloaded_bytes || 0);
      let totalBytes = Number(row.size_bytes || spec?.sizeBytes || 0);
      let localPath: string | null = row.local_path || null;

      if (status === "downloading" && !active) {
        status = "cancelled";
      }

      if (status === "ready") {
        const expectedPath =
          localPath || this.resolveSafeVisionPath(String(row.file_name));
        if (!fs.existsSync(expectedPath)) {
          status = "not_downloaded";
          localPath = null;
          downloadedBytes = 0;
          this.db
            .prepare(
              "UPDATE vision_models SET status = 'not_downloaded', local_path = NULL, downloaded_bytes = 0, updated_at = ? WHERE id = ?",
            )
            .run(new Date().toISOString(), id);
        } else {
          localPath = expectedPath;
        }
      }

      let speedBps: number | undefined;
      let etaSeconds: number | undefined;
      if (active) {
        status = "downloading";
        downloadedBytes = active.downloadedBytes;
        totalBytes = active.totalBytes || totalBytes;
        speedBps = active.speedBps;
        etaSeconds = active.etaSeconds;
      }

      const percent =
        status === "ready"
          ? 100
          : totalBytes > 0
            ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
            : 0;

      const requirements = spec?.requirements || {
        minRamGb: 4,
        recommendedRamGb: 8,
        minFreeRamGb: 0.6,
        minDiskGb: 0.3,
        minCpuCores: 2,
        estimatedSessionRamMb: 120,
      };
      const defaultParams =
        spec?.defaultParameters || DEFAULT_VISION_MODEL_PARAMETERS;
      const userCfg = configs.find((c) => c.modelId === id);

      return {
        id,
        displayName: String(row.display_name),
        family: row.family as VisionModelCatalogItem["family"],
        task: row.task as VisionTaskType,
        fileName: String(row.file_name),
        downloadUrl: row.download_url || null,
        sizeBytes: totalBytes,
        downloadedBytes,
        percent,
        speedBps,
        etaSeconds,
        localPath,
        status,
        isCustom: Boolean(row.is_custom),
        isLoaded: loadedModelId === id,
        errorMessage: row.error_message || undefined,
        installedAt: row.installed_at || undefined,
        updatedAt: row.updated_at || hardwareReport.evaluatedAt,
        requirements: { ...requirements },
        defaultParameters: { ...defaultParams },
        activeParameters: userCfg
          ? { ...userCfg.parameters }
          : { ...defaultParams },
        eligibility: this.evaluateEligibility(
          id,
          totalBytes,
          requirements,
          hardwareReport,
        ),
      };
    });

    return { models, activeModelId, configs, hardwareReport };
  }

  public getReadyModel(modelId: string): {
    id: string;
    task: VisionTaskType;
    localPath: string;
  } | null {
    this.ensureCatalogSeeded();
    const row = this.db
      .prepare(
        "SELECT id, task, status, local_path, file_name FROM vision_models WHERE id = ?",
      )
      .get(modelId) as
      | {
          id: string;
          task: VisionTaskType;
          status: string;
          local_path: string | null;
          file_name: string;
        }
      | undefined;
    if (!row || row.status !== "ready") return null;

    const resolved = row.local_path
      ? path.resolve(row.local_path)
      : this.resolveSafeVisionPath(row.file_name);
    const safeRoot = path.resolve(this.visionDir);
    if (!resolved.startsWith(safeRoot + path.sep)) return null;
    if (!fs.existsSync(resolved)) return null;
    return { id: row.id, task: row.task, localPath: resolved };
  }

  public async importCustomModel(params: {
    sourcePath: string;
    displayName: string;
    task: VisionTaskType;
  }): Promise<VisionModelCatalogItem> {
    this.ensureCatalogSeeded();
    const src = path.resolve(params.sourcePath);
    if (!src.toLowerCase().endsWith(".onnx")) {
      throw new VisionModelError(
        "invalid_onnx_extension",
        400,
        "Only .onnx model files can be imported",
      );
    }
    let stat: fs.Stats;
    try {
      stat = await fsp.stat(src);
    } catch {
      throw new VisionModelError(
        "model_file_not_found",
        404,
        "Selected ONNX file could not be read",
      );
    }
    if (!stat.isFile() || stat.size < 64 || stat.size > MAX_CUSTOM_ONNX_BYTES) {
      throw new VisionModelError(
        "invalid_onnx_size",
        400,
        "ONNX file must be between 64 bytes and 512 MB",
      );
    }

    // Verify binary protobuf / non-HTML header
    const fd = await fsp.open(src, "r");
    const headerBuf = Buffer.alloc(32);
    try {
      await fd.read(headerBuf, 0, 32, 0);
    } finally {
      await fd.close();
    }
    const headerStr = headerBuf.toString("utf8").trimStart().toLowerCase();
    if (headerStr.startsWith("<!doctype") || headerStr.startsWith("<html")) {
      throw new VisionModelError(
        "invalid_onnx_binary",
        400,
        "Selected file appears to be HTML rather than a valid ONNX binary",
      );
    }

    await fsp.mkdir(this.visionDir, { recursive: true });
    const id = `custom_${crypto.randomUUID().slice(0, 12)}`;
    const fileName = `${id}.onnx`;
    const targetPath = this.resolveSafeVisionPath(fileName);
    await fsp.copyFile(src, targetPath);

    const now = new Date().toISOString();
    const cleanName =
      params.displayName.trim().slice(0, 80) || path.basename(src, ".onnx");
    this.db
      .prepare(
        `INSERT INTO vision_models (
          id, display_name, family, task, file_name, download_url,
          local_path, size_bytes, downloaded_bytes, status, is_custom, installed_at, updated_at
        ) VALUES (?, ?, 'custom-yolo', ?, ?, NULL, ?, ?, ?, 'ready', 1, ?, ?)`,
      )
      .run(
        id,
        cleanName,
        params.task,
        fileName,
        targetPath,
        stat.size,
        stat.size,
        now,
        now,
      );

    const { models } = await this.listModels("system");
    return models.find((m) => m.id === id)!;
  }

  public async startDownload(
    userId: string,
    modelId: string,
  ): Promise<VisionModelCatalogItem> {
    this.ensureCatalogSeeded();
    const spec = CURATED_YOLO_VISION_MODELS.find((m) => m.id === modelId);
    if (!spec) {
      throw new VisionModelError(
        "unknown_vision_model",
        404,
        `Unsupported vision model: ${modelId}`,
      );
    }

    const hw = await this.hardwareEvaluator.evaluate({
      modelsDir: this.visionDir,
      forceRefresh: true,
    });
    const eligibility = this.evaluateEligibility(
      spec.id,
      spec.sizeBytes,
      spec.requirements,
      hw,
    );
    if (!eligibility.eligible) {
      throw new VisionModelError(
        "hardware_requirements_not_met",
        422,
        `Host hardware fails requirements for ${spec.displayName}: ${eligibility.blockingReasons.join("; ")}`,
        eligibility.blockingReasons,
      );
    }

    if (this.activeDownloads.has(modelId)) {
      const { models } = await this.listModels(userId);
      return models.find((m) => m.id === modelId)!;
    }

    const targetPath = this.resolveSafeVisionPath(spec.fileName);
    await fsp.mkdir(this.visionDir, { recursive: true });

    const controller = new AbortController();
    const state: ActiveVisionDownloadState = {
      controller,
      downloadedBytes: 0,
      totalBytes: spec.sizeBytes,
      speedBps: 0,
      etaSeconds: 0,
      startedAt: Date.now(),
    };
    this.activeDownloads.set(modelId, state);

    this.db
      .prepare(
        `UPDATE vision_models
         SET status = 'downloading', downloaded_bytes = 0, error_message = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(new Date().toISOString(), modelId);

    void this.runDownloadTask(spec, targetPath, state);
    const { models } = await this.listModels(userId);
    return models.find((m) => m.id === modelId)!;
  }

  private async runDownloadTask(
    spec: (typeof CURATED_YOLO_VISION_MODELS)[number],
    targetPath: string,
    state: ActiveVisionDownloadState,
  ): Promise<void> {
    const partPath = `${targetPath}.part`;
    try {
      const res = await this.fetcher(spec.downloadUrl, {
        signal: state.controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
      }

      const len = Number(res.headers.get("content-length") || 0);
      if (Number.isFinite(len) && len > 0) {
        state.totalBytes = len;
      }

      const fh = await fsp.open(partPath, "w");
      let lastDbSync = 0;
      try {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          await fh.write(value);
          state.downloadedBytes += value.byteLength;
          const elapsed = Math.max(0.05, (Date.now() - state.startedAt) / 1000);
          state.speedBps = Math.round(state.downloadedBytes / elapsed);
          const rem = Math.max(0, state.totalBytes - state.downloadedBytes);
          state.etaSeconds =
            state.speedBps > 0 ? Math.round(rem / state.speedBps) : 0;

          const nowMs = Date.now();
          if (nowMs - lastDbSync > 400) {
            lastDbSync = nowMs;
            this.db
              .prepare(
                "UPDATE vision_models SET downloaded_bytes = ?, size_bytes = ?, updated_at = ? WHERE id = ?",
              )
              .run(
                state.downloadedBytes,
                state.totalBytes,
                new Date().toISOString(),
                spec.id,
              );
          }
        }
      } finally {
        await fh.close();
      }

      if (state.downloadedBytes < 64) {
        throw new Error("Downloaded ONNX file is empty or truncated");
      }

      await fsp.rename(partPath, targetPath);
      const finishedAt = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE vision_models
           SET status = 'ready', local_path = ?, downloaded_bytes = ?, size_bytes = ?,
               error_message = NULL, installed_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          targetPath,
          state.downloadedBytes,
          state.downloadedBytes,
          finishedAt,
          finishedAt,
          spec.id,
        );
      logger.info("vision_model_ready", {
        output: { modelId: spec.id, bytes: state.downloadedBytes },
      });
    } catch (err: any) {
      await fsp.unlink(partPath).catch(() => {});
      const aborted =
        state.controller.signal.aborted || err?.name === "AbortError";
      this.db
        .prepare(
          "UPDATE vision_models SET status = ?, downloaded_bytes = 0, error_message = ?, updated_at = ? WHERE id = ?",
        )
        .run(
          aborted ? "cancelled" : "error",
          aborted
            ? "Download cancelled by user"
            : err?.message || "Download failed",
          new Date().toISOString(),
          spec.id,
        );
    } finally {
      this.activeDownloads.delete(spec.id);
    }
  }

  public cancelDownload(modelId: string): boolean {
    const active = this.activeDownloads.get(modelId);
    if (!active) return false;
    active.controller.abort();
    return true;
  }

  public async deleteModel(modelId: string): Promise<void> {
    this.ensureCatalogSeeded();
    const row = this.db
      .prepare(
        "SELECT id, file_name, is_custom FROM vision_models WHERE id = ?",
      )
      .get(modelId) as
      { id: string; file_name: string; is_custom: number } | undefined;
    if (!row) {
      throw new VisionModelError(
        "unknown_vision_model",
        404,
        `Vision model '${modelId}' not found`,
      );
    }

    const active = this.activeDownloads.get(modelId);
    if (active) {
      active.controller.abort();
      this.activeDownloads.delete(modelId);
    }

    const targetPath = this.resolveSafeVisionPath(row.file_name);
    await fsp.unlink(targetPath).catch(() => {});
    await fsp.unlink(`${targetPath}.part`).catch(() => {});

    if (row.is_custom) {
      this.db.prepare("DELETE FROM vision_models WHERE id = ?").run(modelId);
    } else {
      const spec = CURATED_YOLO_VISION_MODELS.find((m) => m.id === modelId);
      this.db
        .prepare(
          `UPDATE vision_models
           SET status = 'not_downloaded', local_path = NULL, downloaded_bytes = 0,
               size_bytes = ?, error_message = NULL, installed_at = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(spec?.sizeBytes || 0, new Date().toISOString(), modelId);
    }
  }
}
