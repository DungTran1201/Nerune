import crypto from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import { rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  CodeCompileSessionDTO,
  CodeExecutionMode,
  CodeExecutionResult,
  CodePackageInfo,
  CodePreviewCreateResponse,
  CodePreviewLanguage,
} from "@vrm/platform-contracts";
import { createLogger } from "./logger.js";
import {
  extractMissingModuleFromStderr,
  inspectPythonDependencies,
  normalizePyPiPackageName,
  resolveAndRewriteHtmlAssets,
  validatePipPackageSpec,
  WebAssetDiskCache,
  type ExternalAssetFetcher,
  type SessionAssetRecord,
} from "./code-sandbox-packages.js";

const logger = createLogger("CodeSandboxService");

export const MAX_PREVIEW_CODE_BYTES = 128 * 1024;
export const MAX_PYTHON_CODE_BYTES = 64 * 1024;
export const MAX_PYTHON_OUTPUT_BYTES = 64 * 1024;
export const MAX_INSTALL_LOG_BYTES = 16 * 1024;
export const DEFAULT_PYTHON_TIMEOUT_MS = 5_000;
export const MAX_PYTHON_TIMEOUT_MS = 15_000;
export const DEFAULT_PIP_INSTALL_TIMEOUT_MS = 90_000;
export const PREVIEW_TTL_MS = 5 * 60 * 1000;
export const MAX_SERVER_PREVIEWS = 8;

export const DEFAULT_SESSION_IDLE_TTL_MS =
  Number(process.env["YCW_SANDBOX_SESSION_TTL_MS"]) || 10 * 60 * 1000; // 10 min
export const DEFAULT_SESSION_SWEEP_INTERVAL_MS = 30_000;
export const MAX_SESSIONS_PER_USER = 3;
export const MAX_TOTAL_SESSIONS = 12;
export const MAX_SESSION_PYTHON_DISK_BYTES = 512 * 1024 * 1024; // 512 MB

interface PythonBinarySpec {
  command: string;
  prefixArgs: string[];
  version: string;
}

interface PreviewEntry {
  id: string;
  userId: string;
  sessionId: string;
  html: string;
  expiresAtMs: number;
}

export interface CompileSession {
  sessionId: string;
  userId: string;
  scopeKey?: string;
  dirPath: string;
  pyPkgsDir: string;
  pyWorkDir: string;
  webAssetsDir: string;
  createdAtMs: number;
  lastActivityAtMs: number;
  expiresAtMs: number;
  installedPyPackages: Set<string>;
  webAssets: Map<string, SessionAssetRecord>;
  previewIds: Set<string>;
  activeRuns: number;
  isInstalling: boolean;
}

export type PythonPackageInstallerFn = (params: {
  pythonCommand: string;
  prefixArgs: string[];
  packages: string[];
  targetDir: string;
  cacheDir: string;
  timeoutMs: number;
  signal?: AbortSignal;
}) => Promise<{ ok: boolean; log: string; durationMs: number }>;

export interface CodeSandboxServiceOptions {
  sessionsRootDir?: string;
  cacheRootDir?: string;
  sessionIdleTtlMs?: number;
  sweepIntervalMs?: number;
  maxSessionsPerUser?: number;
  maxTotalSessions?: number;
  pipInstallTimeoutMs?: number;
  maxSessionPythonDiskBytes?: number;
  externalAssetFetcher?: ExternalAssetFetcher;
  pythonPackageInstaller?: PythonPackageInstallerFn;
}

const PYTHON_BOOTSTRAP = [
  "import io, json, site, sys, traceback, tracemalloc",
  "try:",
  '    sys.stdout.reconfigure(encoding="utf-8", errors="replace")',
  '    sys.stderr.reconfigure(encoding="utf-8", errors="replace")',
  "except Exception:",
  "    pass",
  "mode = sys.argv[1]",
  "meta_path = sys.argv[2]",
  "pkgs_dir = sys.argv[3] if len(sys.argv) > 3 else ''",
  "if pkgs_dir:",
  "    try:",
  "        site.addsitedir(pkgs_dir)",
  "        if pkgs_dir not in sys.path:",
  "            sys.path.insert(0, pkgs_dir)",
  "    except Exception:",
  "        pass",
  "try:",
  "    import resource",
  "    _lim = 1024 * 1024 * 1024",
  "    resource.setrlimit(resource.RLIMIT_AS, (_lim, _lim))",
  "except Exception:",
  "    pass",
  'source = sys.stdin.buffer.read().decode("utf-8", errors="replace")',
  'sys.stdin = io.StringIO("")',
  "compile_ok = False",
  "peak_kb = 0",
  "exit_code = 0",
  "try:",
  '    code_obj = compile(source, "<snippet>", "exec")',
  "    compile_ok = True",
  '    if mode == "run":',
  "        tracemalloc.start()",
  '        exec(code_obj, {"__name__": "__main__"})',
  "        _, peak = tracemalloc.get_traced_memory()",
  "        peak_kb = max(0, int(peak // 1024))",
  "        tracemalloc.stop()",
  "except SyntaxError:",
  "    traceback.print_exc()",
  "    exit_code = 2",
  "except SystemExit as exc:",
  "    _c = exc.code",
  "    exit_code = _c if isinstance(_c, int) else (0 if _c is None else 1)",
  "except Exception:",
  "    traceback.print_exc()",
  "    exit_code = 1",
  "finally:",
  "    if tracemalloc.is_tracing():",
  "        _, peak = tracemalloc.get_traced_memory()",
  "        peak_kb = max(peak_kb, int(peak // 1024))",
  "        tracemalloc.stop()",
  "    try:",
  '        with open(meta_path, "w", encoding="utf-8") as fh:',
  '            json.dump({"compileOk": compile_ok, "peakMemoryKb": peak_kb}, fh)',
  "    except Exception:",
  "        pass",
  "sys.exit(exit_code)",
].join("\n");

