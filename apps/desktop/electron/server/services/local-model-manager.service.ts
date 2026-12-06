import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  HardwareEvaluationReport,
  LocalModelId,
  LocalModelItem,
  LocalModelStatus,
} from "@vrm/platform-contracts";
import { LOCAL_QWEN3_MODELS } from "@vrm/shared";
import { HardwareEvaluatorService } from "./hardware-evaluator.service.js";
import { createLogger } from "./logger.js";

const logger = createLogger("LocalModelManager");

export class LocalModelGateError extends Error {
  constructor(
    public readonly code: string,
    public readonly httpStatus: number,
    message: string,
    public readonly blockingReasons: string[] = [],
  ) {
    super(message);
    this.name = "LocalModelGateError";
  }
}

export type LocalModelFetcher = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<Response>;

interface ActiveDownloadState {
  controller: AbortController;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  etaSeconds: number;
  startedAt: number;
}

export class LocalModelManagerService {
  private readonly activeDownloads = new Map<
    LocalModelId,
    ActiveDownloadState
  >();
  private disposed = false;

  constructor(
    private readonly db: DatabaseSync,
    public readonly modelsDir: string,
    public readonly hardwareEvaluator: HardwareEvaluatorService = new HardwareEvaluatorService(
      modelsDir,
    ),
    private readonly fetcher: LocalModelFetcher = (url, init) =>
      fetch(url, init),
  ) {
    this.ensureCatalogSeeded();
  }

  private safeDbWrite(fn: () => void): void {
    if (this.disposed) return;
    try {
      fn();
    } catch (err: any) {
      const code = err?.code;
      const msg = String(err?.message || "");
      if (
        code === "ERR_INVALID_STATE" ||
        msg.includes("database is not open")
      ) {
        return;
      }
      throw err;
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const active of this.activeDownloads.values()) {
      active.controller.abort();
    }
    this.activeDownloads.clear();
  }

  public isSupportedModelId(modelId: string): modelId is LocalModelId {
    return LOCAL_QWEN3_MODELS.some((m) => m.id === modelId);
  }

  /**
   * Resolves a model filename strictly inside `this.modelsDir` to prevent path traversal.
   */
  public resolveSafeModelPath(fileName: string): string {
    const cleanName = path.basename(fileName);
    if (!cleanName || cleanName !== fileName || cleanName.includes("..")) {
      throw new LocalModelGateError(
        "invalid_model_path",
        400,
        "Invalid local model filename",
      );
    }
    const root = path.resolve(this.modelsDir);
    const resolved = path.resolve(root, cleanName);
    if (!resolved.startsWith(root + path.sep) && resolved !== root) {
      throw new LocalModelGateError(
        "invalid_model_path",
        400,
        "Model path escapes managed models directory",
      );
    }
    return resolved;
  }

