import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  IngestionMediaKind,
  IngestScannedFileSummaryDTO,
  IngestSelectionGrantDTO,
} from "@vrm/platform-contracts";

export interface IngestScanLimits {
  maxFilesPerBatch: number;
  maxTotalBatchBytes: number;
  maxDepth: number;
  maxTextFileBytes: number;
  maxImageBytes: number;
  maxAudioBytes: number;
  grantTtlMs: number;
}

export const DEFAULT_INGEST_LIMITS: IngestScanLimits = {
  maxFilesPerBatch: 200,
  maxTotalBatchBytes: 50 * 1024 * 1024,
  maxDepth: 8,
  maxTextFileBytes: 2 * 1024 * 1024,
  maxImageBytes: 5 * 1024 * 1024,
  maxAudioBytes: 10 * 1024 * 1024,
  grantTtlMs: 15 * 60 * 1000,
};

const BLOCKED_DIRECTORY_NAMES = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".cache",
]);

const BLOCKED_EXTENSION_SET = new Set([
  "env",
  "pem",
  "key",
  "p12",
  "pfx",
  "jks",
  "db",
  "sqlite",
  "sqlite3",
]);

const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"]);
const TEXT_EXTENSIONS = new Set([
  "txt",
  "json",
  "csv",
  "tsv",
  "yaml",
  "yml",
  "log",
  "rst",
]);
const CODE_EXTENSIONS = new Set(["py"]);
const IMAGE_EXTENSIONS = new Map<string, string>([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
  ["bmp", "image/bmp"],
]);
const AUDIO_EXTENSIONS = new Map<string, string>([
  ["mp3", "audio/mpeg"],
  ["wav", "audio/wav"],
  ["ogg", "audio/ogg"],
  ["m4a", "audio/mp4"],
  ["webm", "audio/webm"],
  ["flac", "audio/flac"],
  ["aac", "audio/aac"],
]);

export class IngestSecurityError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number = 403,
  ) {
    super(message);
    this.name = "IngestSecurityError";
  }
}

export interface GrantedFileSnapshot {
  relativePath: string;
  displayName: string;
  realPath: string;
  mediaKind: IngestionMediaKind;
  mimeType: string;
  expectedSize: number;
  expectedMtimeMs: number;
  expectedIno: number;
  contentSha256: string;
}

export interface GrantedFileReadResult {
  relativePath: string;
  displayName: string;
  mediaKind: IngestionMediaKind;
  mimeType: string;
  byteSize: number;
  contentSha256: string;
  data: Buffer;
}

export interface IngestGrantReader {
  getGrantSummary(grantId: string): IngestSelectionGrantDTO | null;
  readGrantedFile(grantId: string, relativePath: string): GrantedFileReadResult;
}

interface StoredGrantEntry {
  grantId: string;
  sourceMode: "single_file" | "directory";
  rootRealPath: string;
  rootLabel: string;
  expiresAtMs: number;
  selection: IngestSelectionGrantDTO;
  allowedFiles: Map<string, GrantedFileSnapshot>;
}