const SANDBOX_CONSOLE_BRIDGE_SCRIPT = `<script>
(function(){
  if (window.__ycwSandboxBridge) return;
  window.__ycwSandboxBridge = true;
  function fmt(v){
    if (v === null) return "null";
    if (v === undefined) return "undefined";
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    if (v instanceof Error) return v.stack || v.message || String(v);
    try { return JSON.stringify(v); } catch(_) { return String(v); }
  }
  function emit(level, args){
    try {
      var parts = [];
      for (var i = 0; i < args.length; i++) parts.push(fmt(args[i]));
      window.parent.postMessage({ source: "ycw-code-sandbox", level: level, text: parts.join(" ").slice(0, 2000) }, "*");
    } catch(_) {}
  }
  ["log","info","warn","error"].forEach(function(lv){
    var orig = console[lv];
    console[lv] = function(){
      emit(lv, arguments);
      if (orig && orig.apply) orig.apply(console, arguments);
    };
  });
  window.addEventListener("error", function(e){
    emit("error", [e && e.message ? e.message : "Script error"]);
  });
  window.addEventListener("unhandledrejection", function(e){
    emit("error", ["Unhandled rejection:", e ? e.reason : "unknown"]);
  });
  window.addEventListener("pointerdown", function(){
    try {
      var ae = document.activeElement;
      if (!ae || ae === document.body || ae === document.documentElement) window.focus();
    } catch(_) {}
  }, { passive: true });
})();
</script>`;

/**
 * Wraps user/agent HTML, SVG, or JavaScript in an isolated preview document
 * with a lightweight postMessage console bridge.
 */
