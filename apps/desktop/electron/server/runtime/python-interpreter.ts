import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface PythonCommandSpec {
  command: string;
  prefixArgs: string[];
  version: string;
  runtimeSrcDir: string;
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
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      command,
      [
        ...prefixArgs,
        "-c",
        "import sys, pydantic, httpx; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')",
      ],
      { timeout: 5000, windowsHide: true },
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

  const candidates: Array<{ command: string; prefixArgs: string[] }> = [];
  if (process.env["YCW_PYTHON_BIN"]) {
    candidates.push({
      command: process.env["YCW_PYTHON_BIN"],
      prefixArgs: [],
    });
  }
  if (fs.existsSync(bundledPythonBin)) {
    candidates.push({ command: bundledPythonBin, prefixArgs: [] });
  }
  if (fs.existsSync(venvBin)) {
    candidates.push({ command: venvBin, prefixArgs: [] });
  }
  if (process.platform === "win32") {
    candidates.push({ command: "py", prefixArgs: ["-3.12"] });
    candidates.push({ command: "py", prefixArgs: ["-3.11"] });
  }
  candidates.push({ command: "python3", prefixArgs: [] });
  candidates.push({ command: "python", prefixArgs: [] });

  for (const cand of candidates) {
    const version = await probePythonVersion(cand.command, cand.prefixArgs);
    if (version) {
      const spec: PythonCommandSpec = {
        command: cand.command,
        prefixArgs: cand.prefixArgs,
        version,
        runtimeSrcDir,
      };
      cachedResolution = { key: cacheKey, spec };
      return spec;
    }
  }
  cachedResolution = { key: cacheKey, spec: null };
  return null;
}