  private ensureCatalogSeeded(): void {
    const tableExists = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_models'",
      )
      .get();
    if (!tableExists) return;

    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO local_models (
        id, display_name, family, parameter_size, quantization, file_name,
        local_path, size_bytes, downloaded_bytes, status, hardware_eligible, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, 'not_downloaded', 0, ?)`,
    );

    for (const model of LOCAL_QWEN3_MODELS) {
      stmt.run(
        model.id,
        model.displayName,
        model.family,
        model.parameterSize,
        model.quantization,
        model.fileName,
        model.sizeBytes,
        now,
      );
    }
  }

  public async listModels(options?: { refreshHardware?: boolean }): Promise<{
    models: LocalModelItem[];
    hardwareReport: HardwareEvaluationReport;
  }> {
    this.ensureCatalogSeeded();
    const hardwareReport = await this.hardwareEvaluator.evaluate({
      modelsDir: this.modelsDir,
      forceRefresh: options?.refreshHardware,
    });

    const rows = this.db.prepare("SELECT * FROM local_models").all() as Array<
      Record<string, any>
    >;

    const models: LocalModelItem[] = LOCAL_QWEN3_MODELS.map((spec) => {
      const row = rows.find((r) => r.id === spec.id);
      const eligibility = hardwareReport.modelEligibility[spec.id];
      const active = this.activeDownloads.get(spec.id);

      let status = (row?.status || "not_downloaded") as LocalModelStatus;
      let downloadedBytes = Number(row?.downloaded_bytes || 0);
      let totalBytes = Number(row?.size_bytes || spec.sizeBytes);
      let localPath: string | null = row?.local_path || null;

      // Reconcile stale "downloading" DB state if app restarted mid-download
      if (status === "downloading" && !active) {
        status = "cancelled";
      }

      // Reconcile ready state against actual file on disk
      if (status === "ready") {
        const expectedPath =
          localPath || this.resolveSafeModelPath(spec.fileName);
        if (!fs.existsSync(expectedPath)) {
          status = "not_downloaded";
          localPath = null;
          downloadedBytes = 0;
          this.db
            .prepare(
              `UPDATE local_models SET status = 'not_downloaded', local_path = NULL, downloaded_bytes = 0, updated_at = ? WHERE id = ?`,
            )
            .run(new Date().toISOString(), spec.id);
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

      return {
        id: spec.id,
        provider: "local",
        displayName: spec.displayName,
        family: spec.family,
        parameterSize: spec.parameterSize,
        quantization: spec.quantization,
        fileName: spec.fileName,
        downloadUrl: spec.downloadUrl,
        sizeBytes: totalBytes,
        downloadedBytes,
        percent,
        speedBps,
        etaSeconds,
        localPath,
        status,
        errorMessage: row?.error_message || undefined,
        installedAt: row?.installed_at || undefined,
        updatedAt: row?.updated_at || hardwareReport.evaluatedAt,
        requirements: { ...spec.requirements },
        defaultParameters: { ...spec.defaultParameters },
        eligibility,
      };
    });

    return { models, hardwareReport };
  }

  public getReadyModelPath(modelId: string): string | null {
    if (!this.isSupportedModelId(modelId)) return null;
    const row = this.db
      .prepare(
        "SELECT status, local_path, file_name FROM local_models WHERE id = ?",
      )
      .get(modelId) as
      | { status: string; local_path: string | null; file_name: string }
      | undefined;
    if (!row || row.status !== "ready") return null;
    const resolved = row.local_path
      ? path.resolve(row.local_path)
      : this.resolveSafeModelPath(row.file_name);
    const safeRoot = path.resolve(this.modelsDir);
    if (!resolved.startsWith(safeRoot + path.sep)) return null;
    if (!fs.existsSync(resolved)) return null;
    return resolved;
  }

  public getFirstReadyModel(): { id: LocalModelId; localPath: string } | null {
    for (const spec of LOCAL_QWEN3_MODELS) {
      const p = this.getReadyModelPath(spec.id);
      if (p) return { id: spec.id, localPath: p };
    }
    return null;
  }

  /**
   * Starts a hardware-gated model download. Rejects with HTTP 422 if the host fails minimum hardware checks.
   */
  public async startDownload(
    modelId: string,
    options?: { expectedSha256?: string },
  ): Promise<LocalModelItem> {
    if (!this.isSupportedModelId(modelId)) {
      throw new LocalModelGateError(
        "unknown_local_model",
        404,
        `Unsupported local model: ${modelId}`,
      );
    }

    const spec = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId)!;
    const report = await this.hardwareEvaluator.evaluate({
      modelsDir: this.modelsDir,
      forceRefresh: true,
    });
    const eligibility = report.modelEligibility[modelId];

    if (!eligibility.eligible) {
      throw new LocalModelGateError(
        "hardware_requirements_not_met",
        422,
        `Host hardware does not meet minimum requirements for ${spec.displayName}: ${eligibility.blockingReasons.join("; ")}`,
        eligibility.blockingReasons,
      );
    }

    const existingActive = this.activeDownloads.get(modelId);
    if (existingActive) {
      const { models } = await this.listModels();
      return models.find((m) => m.id === modelId)!;
    }

    const targetPath = this.resolveSafeModelPath(spec.fileName);
    await fsp.mkdir(this.modelsDir, { recursive: true });

    const controller = new AbortController();
    const state: ActiveDownloadState = {
      controller,
      downloadedBytes: 0,
      totalBytes: spec.sizeBytes,
      speedBps: 0,
      etaSeconds: 0,
      startedAt: Date.now(),
    };
    this.activeDownloads.set(modelId, state);

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE local_models
         SET status = 'downloading', downloaded_bytes = 0, error_message = NULL,
             hardware_eligible = 1, hardware_report_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(JSON.stringify(eligibility), now, modelId);

    // Execute streaming download asynchronously in background
    void this.runDownloadTask(
      modelId,
      spec,
      targetPath,
      state,
      options?.expectedSha256,
    );

    const { models } = await this.listModels();
    return models.find((m) => m.id === modelId)!;
  }

  private async runDownloadTask(
    modelId: LocalModelId,
    spec: (typeof LOCAL_QWEN3_MODELS)[number],
    targetPath: string,
    state: ActiveDownloadState,
    expectedSha256?: string,
  ): Promise<void> {
    const partPath = `${targetPath}.part`;
    try {
      const res = await this.fetcher(spec.downloadUrl, {
        signal: state.controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(
          `Download failed with HTTP ${res.status} ${res.statusText || ""}`.trim(),
        );
      }

      const contentLength = Number(res.headers.get("content-length") || 0);
      if (Number.isFinite(contentLength) && contentLength > 0) {
        state.totalBytes = contentLength;
      }

      const hash = crypto.createHash("sha256");
      const fileHandle = await fsp.open(partPath, "w");
      let lastDbSync = 0;

      try {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          await fileHandle.write(value);
          if (expectedSha256) {
            hash.update(value);
          }

          state.downloadedBytes += value.byteLength;
          const elapsedSec = Math.max(
            0.05,
            (Date.now() - state.startedAt) / 1000,
          );
          state.speedBps = Math.round(state.downloadedBytes / elapsedSec);
          const remaining = Math.max(
            0,
            state.totalBytes - state.downloadedBytes,
          );
          state.etaSeconds =
            state.speedBps > 0 ? Math.round(remaining / state.speedBps) : 0;

          const nowMs = Date.now();
          if (nowMs - lastDbSync > 400) {
            lastDbSync = nowMs;
            this.safeDbWrite(() => {
              this.db
                .prepare(
                  "UPDATE local_models SET downloaded_bytes = ?, size_bytes = ?, updated_at = ? WHERE id = ?",
                )
                .run(
                  state.downloadedBytes,
                  state.totalBytes,
                  new Date().toISOString(),
                  modelId,
                );
            });
          }
        }
      } finally {
        await fileHandle.close();
      }

      if (state.downloadedBytes === 0) {
        throw new Error("Downloaded model file is empty");
      }

      if (expectedSha256) {
        this.safeDbWrite(() => {
          this.db
            .prepare(
              "UPDATE local_models SET status = 'verifying', updated_at = ? WHERE id = ?",
            )
            .run(new Date().toISOString(), modelId);
        });
        const digest = hash.digest("hex");
        if (digest.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
          throw new Error(
            `Checksum mismatch (expected ${expectedSha256.slice(0, 12)}..., got ${digest.slice(0, 12)}...)`,
          );
        }
      }

      await fsp.rename(partPath, targetPath);
      const finishedAt = new Date().toISOString();
      this.safeDbWrite(() => {
        this.db
          .prepare(
            `UPDATE local_models
             SET status = 'ready', local_path = ?, downloaded_bytes = ?, size_bytes = ?,
                 sha256 = ?, error_message = NULL, installed_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            targetPath,
            state.downloadedBytes,
            state.downloadedBytes,
            expectedSha256 || null,
            finishedAt,
            finishedAt,
            modelId,
          );
      });

      logger.info("local_model_ready", {
        system: "TS-ControlPlane",
        service: "LocalModelManagerService",
        output: { modelId, bytes: state.downloadedBytes },
      });
    } catch (err: any) {
      await fsp.unlink(partPath).catch(() => {});
      const aborted =
        this.disposed ||
        state.controller.signal.aborted ||
        err?.name === "AbortError";
      const nextStatus: LocalModelStatus = aborted ? "cancelled" : "error";
      const errMsg = aborted
        ? "Download cancelled by user"
        : err?.message || "Local model download failed";

      this.safeDbWrite(() => {
        this.db
          .prepare(
            `UPDATE local_models
             SET status = ?, downloaded_bytes = 0, error_message = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextStatus, errMsg, new Date().toISOString(), modelId);
      });

      logger.warn("local_model_download_stopped", {
        system: "TS-ControlPlane",
        service: "LocalModelManagerService",
        output: { modelId, status: nextStatus, errorMessage: errMsg },
      });
    } finally {
      this.activeDownloads.delete(modelId);
    }
  }

  public async cancelDownload(modelId: string): Promise<boolean> {
    if (!this.isSupportedModelId(modelId)) {
      throw new LocalModelGateError(
        "unknown_local_model",
        404,
        `Unsupported local model: ${modelId}`,
      );
    }
    const active = this.activeDownloads.get(modelId);
    if (!active) return false;
    active.controller.abort();
    return true;
  }

  public async deleteModel(modelId: string): Promise<void> {
    if (!this.isSupportedModelId(modelId)) {
      throw new LocalModelGateError(
        "unknown_local_model",
        404,
        `Unsupported local model: ${modelId}`,
      );
    }
    const active = this.activeDownloads.get(modelId);
    if (active) {
      active.controller.abort();
      this.activeDownloads.delete(modelId);
    }

    const spec = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId)!;
    const targetPath = this.resolveSafeModelPath(spec.fileName);
    await fsp.unlink(targetPath).catch(() => {});
    await fsp.unlink(`${targetPath}.part`).catch(() => {});

    this.db
      .prepare(
        `UPDATE local_models
         SET status = 'not_downloaded', local_path = NULL, downloaded_bytes = 0,
             size_bytes = ?, sha256 = NULL, error_message = NULL, installed_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(spec.sizeBytes, new Date().toISOString(), modelId);
  }
}