export function buildSandboxedHtmlDocument(
  language: CodePreviewLanguage,
  code: string,
): string {
  const norm = language.toLowerCase();
  if (norm === "svg") {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>html,body{margin:0;padding:16px;min-height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:#ffffff;color:#111827;font-family:system-ui,sans-serif;}svg{max-width:100%;height:auto;}</style>
${SANDBOX_CONSOLE_BRIDGE_SCRIPT}
</head>
<body>${code}</body>
</html>`;
  }

  if (norm === "javascript" || norm === "js") {
    // Escape closing script tags inside JS source so HTML parser stays intact
    const safeJs = code.replace(/<\/script/gi, "<\\/script");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  html,body{margin:0;padding:12px;background:#0f172a;color:#e2e8f0;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;}
  .out-line{padding:3px 6px;border-radius:4px;white-space:pre-wrap;word-break:break-word;}
  .out-error{color:#fca5a5;background:rgba(239,68,68,0.14);}
  .out-warn{color:#fcd34d;background:rgba(245,158,11,0.14);}
  .out-empty{color:#94a3b8;font-style:italic;}
</style>
${SANDBOX_CONSOLE_BRIDGE_SCRIPT}
<script>
(function(){
  function appendLine(lv, txt){
    var root = document.getElementById("ycw-js-output");
    if (!root) return;
    var empty = document.getElementById("ycw-js-empty");
    if (empty) empty.remove();
    var div = document.createElement("div");
    div.className = "out-line" + (lv === "error" ? " out-error" : lv === "warn" ? " out-warn" : "");
    div.textContent = txt;
    root.appendChild(div);
  }
  ["log","info","warn","error"].forEach(function(lv){
    var prev = console[lv];
    console[lv] = function(){
      if (prev && prev.apply) prev.apply(console, arguments);
      var out = [];
      for (var i = 0; i < arguments.length; i++) {
        var a = arguments[i];
        try { out.push(typeof a === "string" ? a : JSON.stringify(a)); } catch(_) { out.push(String(a)); }
      }
      appendLine(lv, out.join(" "));
    };
  });
  window.addEventListener("error", function(e){
    appendLine("error", e && e.message ? e.message : "Runtime error");
  });
})();
</script>
</head>
<body>
<div id="ycw-js-output"><div id="ycw-js-empty" class="out-empty">JavaScript executed (no console output).</div></div>
<script>
${safeJs}
</script>
</body>
</html>`;
  }

  // HTML / HTM: inject console bridge cleanly into <head> or prepend
  if (/<head[^>]*>/i.test(code)) {
    return code.replace(
      /<head([^>]*)>/i,
      `<head$1>${SANDBOX_CONSOLE_BRIDGE_SCRIPT}`,
    );
  }
  if (/<html[^>]*>/i.test(code)) {
    return code.replace(
      /<html([^>]*)>/i,
      `<html$1><head>${SANDBOX_CONSOLE_BRIDGE_SCRIPT}</head>`,
    );
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>body{margin:0;padding:14px;font-family:system-ui,-apple-system,sans-serif;}</style>
${SANDBOX_CONSOLE_BRIDGE_SCRIPT}
</head>
<body>${code}</body>
</html>`;
}

/**
 * Resolves the real Python executable path directly (avoiding `py.exe` launcher
 * wrapper indirection on Windows so child-process termination is immediate).
 */
function probeSimplePython(
  command: string,
  prefixArgs: string[],
): Promise<PythonBinarySpec | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      [
        ...prefixArgs,
        "-c",
        "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}|{sys.executable}')",
      ],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const line = stdout.trim();
        const sepIdx = line.indexOf("|");
        const ver = sepIdx >= 0 ? line.slice(0, sepIdx).trim() : line;
        const exePath = sepIdx >= 0 ? line.slice(sepIdx + 1).trim() : "";
        const parts = ver.split(".").map((n) => parseInt(n, 10));
        if (
          parts.length >= 2 &&
          parts[0] === 3 &&
          !Number.isNaN(parts[1]!) &&
          parts[1]! >= 9
        ) {
          resolve({
            command: exePath || command,
            prefixArgs: exePath ? [] : prefixArgs,
            version: ver,
          });
          return;
        }
        resolve(null);
      },
    );
  });
}

function terminateChildTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    try {
      execFile(
        "taskkill",
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true },
        () => {},
      );
    } catch {
      // Fallback below
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // Process may already have exited
  }
}

function buildSanitizedPythonEnv(
  tmpDir: string,
  extraEnv?: Record<string, string>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    MPLBACKEND: "Agg",
    OPENBLAS_NUM_THREADS: "1",
    OMP_NUM_THREADS: "1",
    MKL_NUM_THREADS: "1",
    NUMEXPR_NUM_THREADS: "1",
    TEMP: tmpDir,
    TMP: tmpDir,
    ...extraEnv,
  };
  if (process.env["PATH"]) env["PATH"] = process.env["PATH"];
  if (process.platform === "win32") {
    if (process.env["SYSTEMROOT"])
      env["SYSTEMROOT"] = process.env["SYSTEMROOT"];
    if (process.env["WINDIR"]) env["WINDIR"] = process.env["WINDIR"];
  }
  return env;
}

async function computeDirectoryBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirectoryBytes(full);
      } else if (entry.isFile()) {
        const st = await fs.stat(full).catch(() => null);
        if (st) total += st.size;
      }
    }
  } catch {
    // Ignore missing directory
  }
  return total;
}

async function defaultPythonPackageInstaller(params: {
  pythonCommand: string;
  prefixArgs: string[];
  packages: string[];
  targetDir: string;
  cacheDir: string;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; log: string; durationMs: number }> {
  const startedAt = Date.now();
  await fs.mkdir(params.targetDir, { recursive: true });
  await fs.mkdir(params.cacheDir, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn(
      params.pythonCommand,
      [
        ...params.prefixArgs,
        "-m",
        "pip",
        "install",
        "--target",
        params.targetDir,
        "--cache-dir",
        params.cacheDir,
        "--no-input",
        "--disable-pip-version-check",
        "--no-warn-script-location",
        "--prefer-binary",
        "--upgrade-strategy",
        "only-if-needed",
        ...params.packages,
      ],
      {
        cwd: params.targetDir,
        env: buildSanitizedPythonEnv(params.targetDir, {
          PIP_CACHE_DIR: params.cacheDir,
          PIP_DISABLE_PIP_VERSION_CHECK: "1",
        }),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const logChunks: Buffer[] = [];
    let logBytes = 0;
    let settled = false;

    const appendChunk = (chunk: Buffer) => {
      if (logBytes >= MAX_INSTALL_LOG_BYTES) return;
      const take = chunk.subarray(0, MAX_INSTALL_LOG_BYTES - logBytes);
      logChunks.push(take);
      logBytes += take.length;
    };

    const finish = (ok: boolean, extraMsg?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      params.signal?.removeEventListener("abort", onAbort);
      const rawLog = Buffer.concat(logChunks).toString("utf8");
      const fullLog = extraMsg
        ? `${rawLog}\n${extraMsg}`.trim()
        : rawLog.trim();
      resolve({
        ok,
        log: fullLog,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    };

    const onAbort = () => {
      terminateChildTree(child);
      finish(false, "Package installation aborted.");
    };
    if (params.signal?.aborted) {
      onAbort();
      return;
    }
    params.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      terminateChildTree(child);
      finish(
        false,
        `Package installation timed out after ${params.timeoutMs} ms.`,
      );
    }, params.timeoutMs);

    child.stdout.on("data", appendChunk);
    child.stderr.on("data", appendChunk);
    child.on("error", (err) => {
      finish(false, String(err?.message || err));
    });
    child.on("close", (code) => {
      finish(code === 0);
    });
  });
}

let sharedResolvedPython: { key: string; spec: PythonBinarySpec } | null = null;

/**
 * Manages isolated compilation sessions with ephemeral Python/Web package
 * downloading, bounded disk caching, and automatic idle expiration cleanup.
 */
export class CodeSandboxService {
  private readonly previews = new Map<string, PreviewEntry>();
  private readonly userPreviewIds = new Map<string, string>();
  private readonly sessions = new Map<string, CompileSession>();
  private readonly activePythonAborters = new Map<string, () => void>();
  private readonly sessionsRootDir: string;
  private readonly cacheRootDir: string;
  private readonly pipCacheDir: string;
  private readonly webAssetCache: WebAssetDiskCache;
  private readonly sessionIdleTtlMs: number;
  private readonly maxSessionsPerUser: number;
  private readonly maxTotalSessions: number;
  private readonly pipInstallTimeoutMs: number;
  private readonly maxSessionPythonDiskBytes: number;
  private readonly externalAssetFetcher?: ExternalAssetFetcher;
  private readonly pythonPackageInstaller: PythonPackageInstallerFn;
  private sweepTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  public expiredSessionsCleaned = 0;
  public reclaimedDiskBytes = 0;

  constructor(options?: CodeSandboxServiceOptions) {
    this.sessionsRootDir =
      options?.sessionsRootDir ||
      path.join(os.tmpdir(), "ycw-compile-sessions");
    this.cacheRootDir =
      options?.cacheRootDir || path.join(os.tmpdir(), "ycw-sandbox-cache");
    this.pipCacheDir = path.join(this.cacheRootDir, "pip-cache");
    this.webAssetCache = new WebAssetDiskCache(
      path.join(this.cacheRootDir, "web-cache"),
    );
    this.sessionIdleTtlMs =
      options?.sessionIdleTtlMs ?? DEFAULT_SESSION_IDLE_TTL_MS;
    this.maxSessionsPerUser =
      options?.maxSessionsPerUser ?? MAX_SESSIONS_PER_USER;
    this.maxTotalSessions = options?.maxTotalSessions ?? MAX_TOTAL_SESSIONS;
    this.pipInstallTimeoutMs =
      options?.pipInstallTimeoutMs ?? DEFAULT_PIP_INSTALL_TIMEOUT_MS;
    this.maxSessionPythonDiskBytes =
      options?.maxSessionPythonDiskBytes ?? MAX_SESSION_PYTHON_DISK_BYTES;
    this.externalAssetFetcher = options?.externalAssetFetcher;
    this.pythonPackageInstaller =
      options?.pythonPackageInstaller || defaultPythonPackageInstaller;

    const sweepMs = Math.max(
      25,
      options?.sweepIntervalMs ?? DEFAULT_SESSION_SWEEP_INTERVAL_MS,
    );
    this.sweepTimer = setInterval(() => {
      void this.sweepExpiredSessions();
    }, sweepMs);
    if (this.sweepTimer.unref) {
      this.sweepTimer.unref();
    }

    // Best-effort async startup cleanup for orphaned session directories
    void this.cleanupOrphanedTempDirs();
  }

  private async cleanupOrphanedTempDirs(): Promise<void> {
    if (this.disposed) return;
    const now = Date.now();
    try {
      const entries = await fs.readdir(this.sessionsRootDir, {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (this.sessions.has(entry.name)) continue;
        const full = path.join(this.sessionsRootDir, entry.name);
        const st = await fs.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > this.sessionIdleTtlMs) {
          await fs.rm(full, { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {
      // Root may not exist yet
    }
  }

  public async createOrTouchSession(
    userId: string,
    options?: { sessionId?: string; scopeKey?: string },
  ): Promise<CompileSession> {
    await this.sweepExpiredSessions();
    const now = Date.now();

    if (options?.sessionId) {
      const existing = this.sessions.get(options.sessionId);
      if (
        existing &&
        existing.userId === userId &&
        now < existing.expiresAtMs
      ) {
        this.touchSession(existing, now);
        return existing;
      }
    }

    if (options?.scopeKey) {
      for (const sess of this.sessions.values()) {
        if (
          sess.userId === userId &&
          sess.scopeKey === options.scopeKey &&
          now < sess.expiresAtMs
        ) {
          this.touchSession(sess, now);
          return sess;
        }
      }
    }

    await this.enforceSessionCapacity(userId);

    const sessionId = crypto.randomBytes(16).toString("hex");
    const dirPath = path.join(this.sessionsRootDir, sessionId);
    const pyPkgsDir = path.join(dirPath, "py_pkgs");
    const pyWorkDir = path.join(dirPath, "py_work");
    const webAssetsDir = path.join(dirPath, "web_assets");
    await Promise.all([
      fs.mkdir(pyPkgsDir, { recursive: true }),
      fs.mkdir(pyWorkDir, { recursive: true }),
      fs.mkdir(webAssetsDir, { recursive: true }),
    ]);

    const session: CompileSession = {
      sessionId,
      userId,
      scopeKey: options?.scopeKey,
      dirPath,
      pyPkgsDir,
      pyWorkDir,
      webAssetsDir,
      createdAtMs: now,
      lastActivityAtMs: now,
      expiresAtMs: now + this.sessionIdleTtlMs,
      installedPyPackages: new Set<string>(),
      webAssets: new Map<string, SessionAssetRecord>(),
      previewIds: new Set<string>(),
      activeRuns: 0,
      isInstalling: false,
    };
    this.sessions.set(sessionId, session);
    return session;
  }

  private touchSession(
    session: CompileSession,
    now: number = Date.now(),
  ): void {
    session.lastActivityAtMs = now;
    session.expiresAtMs = now + this.sessionIdleTtlMs;
  }

  private async enforceSessionCapacity(userId: string): Promise<void> {
    const userSessions = Array.from(this.sessions.values())
      .filter(
        (s) => s.userId === userId && s.activeRuns === 0 && !s.isInstalling,
      )
      .sort((a, b) => a.lastActivityAtMs - b.lastActivityAtMs);

    while (
      Array.from(this.sessions.values()).filter((s) => s.userId === userId)
        .length >= this.maxSessionsPerUser &&
      userSessions.length > 0
    ) {
      const oldest = userSessions.shift()!;
      await this.destroySession(oldest, "user_session_limit");
    }

    const allIdle = Array.from(this.sessions.values())
      .filter((s) => s.activeRuns === 0 && !s.isInstalling)
      .sort((a, b) => a.lastActivityAtMs - b.lastActivityAtMs);

    while (this.sessions.size >= this.maxTotalSessions && allIdle.length > 0) {
      const oldest = allIdle.shift()!;
      await this.destroySession(oldest, "server_session_limit");
    }
  }

  private async destroySession(
    session: CompileSession,
    reason: string,
  ): Promise<void> {
    if (!this.sessions.has(session.sessionId)) return;
    this.sessions.delete(session.sessionId);

    for (const previewId of session.previewIds) {
      this.previews.delete(previewId);
      if (this.userPreviewIds.get(session.userId) === previewId) {
        this.userPreviewIds.delete(session.userId);
      }
    }
    session.previewIds.clear();
    session.webAssets.clear();

    const reclaimed = await computeDirectoryBytes(session.dirPath);
    await fs
      .rm(session.dirPath, { recursive: true, force: true })
      .catch(() => {});

    if (reason === "idle_expired") {
      this.expiredSessionsCleaned += 1;
    }
    this.reclaimedDiskBytes += reclaimed;

    logger.info("compile_session_cleaned", {
      meta: {
        sessionId: session.sessionId,
        reason,
        reclaimedDiskBytes: reclaimed,
      },
    });
  }

  public async sweepExpiredSessions(): Promise<number> {
    const now = Date.now();
    let cleaned = 0;
    for (const session of Array.from(this.sessions.values())) {
      if (
        now >= session.expiresAtMs &&
        session.activeRuns === 0 &&
        !session.isInstalling
      ) {
        await this.destroySession(session, "idle_expired");
        cleaned += 1;
      }
    }
    return cleaned;
  }

  public async getSessionDTO(
    userId: string,
    sessionId: string,
  ): Promise<CodeCompileSessionDTO | null> {
    await this.sweepExpiredSessions();
    const session = this.sessions.get(sessionId);
    if (!session || session.userId !== userId) return null;
    const diskBytes = await computeDirectoryBytes(session.dirPath);
    return {
      sessionId: session.sessionId,
      ...(session.scopeKey ? { scopeKey: session.scopeKey } : {}),
      createdAt: new Date(session.createdAtMs).toISOString(),
      lastActivityAt: new Date(session.lastActivityAtMs).toISOString(),
      expiresAt: new Date(session.expiresAtMs).toISOString(),
      idleTtlMs: this.sessionIdleTtlMs,
      pythonPackages: Array.from(session.installedPyPackages),
      webAssetCount: session.webAssets.size,
      diskBytes,
      activeRuns: session.activeRuns,
    };
  }

  public async listUserSessions(
    userId: string,
  ): Promise<CodeCompileSessionDTO[]> {
    await this.sweepExpiredSessions();
    const out: CodeCompileSessionDTO[] = [];
    for (const session of this.sessions.values()) {
      if (session.userId !== userId) continue;
      const dto = await this.getSessionDTO(userId, session.sessionId);
      if (dto) out.push(dto);
    }
    return out;
  }

  public async deleteSession(
    userId: string,
    sessionId: string,
  ): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || session.userId !== userId) return false;
    const abort = this.activePythonAborters.get(userId);
    if (abort) {
      abort();
      this.activePythonAborters.delete(userId);
    }
    await this.destroySession(session, "manual_delete");
    return true;
  }

  public getActiveSessionCount(): number {
    return this.sessions.size;
  }

  public async getSessionAsset(
    sessionId: string,
    assetKey: string,
  ): Promise<{ bytes: Buffer; contentType: string } | null> {
    if (!/^[a-f0-9]{12,64}\.[a-z0-9]{1,8}$/i.test(assetKey)) {
      return null;
    }
    const session = this.sessions.get(sessionId);
    if (!session || Date.now() >= session.expiresAtMs) {
      return null;
    }
    const record = session.webAssets.get(assetKey);
    if (!record) return null;

    const resolvedRoot = path.resolve(session.webAssetsDir);
    const resolvedFile = path.resolve(record.filePath);
    if (!resolvedFile.startsWith(resolvedRoot + path.sep)) {
      return null;
    }

    try {
      const bytes = await fs.readFile(resolvedFile);
      this.touchSession(session);
      return { bytes, contentType: record.contentType };
    } catch {
      return null;
    }
  }

  public async createPreview(
    userId: string,
    language: CodePreviewLanguage,
    code: string,
    options?: {
      sessionId?: string;
      scopeKey?: string;
      autoResolvePackages?: boolean;
    },
  ): Promise<CodePreviewCreateResponse> {
    const byteLength = Buffer.byteLength(code, "utf8");
    if (byteLength > MAX_PREVIEW_CODE_BYTES) {
      throw Object.assign(
        new Error(
          `Preview code exceeds maximum size (${MAX_PREVIEW_CODE_BYTES} bytes)`,
        ),
        { code: "payload_too_large", status: 413 },
      );
    }

    this.pruneExpiredPreviews();
    const session = await this.createOrTouchSession(userId, {
      sessionId: options?.sessionId,
      scopeKey: options?.scopeKey,
    });

    // Keep at most 1 active preview per user in RAM
    const previousId = this.userPreviewIds.get(userId);
    if (previousId) {
      const prevEntry = this.previews.get(previousId);
      if (prevEntry) {
        const prevSess = this.sessions.get(prevEntry.sessionId);
        prevSess?.previewIds.delete(previousId);
      }
      this.previews.delete(previousId);
      this.userPreviewIds.delete(userId);
    }

    // Cap total preview entries server-wide
    while (this.previews.size >= MAX_SERVER_PREVIEWS) {
      const oldestKey = this.previews.keys().next().value;
      if (!oldestKey) break;
      const evicted = this.previews.get(oldestKey);
      this.previews.delete(oldestKey);
      if (evicted) {
        this.sessions.get(evicted.sessionId)?.previewIds.delete(oldestKey);
        if (this.userPreviewIds.get(evicted.userId) === oldestKey) {
          this.userPreviewIds.delete(evicted.userId);
        }
      }
    }

    let html = buildSandboxedHtmlDocument(language, code);
    let resolvedPackages: CodePackageInfo[] = [];
    let warnings: string[] = [];

    if (options?.autoResolvePackages !== false) {
      session.activeRuns += 1;
      try {
        const resolved = await resolveAndRewriteHtmlAssets(html, {
          sessionId: session.sessionId,
          sessionWebAssetsDir: session.webAssetsDir,
          existingAssets: session.webAssets,
          cache: this.webAssetCache,
          fetcher: this.externalAssetFetcher,
        });
        html = resolved.html;
        resolvedPackages = resolved.resolvedPackages;
        warnings = resolved.warnings;
      } finally {
        session.activeRuns = Math.max(0, session.activeRuns - 1);
        this.touchSession(session);
      }
    }

    const previewId = crypto.randomBytes(24).toString("hex");
    const expiresAtMs = Date.now() + PREVIEW_TTL_MS;

    this.previews.set(previewId, {
      id: previewId,
      userId,
      sessionId: session.sessionId,
      html,
      expiresAtMs,
    });
    session.previewIds.add(previewId);
    this.userPreviewIds.set(userId, previewId);

    return {
      previewId,
      previewPath: `/api/v1/code/preview/${previewId}`,
      expiresAt: new Date(expiresAtMs).toISOString(),
      sessionId: session.sessionId,
      sessionExpiresAt: new Date(session.expiresAtMs).toISOString(),
      resolvedPackages,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  public getPreviewHtml(previewId: string): string | null {
    const entry = this.previews.get(previewId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAtMs) {
      this.previews.delete(previewId);
      this.sessions.get(entry.sessionId)?.previewIds.delete(previewId);
      if (this.userPreviewIds.get(entry.userId) === previewId) {
        this.userPreviewIds.delete(entry.userId);
      }
      return null;
    }
    const sess = this.sessions.get(entry.sessionId);
    if (sess) this.touchSession(sess);
    return entry.html;
  }

  public deletePreview(userId: string, previewId: string): boolean {
    const entry = this.previews.get(previewId);
    if (!entry || entry.userId !== userId) {
      return false;
    }
    this.previews.delete(previewId);
    this.sessions.get(entry.sessionId)?.previewIds.delete(previewId);
    if (this.userPreviewIds.get(userId) === previewId) {
      this.userPreviewIds.delete(userId);
    }
    return true;
  }

  public getPreviewCount(): number {
    this.pruneExpiredPreviews();
    return this.previews.size;
  }

  private pruneExpiredPreviews(): void {
    const now = Date.now();
    for (const [id, entry] of this.previews.entries()) {
      if (now > entry.expiresAtMs) {
        this.previews.delete(id);
        this.sessions.get(entry.sessionId)?.previewIds.delete(id);
        if (this.userPreviewIds.get(entry.userId) === id) {
          this.userPreviewIds.delete(entry.userId);
        }
      }
    }
  }

  public async resolvePythonBinary(): Promise<PythonBinarySpec | null> {
    const override = process.env["YCW_PYTHON_BIN"] || "";
    if (sharedResolvedPython && sharedResolvedPython.key === override) {
      return sharedResolvedPython.spec;
    }

    const candidates: Array<{ command: string; prefixArgs: string[] }> = [];
    if (override) {
      candidates.push({ command: override, prefixArgs: [] });
    }
    if (process.platform === "win32") {
      candidates.push({ command: "py", prefixArgs: ["-3.12"] });
      candidates.push({ command: "py", prefixArgs: ["-3.11"] });
      candidates.push({ command: "py", prefixArgs: ["-3"] });
    }
    candidates.push({ command: "python3", prefixArgs: [] });
    candidates.push({ command: "python", prefixArgs: [] });

    for (const cand of candidates) {
      const spec = await probeSimplePython(cand.command, cand.prefixArgs);
      if (spec) {
        sharedResolvedPython = { key: override, spec };
        return spec;
      }
    }

    return null;
  }

  private async installPackagesIntoSession(
    session: CompileSession,
    pythonSpec: PythonBinarySpec,
    packages: string[],
    signal?: AbortSignal,
  ): Promise<{
    ok: boolean;
    installed: CodePackageInfo[];
    failed: CodePackageInfo[];
    durationMs: number;
    log: string;
  }> {
    const validPackages: string[] = [];
    const failed: CodePackageInfo[] = [];
    for (const pkg of packages) {
      const valid = validatePipPackageSpec(pkg);
      if (!valid) {
        failed.push({
          name: pkg,
          source: "pypi",
          status: "failed",
          detail: "Rejected invalid package specification",
        });
      } else {
        validPackages.push(valid);
      }
    }

    if (validPackages.length === 0) {
      return {
        ok: failed.length === 0,
        installed: [],
        failed,
        durationMs: 0,
        log: "",
      };
    }

    const currentPyDisk = await computeDirectoryBytes(session.pyPkgsDir);
    if (currentPyDisk >= this.maxSessionPythonDiskBytes) {
      return {
        ok: false,
        installed: [],
        failed: validPackages.map((p) => ({
          name: p,
          source: "pypi",
          status: "failed",
          detail: "Session Python package disk quota exceeded",
        })),
        durationMs: 0,
        log: `Session Python package disk quota exceeded (${this.maxSessionPythonDiskBytes} bytes).`,
      };
    }

    session.isInstalling = true;
    try {
      const installOutcome = await this.pythonPackageInstaller({
        pythonCommand: pythonSpec.command,
        prefixArgs: pythonSpec.prefixArgs,
        packages: validPackages,
        targetDir: session.pyPkgsDir,
        cacheDir: this.pipCacheDir,
        timeoutMs: this.pipInstallTimeoutMs,
        signal,
      });

      if (!installOutcome.ok) {
        return {
          ok: false,
          installed: [],
          failed: validPackages.map((p) => ({
            name: p,
            source: "pypi",
            status: "failed",
            detail: "pip install failed",
          })),
          durationMs: installOutcome.durationMs,
          log: installOutcome.log,
        };
      }

      const installed: CodePackageInfo[] = validPackages.map((p) => {
        session.installedPyPackages.add(p);
        return {
          name: p,
          source: "pypi",
          status: "installed",
        };
      });
      return {
        ok: true,
        installed,
        failed,
        durationMs: installOutcome.durationMs,
        log: installOutcome.log,
      };
    } finally {
      session.isInstalling = false;
      this.touchSession(session);
    }
  }

  private runPythonProcess(
    userId: string,
    pythonSpec: PythonBinarySpec,
    session: CompileSession,
    mode: CodeExecutionMode,
    code: string,
    timeoutMs: number,
  ): Promise<{
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    truncated: boolean;
    compileOk: boolean;
    peakMemoryKb?: number;
  }> {
    const metaPath = path.join(
      session.pyWorkDir,
      `.ycw_meta_${crypto.randomBytes(6).toString("hex")}.json`,
    );

    return new Promise((resolve) => {
      const child = spawn(
        pythonSpec.command,
        [
          ...pythonSpec.prefixArgs,
          "-I",
          "-X",
          "utf8",
          "-B",
          "-u",
          "-c",
          PYTHON_BOOTSTRAP,
          mode,
          metaPath,
          session.pyPkgsDir,
        ],
        {
          cwd: session.pyWorkDir,
          env: buildSanitizedPythonEnv(session.pyWorkDir),
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        },
      );

      let stdoutLen = 0;
      let stderrLen = 0;
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let timedOut = false;
      let truncated = false;
      let settled = false;

      const finish = async (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.activePythonAborters.get(userId) === abortRun) {
          this.activePythonAborters.delete(userId);
        }

        let compileOk = exitCode === 0;
        let peakMemoryKb: number | undefined;
        try {
          const metaRaw = await fs.readFile(metaPath, "utf8");
          const parsed = JSON.parse(metaRaw) as {
            compileOk?: boolean;
            peakMemoryKb?: number;
          };
          if (typeof parsed.compileOk === "boolean") {
            compileOk = parsed.compileOk;
          }
          if (typeof parsed.peakMemoryKb === "number") {
            peakMemoryKb = parsed.peakMemoryKb;
          }
        } catch {
          // Process may have been killed before writing metadata
        } finally {
          await fs.rm(metaPath, { force: true }).catch(() => {});
        }

        resolve({
          exitCode,
          stdout: Buffer.concat(stdoutChunks).toString("utf8"),
          stderr: Buffer.concat(stderrChunks).toString("utf8"),
          timedOut,
          truncated,
          compileOk,
          peakMemoryKb,
        });
      };

      const abortRun = () => {
        terminateChildTree(child);
        void finish(null);
      };
      this.activePythonAborters.set(userId, abortRun);

      const timer = setTimeout(() => {
        timedOut = true;
        terminateChildTree(child);
      }, timeoutMs);

      child.stdout.on("data", (chunk: Buffer) => {
        if (stdoutLen + chunk.length > MAX_PYTHON_OUTPUT_BYTES) {
          const remaining = Math.max(0, MAX_PYTHON_OUTPUT_BYTES - stdoutLen);
          if (remaining > 0) stdoutChunks.push(chunk.subarray(0, remaining));
          stdoutLen = MAX_PYTHON_OUTPUT_BYTES;
          truncated = true;
          terminateChildTree(child);
          return;
        }
        stdoutLen += chunk.length;
        stdoutChunks.push(chunk);
      });

      child.stderr.on("data", (chunk: Buffer) => {
        if (stderrLen + chunk.length > MAX_PYTHON_OUTPUT_BYTES) {
          const remaining = Math.max(0, MAX_PYTHON_OUTPUT_BYTES - stderrLen);
          if (remaining > 0) stderrChunks.push(chunk.subarray(0, remaining));
          stderrLen = MAX_PYTHON_OUTPUT_BYTES;
          truncated = true;
          terminateChildTree(child);
          return;
        }
        stderrLen += chunk.length;
        stderrChunks.push(chunk);
      });

      child.on("error", (err) => {
        stderrChunks.push(Buffer.from(String(err.message || err), "utf8"));
        void finish(1);
      });

      child.on("close", (exitCode) => {
        void finish(exitCode);
      });

      child.stdin.end(code, "utf8");
    });
  }

  public async executePython(
    userId: string,
    code: string,
    options?: {
      mode?: CodeExecutionMode;
      timeoutMs?: number;
      sessionId?: string;
      scopeKey?: string;
      packages?: string[];
      autoInstallPackages?: boolean;
    },
  ): Promise<CodeExecutionResult> {
    const mode: CodeExecutionMode =
      options?.mode === "compile" ? "compile" : "run";
    const timeoutMs = Math.max(
      500,
      Math.min(
        MAX_PYTHON_TIMEOUT_MS,
        Number(options?.timeoutMs) || DEFAULT_PYTHON_TIMEOUT_MS,
      ),
    );

    if (Buffer.byteLength(code, "utf8") > MAX_PYTHON_CODE_BYTES) {
      return {
        ok: false,
        language: "python",
        mode,
        exitCode: null,
        stdout: "",
        stderr: `Code exceeds maximum allowed size (${MAX_PYTHON_CODE_BYTES} bytes).`,
        compileOk: false,
        timedOut: false,
        truncated: false,
        durationMs: 0,
        errorCode: "payload_too_large",
        errorMessage: "Python snippet exceeds 64 KB size cap",
      };
    }

    const pythonSpec = await this.resolvePythonBinary();
    if (!pythonSpec) {
      return {
        ok: false,
        language: "python",
        mode,
        exitCode: null,
        stdout: "",
        stderr: "",
        compileOk: false,
        timedOut: false,
        truncated: false,
        durationMs: 0,
        errorCode: "python_unavailable",
        errorMessage:
          "Python 3 (>= 3.9) interpreter was not found on this system.",
      };
    }

    // Single-flight per user: abort prior run if still active
    const prevAbort = this.activePythonAborters.get(userId);
    if (prevAbort) {
      prevAbort();
      this.activePythonAborters.delete(userId);
    }

    const session = await this.createOrTouchSession(userId, {
      sessionId: options?.sessionId,
      scopeKey: options?.scopeKey,
    });
    session.activeRuns += 1;
    const startedAt = Date.now();
    const installAbortController = new AbortController();
    this.activePythonAborters.set(userId, () => installAbortController.abort());

    try {
      const inspection = await inspectPythonDependencies(
        pythonSpec.command,
        pythonSpec.prefixArgs,
        session.pyPkgsDir,
        code,
      );

      const requestedSet = new Set<string>(inspection.missingPipPackages);
      for (const explicitPkg of options?.packages || []) {
        const valid = validatePipPackageSpec(explicitPkg);
        if (valid) requestedSet.add(valid);
      }
      const packagesToInstall = Array.from(requestedSet);

      const installedInfo: CodePackageInfo[] = inspection.installedModules.map(
        (m) => ({
          name: m,
          source: session.installedPyPackages.has(m) ? "pypi" : "local",
          status: "cached",
        }),
      );

      let installDurationMs = 0;
      let installLog = "";

      if (
        mode === "run" &&
        inspection.syntaxOk &&
        packagesToInstall.length > 0 &&
        options?.autoInstallPackages !== false
      ) {
        const installRes = await this.installPackagesIntoSession(
          session,
          pythonSpec,
          packagesToInstall,
          installAbortController.signal,
        );
        installDurationMs += installRes.durationMs;
        installLog = installRes.log;
        installedInfo.push(...installRes.installed, ...installRes.failed);

        if (!installRes.ok) {
          const durationMs = Math.max(0, Date.now() - startedAt);
          return {
            ok: false,
            language: "python",
            mode,
            exitCode: 1,
            stdout: "",
            stderr: `Failed to install temporary Python packages (${packagesToInstall.join(", ")}):\n${installRes.log}`,
            compileOk: true,
            timedOut: false,
            truncated: false,
            durationMs,
            pythonVersion: pythonSpec.version,
            sessionId: session.sessionId,
            sessionExpiresAt: new Date(session.expiresAtMs).toISOString(),
            detectedPackages: inspection.detectedModules,
            installedPackages: installedInfo,
            missingPackages: packagesToInstall,
            installDurationMs,
            installLog,
            errorCode: "package_install_failed",
            errorMessage: `Failed to install required Python packages: ${packagesToInstall.join(", ")}`,
          };
        }
      }

      if (this.activePythonAborters.get(userId)) {
        this.activePythonAborters.delete(userId);
      }

      let runOutcome = await this.runPythonProcess(
        userId,
        pythonSpec,
        session,
        mode,
        code,
        timeoutMs,
      );

      // Reactive 1-shot retry if runtime hits a dynamic ModuleNotFoundError (e.g. openpyxl)
      if (
        mode === "run" &&
        !runOutcome.timedOut &&
        !runOutcome.truncated &&
        runOutcome.exitCode !== 0 &&
        options?.autoInstallPackages !== false
      ) {
        const missingDynamic = extractMissingModuleFromStderr(
          runOutcome.stderr,
        );
        if (missingDynamic) {
          const dynPkg = validatePipPackageSpec(
            normalizePyPiPackageName(missingDynamic),
          );
          if (dynPkg && !packagesToInstall.includes(dynPkg)) {
            const dynInstall = await this.installPackagesIntoSession(
              session,
              pythonSpec,
              [dynPkg],
              installAbortController.signal,
            );
            installDurationMs += dynInstall.durationMs;
            if (dynInstall.log) {
              installLog = installLog
                ? `${installLog}\n${dynInstall.log}`
                : dynInstall.log;
            }
            installedInfo.push(...dynInstall.installed, ...dynInstall.failed);
            if (dynInstall.ok) {
              runOutcome = await this.runPythonProcess(
                userId,
                pythonSpec,
                session,
                mode,
                code,
                timeoutMs,
              );
            }
          }
        }
      }

      const durationMs = Math.max(0, Date.now() - startedAt);
      const ok =
        !runOutcome.timedOut &&
        !runOutcome.truncated &&
        runOutcome.exitCode === 0;

      logger.info("python_sandbox_executed", {
        meta: {
          sessionId: session.sessionId,
          mode,
          ok,
          exitCode: runOutcome.exitCode,
          timedOut: runOutcome.timedOut,
          truncated: runOutcome.truncated,
          durationMs,
          installDurationMs,
          peakMemoryKb: runOutcome.peakMemoryKb,
        },
      });

      return {
        ok,
        language: "python",
        mode,
        exitCode: runOutcome.exitCode,
        stdout: runOutcome.stdout,
        stderr: runOutcome.timedOut
          ? `${runOutcome.stderr}${runOutcome.stderr ? "\n" : ""}Execution timed out after ${timeoutMs} ms.`
          : runOutcome.truncated
            ? `${runOutcome.stderr}${runOutcome.stderr ? "\n" : ""}Output exceeded ${MAX_PYTHON_OUTPUT_BYTES} byte cap.`
            : runOutcome.stderr,
        compileOk: runOutcome.compileOk,
        timedOut: runOutcome.timedOut,
        truncated: runOutcome.truncated,
        durationMs,
        peakMemoryKb: runOutcome.peakMemoryKb,
        pythonVersion: pythonSpec.version,
        sessionId: session.sessionId,
        sessionExpiresAt: new Date(session.expiresAtMs).toISOString(),
        detectedPackages: inspection.detectedModules,
        installedPackages: installedInfo,
        missingPackages: mode === "compile" ? packagesToInstall : [],
        ...(installDurationMs > 0 ? { installDurationMs } : {}),
        ...(installLog ? { installLog } : {}),
      };
    } finally {
      session.activeRuns = Math.max(0, session.activeRuns - 1);
      this.touchSession(session);
    }
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const abort of this.activePythonAborters.values()) {
      abort();
    }
    this.activePythonAborters.clear();
    this.previews.clear();
    this.userPreviewIds.clear();

    const dirs: string[] = [];
    for (const sess of this.sessions.values()) {
      sess.previewIds.clear();
      sess.webAssets.clear();
      dirs.push(sess.dirPath);
    }
    this.sessions.clear();

    for (const dir of dirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore Windows file-lock race on immediate close
      }
    }
  }
}
