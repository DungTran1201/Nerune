import path from "node:path";
import { SOLARIS_READABLE_TEXT_EXTENSIONS } from "@vrm/shared";

export const SOLARIS_SENSITIVE_DIRECTORY_NAMES = new Set([
  ".git",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  "system32",
  "syswow64",
]);

export const SOLARIS_SENSITIVE_EXTENSIONS = new Set([
  "env",
  "pem",
  "key",
  "p12",
  "pfx",
  "jks",
  "kdbx",
  "db",
  "sqlite",
  "sqlite3",
]);

export const SOLARIS_READABLE_EXTENSION_SET = new Set<string>(
  SOLARIS_READABLE_TEXT_EXTENSIONS,
);

const WINDOWS_RESERVED_BASENAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export class ToolLibrarySecurityError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly httpStatus: number = 403,
    public readonly remediation?: string,
  ) {
    super(message);
    this.name = "ToolLibrarySecurityError";
  }
}

export function normalizePathForContainment(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isPathContained(
  rootRealPath: string,
  candidateRealPath: string,
): boolean {
  const rootNorm = normalizePathForContainment(rootRealPath);
  const candNorm = normalizePathForContainment(candidateRealPath);
  if (candNorm === rootNorm) return true;
  const prefix = rootNorm.endsWith(path.sep)
    ? rootNorm
    : `${rootNorm}${path.sep}`;
  return candNorm.startsWith(prefix);
}

export function assertCleanRelativeSubpath(rawSubpath: string): string {
  if (rawSubpath.includes("\0")) {
    throw new ToolLibrarySecurityError(
      "invalid_path_syntax",
      "Path contains forbidden null bytes.",
      400,
    );
  }
  const trimmed = rawSubpath.trim();
  if (!trimmed || trimmed === ".") return "";
  if (
    trimmed.startsWith("\\\\") ||
    trimmed.startsWith("//") ||
    path.isAbsolute(trimmed) ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new ToolLibrarySecurityError(
      "path_traversal_blocked",
      "Relative path inside the authorized grant is required; absolute or UNC paths are not allowed.",
      403,
      "Provide a relative path inside the selected directory grant.",
    );
  }
  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    if (seg === "..") {
      throw new ToolLibrarySecurityError(
        "path_traversal_blocked",
        "Parent directory traversal ('..') is blocked.",
        403,
      );
    }
    const baseLower = seg.split(".")[0]?.toLowerCase() ?? "";
    if (WINDOWS_RESERVED_BASENAMES.has(baseLower)) {
      throw new ToolLibrarySecurityError(
        "invalid_path_syntax",
        `Reserved system device name '${seg}' is blocked.`,
        403,
      );
    }
  }
  return segments.join(path.sep);
}

export function isSystemProtectedRoot(realPath: string): boolean {
  const norm = normalizePathForContainment(realPath).replace(/[/\\]+$/, "");
  if (!norm) return true;

  if (process.platform === "win32") {
    const blockedPrefixes = [
      "c:\\windows",
      "c:\\program files",
      "c:\\program files (x86)",
      "c:\\programdata",
    ];
    for (const p of blockedPrefixes) {
      if (norm === p || norm.startsWith(`${p}\\`)) return true;
    }
    if (/^[a-z]:$/.test(norm)) {
      // Disallow granting an entire raw OS drive root directly
      return true;
    }
    return false;
  }

  const posixBlocked = [
    "/",
    "/etc",
    "/private/etc",
    "/proc",
    "/sys",
    "/dev",
    "/root",
    "/boot",
    "/bin",
    "/sbin",
    "/usr/bin",
    "/usr/sbin",
    "/system",
  ];
  return posixBlocked.some(
    (p) => norm === p || (p !== "/" && norm.startsWith(`${p}/`)),
  );
}

export function isBlockedDirectoryName(dirName: string): boolean {
  const lower = dirName.trim().toLowerCase();
  if (!lower) return true;
  return SOLARIS_SENSITIVE_DIRECTORY_NAMES.has(lower);
}

export function isBlockedSensitiveFileName(fileName: string): boolean {
  const lower = path.basename(fileName).trim().toLowerCase();
  if (!lower) return true;
  if (
    lower === ".env" ||
    lower.startsWith(".env.") ||
    lower.endsWith(".env") ||
    lower === ".npmrc" ||
    lower === ".netrc" ||
    lower === "shadow" ||
    lower === "passwd"
  ) {
    return true;
  }
  if (lower.startsWith("id_rsa") || lower.startsWith("id_ed25519")) {
    return true;
  }
  if (
    lower.startsWith("cookies.") ||
    (lower.startsWith("credentials") && lower.endsWith(".json")) ||
    (lower.startsWith("secrets") && lower.endsWith(".json"))
  ) {
    return true;
  }
  const ext = getLowerExtension(lower);
  return SOLARIS_SENSITIVE_EXTENSIONS.has(ext);
}

export function getLowerExtension(fileName: string): string {
  const base = path.basename(fileName).trim().toLowerCase();
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1);
}

export function isAllowedReadableExtension(
  fileName: string,
  configuredAllowlist?: string[],
): boolean {
  const ext = getLowerExtension(fileName);
  if (!ext || !SOLARIS_READABLE_EXTENSION_SET.has(ext)) {
    return false;
  }
  if (configuredAllowlist && configuredAllowlist.length > 0) {
    const cleanAllowed = new Set(
      configuredAllowlist.map((e) => e.trim().toLowerCase().replace(/^\./, "")),
    );
    return cleanAllowed.has(ext);
  }
  return true;
}

export function containsBinaryBytes(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}
