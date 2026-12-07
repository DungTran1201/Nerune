import crypto from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  CodeExecutionMode,
  CodeExecutionResult,
  CodePreviewCreateResponse,
  CodePreviewLanguage,
  PythonSandboxCapabilities,
} from "@vrm/platform-contracts";
import { createLogger } from "./logger.js";
import {
  resolveDefaultPythonSandboxDriver,
  type PythonBinarySpec,
  type PythonSandboxDriver,
} from "./python-sandbox-driver.js";

const logger = createLogger("CodeSandboxService");

export const MAX_PREVIEW_CODE_BYTES = 128 * 1024;
export const MAX_PYTHON_CODE_BYTES = 64 * 1024;
export const MAX_PYTHON_OUTPUT_BYTES = 64 * 1024;
export const DEFAULT_PYTHON_TIMEOUT_MS = 5_000;
export const MAX_PYTHON_TIMEOUT_MS = 15_000;
export const PREVIEW_TTL_MS = 5 * 60 * 1000;
export const MAX_SERVER_PREVIEWS = 8;

interface PreviewEntry {
  id: string;
  userId: string;
  html: string;
  expiresAtMs: number;
}

const PYTHON_BOOTSTRAP = [
  "import io, json, sys, traceback, tracemalloc",
  "try:",
  '    sys.stdout.reconfigure(encoding="utf-8", errors="replace")',
  '    sys.stderr.reconfigure(encoding="utf-8", errors="replace")',
  "except Exception:",
  "    pass",
  "mode = sys.argv[1]",
  "meta_path = sys.argv[2]",
  "rlimit_enforced = False",
  'if sys.platform != "win32":',
  "    try:",
  "        import resource",
  "        _lim = 256 * 1024 * 1024",
  "        resource.setrlimit(resource.RLIMIT_AS, (_lim, _lim))",
  "        rlimit_enforced = True",
  "    except Exception:",
  "        rlimit_enforced = False",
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
  '            json.dump({"compileOk": compile_ok, "peakMemoryKb": peak_kb, "rlimitEnforced": rlimit_enforced}, fh)',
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
    } catch(err) { /* ignore postMessage restriction in detached frames */ }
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

function probeSimplePython(
  command: string,
  prefixArgs: string[],
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      [
        ...prefixArgs,
        "-c",
        "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')",
      ],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const ver = stdout.trim();
        const parts = ver.split(".").map((n) => parseInt(n, 10));
        if (
          parts.length >= 2 &&
          parts[0] === 3 &&
          !Number.isNaN(parts[1]!) &&
          parts[1]! >= 9
        ) {
          resolve(ver);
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
      return;
    } catch {
      // Fallback to child.kill
    }
  }
  try {
    if (process.platform !== "win32") {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
    child.kill("SIGKILL");
  } catch {
    // Process may already have exited
  }
}

function buildSanitizedPythonEnv(tmpDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    TEMP: tmpDir,
    TMP: tmpDir,
  };
  if (process.env["PATH"]) env["PATH"] = process.env["PATH"];
  if (process.platform === "win32") {
    if (process.env["SYSTEMROOT"])
      env["SYSTEMROOT"] = process.env["SYSTEMROOT"];
    if (process.env["WINDIR"]) env["WINDIR"] = process.env["WINDIR"];
  }
  return env;
}

let sharedResolvedPython: { key: string; spec: PythonBinarySpec } | null = null;

/**
 * Manages ephemeral HTML/SVG/JS preview tokens and isolated one-shot Python
 * snippet compilation/execution with zero idle RAM footprint.
 */
export class CodeSandboxService {
  private readonly previews = new Map<string, PreviewEntry>();
  private readonly userPreviewIds = new Map<string, string>();
  private readonly activePythonAborters = new Map<string, () => void>();
  private readonly sandboxDriver: PythonSandboxDriver;

  constructor(options?: { sandboxDriver?: PythonSandboxDriver }) {
    this.sandboxDriver =
      options?.sandboxDriver ?? resolveDefaultPythonSandboxDriver();
  }

  public getPythonCapabilities(): PythonSandboxCapabilities {
    return { ...this.sandboxDriver.capabilities };
  }

