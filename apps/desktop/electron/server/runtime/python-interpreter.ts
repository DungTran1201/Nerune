import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface PythonCommandSpec {
  command: string;
  prefixArgs: string[];
  version: string;
  runtimeSrcDir: string;
  source: "env" | "bundled" | "venv" | "system";
}

export function buildIsolatedPythonEnv(
  runtimeSrcDir: string,
  extraEnv?: Record<string, string>,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env["PYTHONHOME"];
  delete env["PYTHONSTARTUP"];
  delete env["PYTHONUSERBASE"];
  delete env["VIRTUAL_ENV"];
  delete env["CONDA_PREFIX"];
  env["PYTHONPATH"] = runtimeSrcDir;
  env["PYTHONUTF8"] = "1";
  env["PYTHONNOUSERSITE"] = "1";
  env["PYTHONDONTWRITEBYTECODE"] = "1";
  if (extraEnv) {
    Object.assign(env, extraEnv);
  }
  return env;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function locateAiRuntimeSrcDir(): string | null {
  const envDir = process.env["YCW_AI_RUNTIME_SRC"];
  const resourcesDir =
    typeof (process as { resourcesPath?: string }).resourcesPath === "string"
      ? (process as { resourcesPath: string }).resourcesPath
      : null;
  const candidates = [
    ...(envDir ? [envDir] : []),
    ...(resourcesDir ? [path.join(resourcesDir, "ai-runtime/src")] : []),
    path.resolve(__dirname, "../../../../../../services/ai-runtime/src"),
    path.resolve(__dirname, "../../../../../services/ai-runtime/src"),
    path.resolve(process.cwd(), "services/ai-runtime/src"),
    path.resolve(process.cwd(), "../../services/ai-runtime/src"),
  ];

  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "ycw_runtime/main.py"))) {
        return dir;
      }
    } catch {
      // Ignore inaccessible candidate path
    }
  }
  return null;
}

function probePythonVersion(
  command: string,
  prefixArgs: string[],
  runtimeSrcDir: string,
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      [
        ...prefixArgs,
        "-c",
        "import importlib.util, sys, pydantic, httpx; assert importlib.util.find_spec('langchain_core') and importlib.util.find_spec('langgraph'); print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')",
      ],
      {
        timeout: 12000,
        windowsHide: true,
        env: buildIsolatedPythonEnv(runtimeSrcDir),
      },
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
          parts[1]! >= 11
        ) {
          resolve(ver);
          return;
        }
        resolve(null);
      },
    );
  });
}

let cachedResolution: { key: string; spec: PythonCommandSpec | null } | null =
  null;

export function clearPythonRuntimeCache(): void {
  cachedResolution = null;
}

/**
 * Resolves a Python >=3.11 interpreter capable of running `ycw_runtime`.
 */
export async function resolvePythonRuntimeSpec(): Promise<PythonCommandSpec | null> {
  const runtimeSrcDir = locateAiRuntimeSrcDir();
  if (!runtimeSrcDir) return null;

  const cacheKey = `${process.env["YCW_PYTHON_BIN"] || ""}::${runtimeSrcDir}`;
  if (cachedResolution && cachedResolution.key === cacheKey) {
    return cachedResolution.spec;
  }

  const runtimeRoot = path.dirname(runtimeSrcDir);
  const bundledPythonBin =
    process.platform === "win32"
      ? path.join(runtimeRoot, "python/python.exe")
      : path.join(runtimeRoot, "python/bin/python3");
  const venvBin =
    process.platform === "win32"
      ? path.join(runtimeRoot, ".venv/Scripts/python.exe")
      : path.join(runtimeRoot, ".venv/bin/python");

  const candidates: Array<{
    command: string;
    prefixArgs: string[];
    source: PythonCommandSpec["source"];
  }> = [];
  if (process.env["YCW_PYTHON_BIN"]) {
    candidates.push({
      command: process.env["YCW_PYTHON_BIN"],
      prefixArgs: [],
      source: "env",
    });
  }
  if (fs.existsSync(bundledPythonBin)) {
    candidates.push({
      command: bundledPythonBin,
      prefixArgs: [],
      source: "bundled",
    });
  }
  if (fs.existsSync(venvBin)) {
    candidates.push({ command: venvBin, prefixArgs: [], source: "venv" });
  }
  if (process.platform === "win32") {
    candidates.push({
      command: "py",
      prefixArgs: ["-3.12"],
      source: "system",
    });
    candidates.push({
      command: "py",
      prefixArgs: ["-3.11"],
      source: "system",
    });
  }
  candidates.push({ command: "python3", prefixArgs: [], source: "system" });
  candidates.push({ command: "python", prefixArgs: [], source: "system" });

  for (const cand of candidates) {
    const version = await probePythonVersion(
      cand.command,
      cand.prefixArgs,
      runtimeSrcDir,
    );
    if (version) {
      const spec: PythonCommandSpec = {
        command: cand.command,
        prefixArgs: cand.prefixArgs,
        version,
        runtimeSrcDir,
        source: cand.source,
      };
      cachedResolution = { key: cacheKey, spec };
      return spec;
    }
  }
  cachedResolution = { key: cacheKey, spec: null };
  return null;
}