function normalizeForContainment(targetPath: string): string {
  const normalized = path.resolve(targetPath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function isPathContained(
  rootRealPath: string,
  candidateRealPath: string,
): boolean {
  const rootNorm = normalizeForContainment(rootRealPath);
  const candNorm = normalizeForContainment(candidateRealPath);
  if (candNorm === rootNorm) return true;
  const prefix = rootNorm.endsWith(path.sep)
    ? rootNorm
    : `${rootNorm}${path.sep}`;
  return candNorm.startsWith(prefix);
}

export function isBlockedDirectoryName(dirName: string): boolean {
  return BLOCKED_DIRECTORY_NAMES.has(dirName.trim().toLowerCase());
}

export function isBlockedSensitiveFileName(fileName: string): boolean {
  const lower = path.basename(fileName).trim().toLowerCase();
  if (!lower) return true;
  if (
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower.endsWith(".env") ||
    lower === ".npmrc" ||
    lower === ".netrc"
  ) {
    return true;
  }
  if (lower.startsWith("id_rsa") || lower.startsWith("id_ed25519")) {
    return true;
  }
  if (
    lower.startsWith("cookies.") ||
    (lower.startsWith("credentials") && lower.endsWith(".json"))
  ) {
    return true;
  }
  const ext = lower.includes(".") ? lower.split(".").pop() || "" : "";
  return BLOCKED_EXTENSION_SET.has(ext);
}

export function classifyIngestFile(fileName: string): {
  supported: boolean;
  mediaKind?: IngestionMediaKind;
  mimeType?: string;
} {
  const lower = path.basename(fileName).trim().toLowerCase();
  const ext = lower.includes(".") ? lower.split(".").pop() || "" : "";
  if (MARKDOWN_EXTENSIONS.has(ext)) {
    return {
      supported: true,
      mediaKind: "markdown",
      mimeType: "text/markdown",
    };
  }
  if (TEXT_EXTENSIONS.has(ext)) {
    const mime =
      ext === "json"
        ? "application/json"
        : ext === "csv"
          ? "text/csv"
          : "text/plain";
    return { supported: true, mediaKind: "text", mimeType: mime };
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return { supported: true, mediaKind: "code", mimeType: "text/x-python" };
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return {
      supported: true,
      mediaKind: "image",
      mimeType: IMAGE_EXTENSIONS.get(ext)!,
    };
  }
  if (AUDIO_EXTENSIONS.has(ext)) {
    return {
      supported: true,
      mediaKind: "audio",
      mimeType: AUDIO_EXTENSIONS.get(ext)!,
    };
  }
  return { supported: false };
}

function getMaxBytesForKind(
  kind: IngestionMediaKind,
  limits: IngestScanLimits,
): number {
  if (kind === "image") return limits.maxImageBytes;
  if (kind === "audio") return limits.maxAudioBytes;
  return limits.maxTextFileBytes;
}

function sha256File(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(data).digest("hex");
}

function bumpReason(map: Record<string, number>, key: string): void {
  map[key] = (map[key] || 0) + 1;
}

export class IngestGrantRegistry implements IngestGrantReader {
  private readonly grants = new Map<string, StoredGrantEntry>();
  private readonly limits: IngestScanLimits;

  constructor(limits: Partial<IngestScanLimits> = {}) {
    this.limits = { ...DEFAULT_INGEST_LIMITS, ...limits };
  }

  public cleanupExpiredGrants(nowMs: number = Date.now()): number {
    let removed = 0;
    for (const [id, entry] of this.grants.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.grants.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public revokeGrant(grantId: string): boolean {
    return this.grants.delete(grantId);
  }

  public getGrantSummary(grantId: string): IngestSelectionGrantDTO | null {
    this.cleanupExpiredGrants();
    const entry = this.grants.get(grantId);
    if (!entry) return null;
    return entry.selection;
  }

  public createGrantFromFiles(
    filePaths: string[],
    nowMs: number = Date.now(),
  ): IngestSelectionGrantDTO {
    this.cleanupExpiredGrants(nowMs);
    if (!filePaths || filePaths.length === 0) {
      return {
        canceled: true,
        files: [],
        skippedCount: 0,
        skippedReasons: {},
      };
    }

    const firstReal = fs.realpathSync(path.resolve(filePaths[0]!));
    const rootRealPath = path.dirname(firstReal);
    const rootLabel =
      filePaths.length === 1
        ? path.basename(firstReal)
        : `${filePaths.length} selected files`;

    const files: IngestScannedFileSummaryDTO[] = [];
    const allowedFiles = new Map<string, GrantedFileSnapshot>();
    const skippedReasons: Record<string, number> = {};
    let skippedCount = 0;
    let totalBytes = 0;

    for (const rawPath of filePaths) {
      const displayName = path.basename(rawPath);
      let lstat: fs.Stats;
      let realPath: string;
      try {
        lstat = fs.lstatSync(rawPath);
        realPath = fs.realpathSync(rawPath);
      } catch {
        skippedCount += 1;
        bumpReason(skippedReasons, "inaccessible");
        continue;
      }

      if (
        lstat.isSymbolicLink() &&
        !isPathContained(path.dirname(path.resolve(rawPath)), realPath)
      ) {
        skippedCount += 1;
        bumpReason(skippedReasons, "symlink_escape");
        continue;
      }

      const realStat = fs.statSync(realPath);
      if (!realStat.isFile()) {
        skippedCount += 1;
        bumpReason(skippedReasons, "not_regular_file");
        continue;
      }

      const relPath = displayName;
      if (isBlockedSensitiveFileName(displayName)) {
        skippedCount += 1;
        bumpReason(skippedReasons, "skipped_secret");
        files.push({
          relativePath: relPath,
          displayName,
          mediaKind: "text",
          mimeType: "application/octet-stream",
          byteSize: realStat.size,
          contentSha256: "",
          status: "skipped_secret",
          reason: "Blocked sensitive filename pattern",
        });
        continue;
      }

      const cls = classifyIngestFile(displayName);
      if (!cls.supported || !cls.mediaKind || !cls.mimeType) {
        skippedCount += 1;
        bumpReason(skippedReasons, "skipped_unsupported");
        files.push({
          relativePath: relPath,
          displayName,
          mediaKind: "text",
          mimeType: "application/octet-stream",
          byteSize: realStat.size,
          contentSha256: "",
          status: "skipped_unsupported",
          reason: "Unsupported file extension",
        });
        continue;
      }

      const maxFileBytes = getMaxBytesForKind(cls.mediaKind, this.limits);
      if (
        realStat.size > maxFileBytes ||
        totalBytes + realStat.size > this.limits.maxTotalBatchBytes ||
        allowedFiles.size >= this.limits.maxFilesPerBatch
      ) {
        skippedCount += 1;
        bumpReason(skippedReasons, "skipped_size");
        files.push({
          relativePath: relPath,
          displayName,
          mediaKind: cls.mediaKind,
          mimeType: cls.mimeType,
          byteSize: realStat.size,
          contentSha256: "",
          status: "skipped_size",
          reason: "Exceeds file size or batch cap",
        });
        continue;
      }

      const uniqueRelPath = allowedFiles.has(relPath)
        ? `${allowedFiles.size}_${relPath}`
        : relPath;
      const contentSha256 = sha256File(realPath);
      totalBytes += realStat.size;

      allowedFiles.set(uniqueRelPath, {
        relativePath: uniqueRelPath,
        displayName,
        realPath,
        mediaKind: cls.mediaKind,
        mimeType: cls.mimeType,
        expectedSize: realStat.size,
        expectedMtimeMs: realStat.mtimeMs,
        expectedIno: realStat.ino,
        contentSha256,
      });

      files.push({
        relativePath: uniqueRelPath,
        displayName,
        mediaKind: cls.mediaKind,
        mimeType: cls.mimeType,
        byteSize: realStat.size,
        contentSha256,
        status: "ready",
      });
    }

    return this.storeGrant({
      sourceMode: filePaths.length === 1 ? "single_file" : "directory",
      rootRealPath:
        filePaths.length === 1 ? rootRealPath : path.dirname(firstReal),
      rootLabel,
      nowMs,
      files,
      allowedFiles,
      skippedCount,
      skippedReasons,
    });
  }

  public createGrantFromDirectory(
    dirPath: string,
    nowMs: number = Date.now(),
  ): IngestSelectionGrantDTO {
    this.cleanupExpiredGrants(nowMs);
    const rootRealPath = fs.realpathSync(path.resolve(dirPath));
    const rootStat = fs.statSync(rootRealPath);
    if (!rootStat.isDirectory()) {
      throw new IngestSecurityError(
        "invalid_directory",
        "Selected path is not a readable directory.",
        400,
      );
    }

    const rootLabel = path.basename(rootRealPath) || "Selected Folder";
    const files: IngestScannedFileSummaryDTO[] = [];
    const allowedFiles = new Map<string, GrantedFileSnapshot>();
    const skippedReasons: Record<string, number> = {};
    let skippedCount = 0;
    let totalBytes = 0;

    const walk = (currentDir: string, depth: number) => {
      if (depth > this.limits.maxDepth) {
        bumpReason(skippedReasons, "max_depth_exceeded");
        return;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        bumpReason(skippedReasons, "inaccessible_dir");
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));

      for (const entry of entries) {
        if (allowedFiles.size >= this.limits.maxFilesPerBatch) {
          bumpReason(skippedReasons, "max_files_cap");
          break;
        }
        const candidatePath = path.join(currentDir, entry.name);
        let lstat: fs.Stats;
        let realPath: string;
        try {
          lstat = fs.lstatSync(candidatePath);
          realPath = fs.realpathSync(candidatePath);
        } catch {
          skippedCount += 1;
          bumpReason(skippedReasons, "inaccessible");
          continue;
        }

        if (!isPathContained(rootRealPath, realPath)) {
          skippedCount += 1;
          bumpReason(skippedReasons, "symlink_escape");
          continue;
        }

        const realStat = fs.statSync(realPath);
        if (realStat.isDirectory()) {
          if (isBlockedDirectoryName(entry.name)) {
            bumpReason(skippedReasons, "blocked_directory");
            continue;
          }
          // Skip symlinked directories even inside root to prevent cycles
          if (lstat.isSymbolicLink()) {
            skippedCount += 1;
            bumpReason(skippedReasons, "symlink_dir_skipped");
            continue;
          }
          walk(realPath, depth + 1);
          continue;
        }

        if (!realStat.isFile()) {
          skippedCount += 1;
          bumpReason(skippedReasons, "not_regular_file");
          continue;
        }

        const relPath = path
          .relative(rootRealPath, candidatePath)
          .split(path.sep)
          .join("/");

        if (isBlockedSensitiveFileName(entry.name)) {
          skippedCount += 1;
          bumpReason(skippedReasons, "skipped_secret");
          files.push({
            relativePath: relPath,
            displayName: entry.name,
            mediaKind: "text",
            mimeType: "application/octet-stream",
            byteSize: realStat.size,
            contentSha256: "",
            status: "skipped_secret",
            reason: "Blocked sensitive filename pattern",
          });
          continue;
        }

        const cls = classifyIngestFile(entry.name);
        if (!cls.supported || !cls.mediaKind || !cls.mimeType) {
          skippedCount += 1;
          bumpReason(skippedReasons, "skipped_unsupported");
          files.push({
            relativePath: relPath,
            displayName: entry.name,
            mediaKind: "text",
            mimeType: "application/octet-stream",
            byteSize: realStat.size,
            contentSha256: "",
            status: "skipped_unsupported",
            reason: "Unsupported file extension",
          });
          continue;
        }

        const maxFileBytes = getMaxBytesForKind(cls.mediaKind, this.limits);
        if (
          realStat.size > maxFileBytes ||
          totalBytes + realStat.size > this.limits.maxTotalBatchBytes
        ) {
          skippedCount += 1;
          bumpReason(skippedReasons, "skipped_size");
          files.push({
            relativePath: relPath,
            displayName: entry.name,
            mediaKind: cls.mediaKind,
            mimeType: cls.mimeType,
            byteSize: realStat.size,
            contentSha256: "",
            status: "skipped_size",
            reason: "Exceeds file size or batch byte limit",
          });
          continue;
        }

        const contentSha256 = sha256File(realPath);
        totalBytes += realStat.size;

        allowedFiles.set(relPath, {
          relativePath: relPath,
          displayName: entry.name,
          realPath,
          mediaKind: cls.mediaKind,
          mimeType: cls.mimeType,
          expectedSize: realStat.size,
          expectedMtimeMs: realStat.mtimeMs,
          expectedIno: realStat.ino,
          contentSha256,
        });

        files.push({
          relativePath: relPath,
          displayName: entry.name,
          mediaKind: cls.mediaKind,
          mimeType: cls.mimeType,
          byteSize: realStat.size,
          contentSha256,
          status: "ready",
        });
      }
    };

    walk(rootRealPath, 0);

    return this.storeGrant({
      sourceMode: "directory",
      rootRealPath,
      rootLabel,
      nowMs,
      files,
      allowedFiles,
      skippedCount,
      skippedReasons,
    });
  }

  private storeGrant(params: {
    sourceMode: "single_file" | "directory";
    rootRealPath: string;
    rootLabel: string;
    nowMs: number;
    files: IngestScannedFileSummaryDTO[];
    allowedFiles: Map<string, GrantedFileSnapshot>;
    skippedCount: number;
    skippedReasons: Record<string, number>;
  }): IngestSelectionGrantDTO {
    const grantId = `grant_${crypto.randomUUID()}`;
    const expiresAtMs = params.nowMs + this.limits.grantTtlMs;
    const selection: IngestSelectionGrantDTO = {
      canceled: false,
      grantId,
      sourceMode: params.sourceMode,
      rootLabel: params.rootLabel,
      expiresAt: new Date(expiresAtMs).toISOString(),
      files: params.files,
      skippedCount: params.skippedCount,
      skippedReasons: params.skippedReasons,
    };

    this.grants.set(grantId, {
      grantId,
      sourceMode: params.sourceMode,
      rootRealPath: params.rootRealPath,
      rootLabel: params.rootLabel,
      expiresAtMs,
      selection,
      allowedFiles: params.allowedFiles,
    });

    return selection;
  }

  public readGrantedFile(
    grantId: string,
    relativePath: string,
    nowMs: number = Date.now(),
  ): GrantedFileReadResult {
    const entry = this.grants.get(grantId);
    if (!entry) {
      throw new IngestSecurityError(
        "grant_not_found",
        "File ingestion grant not found or expired.",
        403,
      );
    }
    if (entry.expiresAtMs <= nowMs) {
      this.grants.delete(grantId);
      throw new IngestSecurityError(
        "grant_expired",
        "File ingestion grant has expired. Please re-select the files.",
        403,
      );
    }

    const snapshot = entry.allowedFiles.get(relativePath);
    if (!snapshot) {
      throw new IngestSecurityError(
        "path_not_granted",
        `Path '${relativePath}' is not authorized by grant '${grantId}'.`,
        403,
      );
    }

    let realPath: string;
    let stat: fs.Stats;
    try {
      const lstat = fs.lstatSync(snapshot.realPath);
      realPath = fs.realpathSync(snapshot.realPath);
      stat = fs.statSync(realPath);
      if (
        lstat.isSymbolicLink() &&
        !isPathContained(entry.rootRealPath, realPath)
      ) {
        throw new IngestSecurityError(
          "symlink_escape",
          "Symlink escape detected at read time.",
          403,
        );
      }
    } catch (err) {
      if (err instanceof IngestSecurityError) throw err;
      throw new IngestSecurityError(
        "file_inaccessible",
        `Granted file '${relativePath}' is no longer accessible.`,
        404,
      );
    }

    if (
      entry.sourceMode === "directory" &&
      !isPathContained(entry.rootRealPath, realPath)
    ) {
      throw new IngestSecurityError(
        "path_containment_violation",
        "Granted file escaped root directory containment.",
        403,
      );
    }

    if (
      stat.size !== snapshot.expectedSize ||
      stat.ino !== snapshot.expectedIno ||
      Math.abs(stat.mtimeMs - snapshot.expectedMtimeMs) >= 1
    ) {
      throw new IngestSecurityError(
        "modified_after_preview",
        `File '${relativePath}' changed on disk after preview.`,
        409,
      );
    }

    const data = fs.readFileSync(realPath);
    const actualSha = crypto.createHash("sha256").update(data).digest("hex");
    if (actualSha !== snapshot.contentSha256) {
      throw new IngestSecurityError(
        "modified_after_preview",
        `File '${relativePath}' content hash changed after preview.`,
        409,
      );
    }

    return {
      relativePath: snapshot.relativePath,
      displayName: snapshot.displayName,
      mediaKind: snapshot.mediaKind,
      mimeType: snapshot.mimeType,
      byteSize: stat.size,
      contentSha256: actualSha,
      data,
    };
  }
}