  public createPreview(
    userId: string,
    language: CodePreviewLanguage,
    code: string,
  ): CodePreviewCreateResponse {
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

    // Keep at most 1 active preview per user in RAM
    const previousId = this.userPreviewIds.get(userId);
    if (previousId) {
      this.previews.delete(previousId);
      this.userPreviewIds.delete(userId);
    }

    // Cap total preview entries server-wide
    while (this.previews.size >= MAX_SERVER_PREVIEWS) {
      const oldestKey = this.previews.keys().next().value;
      if (!oldestKey) break;
      const evicted = this.previews.get(oldestKey);
      this.previews.delete(oldestKey);
      if (evicted && this.userPreviewIds.get(evicted.userId) === oldestKey) {
        this.userPreviewIds.delete(evicted.userId);
      }
    }

    const previewId = crypto.randomBytes(24).toString("hex");
    const expiresAtMs = Date.now() + PREVIEW_TTL_MS;
    const html = buildSandboxedHtmlDocument(language, code);

    this.previews.set(previewId, {
      id: previewId,
      userId,
      html,
      expiresAtMs,
    });
    this.userPreviewIds.set(userId, previewId);

    return {
      previewId,
      previewPath: `/api/v1/code/preview/${previewId}`,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  public getPreviewHtml(previewId: string): string | null {
    const entry = this.previews.get(previewId);
    if (!entry) return null;
    if (Date.now() > entry.expiresAtMs) {
      this.previews.delete(previewId);
      if (this.userPreviewIds.get(entry.userId) === previewId) {
        this.userPreviewIds.delete(entry.userId);
      }
      return null;
    }
    return entry.html;
  }

  public deletePreview(userId: string, previewId: string): boolean {
    const entry = this.previews.get(previewId);
    if (!entry || entry.userId !== userId) {
      return false;
    }
    this.previews.delete(previewId);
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
      const version = await probeSimplePython(cand.command, cand.prefixArgs);
      if (version) {
        const spec = { ...cand, version };
        sharedResolvedPython = { key: override, spec };
        return spec;
      }
    }

    return null;
  }

  public async executePython(
    userId: string,
    code: string,
    options?: {
      mode?: CodeExecutionMode;
      timeoutMs?: number;
      allowUnsandboxedExecution?: boolean;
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
    const capabilities = this.getPythonCapabilities();
    const isolationTier = this.sandboxDriver.isolationTier;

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
        isolationTier,
        sandboxCapabilities: capabilities,
        errorCode: "payload_too_large",
        errorMessage: "Python snippet exceeds 64 KB size cap",
      };
    }

    // Fail-closed gate: `compile` validates AST syntax without running code;
    // `run` executes arbitrary Python and requires OS isolation or explicit opt-in.
    const hostUnsandboxedAllowed =
      process.env["YCW_ALLOW_UNSANDBOXED_PYTHON"] === "true";
    if (
      mode === "run" &&
      !capabilities.osIsolated &&
      options?.allowUnsandboxedExecution !== true &&
      !hostUnsandboxedAllowed
    ) {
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
        isolationTier,
        sandboxCapabilities: capabilities,
        errorCode: "os_sandbox_unavailable",
        errorMessage:
          "OS-level filesystem/network isolation is unavailable on this host. Confirm unsandboxed host execution to run Python.",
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
        isolationTier,
        sandboxCapabilities: capabilities,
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

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ycw-py-"));
    const metaPath = path.join(tmpDir, ".ycw_meta.json");
    const startedAt = Date.now();

    try {
      const runOutcome = await new Promise<{
        exitCode: number | null;
        stdout: string;
        stderr: string;
        timedOut: boolean;
        truncated: boolean;
      }>((resolve) => {
        const spawnSpec = this.sandboxDriver.buildSpawnSpec(
          pythonSpec,
          [
            "-I",
            "-X",
            "utf8",
            "-B",
            "-u",
            "-c",
            PYTHON_BOOTSTRAP,
            mode,
            metaPath,
          ],
          tmpDir,
        );
        const child = spawn(spawnSpec.command, spawnSpec.args, {
          cwd: tmpDir,
          env: buildSanitizedPythonEnv(tmpDir),
          detached: process.platform !== "win32",
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });

        let stdoutLen = 0;
        let stderrLen = 0;
        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];
        let timedOut = false;
        let truncated = false;
        let settled = false;

        const finish = (exitCode: number | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (this.activePythonAborters.get(userId) === abortRun) {
            this.activePythonAborters.delete(userId);
          }
          resolve({
            exitCode,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
            timedOut,
            truncated,
          });
        };

        const abortRun = () => {
          terminateChildTree(child);
          finish(null);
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
          finish(1);
        });

        child.on("close", (exitCode) => {
          finish(exitCode);
        });

        child.stdin.end(code, "utf8");
      });

      const durationMs = Math.max(0, Date.now() - startedAt);
      let compileOk = runOutcome.exitCode === 0;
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
      }

      const ok =
        !runOutcome.timedOut &&
        !runOutcome.truncated &&
        runOutcome.exitCode === 0;
      logger.info("python_sandbox_executed", {
        meta: {
          mode,
          ok,
          exitCode: runOutcome.exitCode,
          timedOut: runOutcome.timedOut,
          truncated: runOutcome.truncated,
          durationMs,
          peakMemoryKb,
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
        compileOk,
        timedOut: runOutcome.timedOut,
        truncated: runOutcome.truncated,
        durationMs,
        peakMemoryKb,
        pythonVersion: pythonSpec.version,
        isolationTier,
        sandboxCapabilities: capabilities,
      };
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  public dispose(): void {
    for (const abort of this.activePythonAborters.values()) {
      abort();
    }
    this.activePythonAborters.clear();
    this.previews.clear();
    this.userPreviewIds.clear();
  }
}
