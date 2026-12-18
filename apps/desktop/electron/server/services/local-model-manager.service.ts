import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
  HardwareEvaluationReport,
  HuggingFaceGgufFile,
  HuggingFaceLookupResult,
  LocalModelEligibility,
  LocalModelId,
  LocalModelItem,
  LocalModelStatus,
  LocalModelWeightFormat,
} from "@vrm/platform-contracts";
import { DEFAULT_MODEL_PARAMETERS, LOCAL_QWEN3_MODELS } from "@vrm/shared";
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

function normalizeHuggingFaceRepoId(raw: string): string {
  let cleaned = raw.trim();
  cleaned = cleaned.replace(/^https?:\/\/(?:www\.)?huggingface\.co\//i, "");
  cleaned = cleaned.replace(/\/(?:tree|blob|resolve)\/.*$/i, "");
  cleaned = cleaned.replace(/^\/+|\/+$/g, "");
  if (
    cleaned.includes("..") ||
    !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(cleaned)
  ) {
    throw new LocalModelGateError(
      "invalid_huggingface_repo",
      400,
      "Enter a valid HuggingFace repository ID (e.g. unsloth/Qwen3-0.6B-GGUF)",
    );
  }
  return cleaned;
}

function detectWeightFormat(filename: string): LocalModelWeightFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".gguf")) return "gguf";
  if (lower.endsWith(".safetensors")) return "safetensors";
  return null;
}

function inferQuantization(filename: string): string {
  const m = filename.match(
    /(Q\d+_[A-Z0-9_]+|BF16|FP16|F16|F32|FP8|INT8|INT4|IQ\d+_[A-Z0-9]+)/i,
  );
  if (m) return m[1]!.toUpperCase();
  return detectWeightFormat(filename) === "safetensors"
    ? "SAFETENSORS"
    : "GGUF";
}

function inferParamSize(text: string): string {
  const m = text.match(/(\d+(?:\.\d+)?[BM])\b/i);
  return m ? m[1]!.toUpperCase() : "Custom";
}

interface ResolvedLocalSpec {
  id: string;
  displayName: string;
  family: string;
  parameterSize: string;
  quantization: string;
  weightFormat: LocalModelWeightFormat;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  source: "builtin" | "huggingface";
  repoId?: string;
  shardFiles?: string[];
  configFiles?: string[];
}

export class LocalModelManagerService {
  private readonly activeDownloads = new Map<string, ActiveDownloadState>();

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

  public isSupportedModelId(modelId: string): boolean {
    if (LOCAL_QWEN3_MODELS.some((m) => m.id === modelId)) return true;
    const row = this.db
      .prepare("SELECT 1 FROM local_models WHERE id = ?")
      .get(modelId);
    return Boolean(row);
  }

  private resolveModelSpec(modelId: string): ResolvedLocalSpec | null {
    const builtin = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId);
    if (builtin) {
      return {
        ...builtin,
        weightFormat: detectWeightFormat(builtin.fileName) ?? "gguf",
        source: "builtin",
      };
    }
    const row = this.db
      .prepare("SELECT * FROM local_models WHERE id = ?")
      .get(modelId) as Record<string, any> | undefined;
    if (!row) return null;
    let meta: {
      downloadUrl?: string;
      repoId?: string;
      format?: LocalModelWeightFormat;
      shardFiles?: string[];
      configFiles?: string[];
    } = {};
    if (typeof row.hardware_report_json === "string") {
      try {
        meta = JSON.parse(row.hardware_report_json);
      } catch {
        meta = {};
      }
    }
    const downloadUrl =
      meta.downloadUrl ||
      (meta.repoId
        ? `https://huggingface.co/${meta.repoId}/resolve/main/${encodeURIComponent(String(row.file_name))}`
        : "");
    if (!downloadUrl) return null;
    return {
      id: String(row.id),
      displayName: String(row.display_name),
      family: String(row.family || "huggingface"),
      parameterSize: String(row.parameter_size || "Custom"),
      quantization: String(row.quantization || "GGUF"),
      weightFormat:
        meta.format ?? detectWeightFormat(String(row.file_name)) ?? "gguf",
      fileName: String(row.file_name),
      downloadUrl,
      sizeBytes: Number(row.size_bytes || 0),
      source: "huggingface",
      repoId: meta.repoId,
      shardFiles: Array.isArray(meta.shardFiles) ? meta.shardFiles : undefined,
      configFiles: Array.isArray(meta.configFiles)
        ? meta.configFiles
        : undefined,
    };
  }

  public async lookupHuggingFaceRepo(
    repoInput: string,
  ): Promise<HuggingFaceLookupResult> {
    const repoId = normalizeHuggingFaceRepoId(repoInput);
    const apiUrl = `https://huggingface.co/api/models/${repoId}?blobs=true`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);

    try {
      const res = await this.fetcher(apiUrl, { signal: controller.signal });
      if (!res.ok) {
        logger.warn("huggingface_repo_lookup_failed", {
          system: "TS-ControlPlane",
          service: "LocalModelManagerService",
          output: { repoId, status: res.status },
        });
        throw new LocalModelGateError(
          "huggingface_repo_not_found",
          res.status === 404 || res.status === 401 ? 404 : 502,
          `HuggingFace repository "${repoId}" was not found or is private (HTTP ${res.status}).`,
        );
      }
      const data = (await res.json()) as {
        siblings?: Array<{
          rfilename?: string;
          size?: number;
          lfs?: { size?: number };
        }>;
      };
      const files: HuggingFaceGgufFile[] = [];
      const safetensorsEntries: Array<{
        filename: string;
        sizeBytes: number | null;
      }> = [];
      const configFiles: string[] = [];
      let configBytesSum = 0;

      for (const s of data.siblings || []) {
        const fname = String(s.rfilename || "");
        if (
          fname.includes("/") ||
          fname.includes("\\") ||
          fname.includes("..")
        ) {
          continue;
        }
        const sizeBytes =
          typeof s.size === "number"
            ? s.size
            : typeof s.lfs?.size === "number"
              ? s.lfs.size
              : null;
        const lower = fname.toLowerCase();
        if (lower.endsWith(".gguf")) {
          files.push({
            filename: fname,
            sizeBytes,
            quantization: inferQuantization(fname),
            format: "gguf",
          });
          continue;
        }
        if (lower.endsWith(".safetensors")) {
          safetensorsEntries.push({ filename: fname, sizeBytes });
          continue;
        }
        if (
          !fname.startsWith(".") &&
          (lower.endsWith(".json") ||
            lower === "merges.txt" ||
            lower === "tokenizer.model")
        ) {
          configFiles.push(fname);
          if (typeof sizeBytes === "number" && sizeBytes > 0) {
            configBytesSum += sizeBytes;
          }
        }
      }

      if (safetensorsEntries.length > 0) {
        safetensorsEntries.sort((a, b) => a.filename.localeCompare(b.filename));
        const shardFiles = safetensorsEntries.map((e) => e.filename);
        const allHaveSizes = safetensorsEntries.every(
          (e) => typeof e.sizeBytes === "number" && e.sizeBytes > 0,
        );
        const totalStBytes = allHaveSizes
          ? safetensorsEntries.reduce((acc, e) => acc + (e.sizeBytes ?? 0), 0) +
            configBytesSum
          : null;
        const primary = shardFiles[0]!;
        const baseQuant = inferQuantization(primary);
        files.push({
          filename: primary,
          sizeBytes: totalStBytes,
          quantization:
            shardFiles.length > 1
              ? `${baseQuant} (${shardFiles.length} parts)`
              : baseQuant,
          format: "safetensors",
          shardCount: shardFiles.length,
          shardFiles,
          configFiles: configFiles.sort(),
        });
      }
      if (files.length === 0) {
        logger.warn("huggingface_no_model_files", {
          system: "TS-ControlPlane",
          service: "LocalModelManagerService",
          output: {
            repoId,
            reason: "Repository contains no .gguf or .safetensors weight files",
          },
        });
        throw new LocalModelGateError(
          "no_model_files_found",
          404,
          `No .gguf or .safetensors weight files found in HuggingFace repository "${repoId}".`,
        );
      }
      return { repoId, files };
    } catch (err: any) {
      if (err instanceof LocalModelGateError) throw err;
      throw new LocalModelGateError(
        "huggingface_lookup_failed",
        502,
        err?.message || `Failed to query HuggingFace repository "${repoId}".`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  public async registerAndDownloadHuggingFaceModel(input: {
    repoId: string;
    filename: string;
    displayName?: string;
    sizeBytes?: number | null;
    shardFiles?: string[];
    configFiles?: string[];
  }): Promise<LocalModelItem> {
    const repoId = normalizeHuggingFaceRepoId(input.repoId);
    const filename = path.basename(String(input.filename || "").trim());
    const format = detectWeightFormat(filename);
    if (!filename || !format || filename.includes("..")) {
      throw new LocalModelGateError(
        "invalid_model_filename",
        400,
        "A valid .gguf or .safetensors filename is required.",
      );
    }

    const cleanShards =
      format === "safetensors" && Array.isArray(input.shardFiles)
        ? Array.from(
            new Set(
              input.shardFiles
                .map((f) => path.basename(String(f || "").trim()))
                .filter(
                  (f) =>
                    f.toLowerCase().endsWith(".safetensors") &&
                    !f.includes(".."),
                ),
            ),
          )
        : [];
    const cleanConfigs =
      format === "safetensors" && Array.isArray(input.configFiles)
        ? Array.from(
            new Set(
              input.configFiles
                .map((f) => path.basename(String(f || "").trim()))
                .filter((f) => Boolean(f) && !f.includes("..")),
            ),
          )
        : [];

    const slugBase =
      format === "safetensors"
        ? repoId
        : `${repoId}--${filename.replace(/\.gguf$/i, "")}`;
    const safeSlug = slugBase.replace(/[^a-zA-Z0-9._-]/g, "--").slice(0, 96);
    const modelId = `hf--${safeSlug}`;
    const downloadUrl = `https://huggingface.co/${repoId}/resolve/main/${encodeURIComponent(filename)}`;
    const quant =
      cleanShards.length > 1
        ? `${inferQuantization(filename)} (${cleanShards.length} parts)`
        : inferQuantization(filename);
    const paramSize = inferParamSize(`${repoId} ${filename}`);
    const displayName =
      input.displayName?.trim() || `${repoId.split("/")[1]} (${quant})`;
    const sizeBytes =
      typeof input.sizeBytes === "number" && input.sizeBytes > 0
        ? Math.floor(input.sizeBytes)
        : 0;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO local_models (
          id, display_name, family, parameter_size, quantization, file_name,
          local_path, size_bytes, downloaded_bytes, status, hardware_eligible,
          hardware_report_json, updated_at
        ) VALUES (?, ?, 'huggingface', ?, ?, ?, NULL, ?, 0, 'not_downloaded', 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          display_name = excluded.display_name,
          quantization = excluded.quantization,
          file_name = excluded.file_name,
          size_bytes = CASE WHEN excluded.size_bytes > 0 THEN excluded.size_bytes ELSE local_models.size_bytes END,
          hardware_report_json = excluded.hardware_report_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        modelId,
        displayName,
        paramSize,
        quant,
        filename,
        sizeBytes,
        JSON.stringify({
          downloadUrl,
          repoId,
          format,
          shardFiles: cleanShards.length > 0 ? cleanShards : undefined,
          configFiles: cleanConfigs.length > 0 ? cleanConfigs : undefined,
        }),
        now,
      );

    return this.startDownload(modelId);
  }

  /**
   * Resolves a model filename strictly inside `this.modelsDir` to prevent path traversal.
   */
  public resolveSafeModelPath(fileName: string, subDir?: string): string {
    const cleanName = path.basename(fileName);
    if (!cleanName || cleanName !== fileName || cleanName.includes("..")) {
      throw new LocalModelGateError(
        "invalid_model_path",
        400,
        "Invalid local model filename",
      );
    }
    const root = path.resolve(this.modelsDir);
    let baseDir = root;
    if (subDir) {
      const cleanSub = path.basename(subDir);
      if (!cleanSub || cleanSub !== subDir || cleanSub.includes("..")) {
        throw new LocalModelGateError(
          "invalid_model_path",
          400,
          "Invalid local model subdirectory",
        );
      }
      baseDir = path.resolve(root, cleanSub);
    }
    const resolved = path.resolve(baseDir, cleanName);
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
      `INSERT INTO local_models (
        id, display_name, family, parameter_size, quantization, file_name,
        local_path, size_bytes, downloaded_bytes, status, hardware_eligible, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, 'not_downloaded', 0, ?)
      ON CONFLICT(id) DO UPDATE SET
        display_name = excluded.display_name,
        file_name = CASE WHEN local_models.status != 'ready' THEN excluded.file_name ELSE local_models.file_name END,
        size_bytes = CASE WHEN local_models.status != 'ready' THEN excluded.size_bytes ELSE local_models.size_bytes END`,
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
      const eligibility: LocalModelEligibility = hardwareReport
        .modelEligibility[spec.id] || {
        modelId: spec.id,
        eligible: true,
        tier: "compatible",
        estimatedTokensPerSec: 15,
        checks: [],
        blockingReasons: [],
        warnings: [],
      };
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
        weightFormat: detectWeightFormat(spec.fileName) ?? "gguf",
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

    const builtinIds = new Set<string>(LOCAL_QWEN3_MODELS.map((m) => m.id));
    const customRows = rows.filter((r) => !builtinIds.has(String(r.id)));
    for (const row of customRows) {
      const id = String(row.id);
      const spec = this.resolveModelSpec(id);
      if (!spec) continue;
      const active = this.activeDownloads.get(id);
      let status = (row.status || "not_downloaded") as LocalModelStatus;
      let downloadedBytes = Number(row.downloaded_bytes || 0);
      let totalBytes = Number(row.size_bytes || spec.sizeBytes);
      let localPath: string | null = row.local_path || null;

      if (status === "downloading" && !active) status = "cancelled";
      if (status === "ready") {
        const expectedPath =
          localPath ||
          this.resolveSafeModelPath(
            spec.fileName,
            spec.weightFormat === "safetensors" ? spec.id : undefined,
          );
        const missingShard =
          spec.weightFormat === "safetensors" && spec.shardFiles?.length
            ? spec.shardFiles.some(
                (sf) =>
                  !fs.existsSync(path.join(path.dirname(expectedPath), sf)),
              )
            : false;
        if (!fs.existsSync(expectedPath) || missingShard) {
          status = "not_downloaded";
          localPath = null;
          downloadedBytes = 0;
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
      const customEligibility: LocalModelEligibility = {
        modelId: id as LocalModelId,
        eligible: true,
        tier: "compatible",
        estimatedTokensPerSec: 15,
        checks: [],
        blockingReasons: [],
        warnings: [],
      };
      models.push({
        id,
        provider: "local",
        displayName: spec.displayName,
        family: spec.family,
        parameterSize: spec.parameterSize,
        quantization: spec.quantization,
        weightFormat: detectWeightFormat(spec.fileName) ?? "gguf",
        fileName: spec.fileName,
        downloadUrl: spec.downloadUrl,
        source: "huggingface",
        repoId: spec.repoId,
        sizeBytes: totalBytes,
        downloadedBytes,
        percent,
        speedBps,
        etaSeconds,
        localPath,
        status,
        errorMessage: row.error_message || undefined,
        installedAt: row.installed_at || undefined,
        updatedAt: row.updated_at || hardwareReport.evaluatedAt,
        requirements: {
          minRamGb: 4,
          recommendedRamGb: 8,
          minFreeRamGb: 1,
          minDiskGb: 1,
          minCpuCores: 2,
          recommendedVramGb: 2,
        },
        defaultParameters: { ...DEFAULT_MODEL_PARAMETERS },
        eligibility: customEligibility,
      });
    }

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

    const spec = this.resolveModelSpec(modelId);
    if (!spec) {
      throw new LocalModelGateError(
        "unknown_local_model",
        404,
        `Unsupported local model: ${modelId}`,
      );
    }
    const report = await this.hardwareEvaluator.evaluate({
      modelsDir: this.modelsDir,
      forceRefresh: true,
    });
    const eligibility: LocalModelEligibility = report.modelEligibility[
      modelId
    ] || {
      modelId: modelId as LocalModelId,
      eligible: true,
      tier: "compatible",
      estimatedTokensPerSec: 15,
      checks: [],
      blockingReasons: [],
      warnings: [],
    };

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

    const targetPath = this.resolveSafeModelPath(
      spec.fileName,
      spec.source === "huggingface" && spec.weightFormat === "safetensors"
        ? spec.id
        : undefined,
    );
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });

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
    const reportPayload =
      spec.source === "huggingface"
        ? {
            ...eligibility,
            downloadUrl: spec.downloadUrl,
            repoId: spec.repoId,
            format: spec.weightFormat,
            shardFiles: spec.shardFiles,
            configFiles: spec.configFiles,
          }
        : eligibility;
    this.db
      .prepare(
        `UPDATE local_models
         SET status = 'downloading', downloaded_bytes = 0, error_message = NULL,
             hardware_eligible = 1, hardware_report_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(JSON.stringify(reportPayload), now, modelId);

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

  private async fetchSafetensorsCompanionFiles(
    repoId: string,
    targetDir: string,
    signal: AbortSignal,
    extraFiles: string[] = [],
  ): Promise<void> {
    const companionNames = Array.from(
      new Set([
        ...extraFiles,
        "config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "generation_config.json",
        "vocab.json",
        "merges.txt",
        "special_tokens_map.json",
        "model.safetensors.index.json",
      ]),
    );
    const downloadedShards = new Set<string>();
    const tryFetchToFile = async (filename: string): Promise<string | null> => {
      const clean = path.basename(filename);
      if (!clean || clean !== filename || clean.includes("..")) return null;
      const dest = path.join(targetDir, clean);
      if (fs.existsSync(dest)) return null;
      const url = `https://huggingface.co/${repoId}/resolve/main/${encodeURIComponent(clean)}`;
      try {
        const res = await this.fetcher(url, { signal });
        if (!res.ok) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        await fsp.writeFile(dest, buf);
        return clean === "model.safetensors.index.json"
          ? buf.toString("utf-8")
          : null;
      } catch {
        return null;
      }
    };

    let indexText: string | null = null;
    for (const name of companionNames) {
      if (signal.aborted) return;
      const maybeIndex = await tryFetchToFile(name);
      if (maybeIndex) indexText = maybeIndex;
    }

    if (indexText) {
      try {
        const parsed = JSON.parse(indexText) as {
          weight_map?: Record<string, string>;
        };
        const shardNames = new Set(
          Object.values(parsed.weight_map || {}).filter(
            (v): v is string =>
              typeof v === "string" &&
              v.toLowerCase().endsWith(".safetensors") &&
              !v.includes("/") &&
              !v.includes("\\") &&
              !v.includes(".."),
          ),
        );
        for (const shard of shardNames) {
          if (signal.aborted || downloadedShards.has(shard)) continue;
          downloadedShards.add(shard);
          const dest = path.join(targetDir, shard);
          if (!fs.existsSync(dest)) {
            await tryFetchToFile(shard);
          }
        }
      } catch {
        // Ignore malformed index json
      }
    }
  }

  private async streamFileToDisk(
    url: string,
    destPath: string,
    modelId: string,
    state: ActiveDownloadState,
    expectedSha256?: string,
  ): Promise<void> {
    const partPath = `${destPath}.part`;
    try {
      const res = await this.fetcher(url, {
        signal: state.controller.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(
          `Download failed with HTTP ${res.status} ${res.statusText || ""}`.trim(),
        );
      }

      const contentLength = Number(res.headers.get("content-length") || 0);
      if (
        state.totalBytes === 0 &&
        Number.isFinite(contentLength) &&
        contentLength > 0
      ) {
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
          }
        }
      } finally {
        await fileHandle.close();
      }

      if (expectedSha256) {
        this.db
          .prepare(
            "UPDATE local_models SET status = 'verifying', updated_at = ? WHERE id = ?",
          )
          .run(new Date().toISOString(), modelId);
        const digest = hash.digest("hex");
        if (digest.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
          throw new Error(
            `Checksum mismatch (expected ${expectedSha256.slice(0, 12)}..., got ${digest.slice(0, 12)}...)`,
          );
        }
      }

      await fsp.rename(partPath, destPath);
    } catch (err) {
      await fsp.unlink(partPath).catch(() => {});
      throw err;
    }
  }

  private async runDownloadTask(
    modelId: string,
    spec: ResolvedLocalSpec,
    targetPath: string,
    state: ActiveDownloadState,
    expectedSha256?: string,
  ): Promise<void> {
    const partPath = `${targetPath}.part`;
    try {
      const targetDir = path.dirname(targetPath);
      const isMultiPartSafetensors =
        spec.source === "huggingface" &&
        spec.weightFormat === "safetensors" &&
        Boolean(spec.repoId) &&
        (spec.shardFiles?.length ?? 0) > 1;

      if (isMultiPartSafetensors && spec.repoId && spec.shardFiles) {
        for (const shard of spec.shardFiles) {
          const shardDest = this.resolveSafeModelPath(shard, spec.id);
          const shardUrl = `https://huggingface.co/${spec.repoId}/resolve/main/${encodeURIComponent(shard)}`;
          await this.streamFileToDisk(shardUrl, shardDest, modelId, state);
        }
      } else {
        await this.streamFileToDisk(
          spec.downloadUrl,
          targetPath,
          modelId,
          state,
          expectedSha256,
        );
      }

      if (state.downloadedBytes === 0) {
        throw new Error("Downloaded model file is empty");
      }

      if (
        spec.source === "huggingface" &&
        spec.weightFormat === "safetensors" &&
        spec.repoId
      ) {
        await this.fetchSafetensorsCompanionFiles(
          spec.repoId,
          targetDir,
          state.controller.signal,
          spec.configFiles ?? [],
        );
      }
      const finishedAt = new Date().toISOString();
      if (!this.db.isOpen) return;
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

      logger.info("local_model_ready", {
        system: "TS-ControlPlane",
        service: "LocalModelManagerService",
        output: { modelId, bytes: state.downloadedBytes },
      });
    } catch (err: any) {
      await fsp.unlink(partPath).catch(() => {});
      const aborted =
        state.controller.signal.aborted || err?.name === "AbortError";
      const nextStatus: LocalModelStatus = aborted ? "cancelled" : "error";
      const errMsg = aborted
        ? "Download cancelled by user"
        : err?.message || "Local model download failed";

      if (this.db.isOpen) {
        this.db
          .prepare(
            `UPDATE local_models
             SET status = ?, downloaded_bytes = 0, error_message = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(nextStatus, errMsg, new Date().toISOString(), modelId);
      }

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

    const spec = this.resolveModelSpec(modelId);
    if (!spec) return;
    const targetPath = this.resolveSafeModelPath(spec.fileName);
    await fsp.unlink(targetPath).catch(() => {});
    await fsp.unlink(`${targetPath}.part`).catch(() => {});

    if (spec.source === "huggingface") {
      if (spec.weightFormat === "safetensors") {
        await fsp
          .rm(path.join(this.modelsDir, spec.id), {
            recursive: true,
            force: true,
          })
          .catch(() => {});
      }
      this.db.prepare("DELETE FROM local_models WHERE id = ?").run(modelId);
      return;
    }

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
