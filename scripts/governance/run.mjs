import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const validator = resolve(here, "validate_repo.py");

const venvPython =
  process.platform === "win32"
    ? resolve(repoRoot, "services/ai-runtime/.venv/Scripts/python.exe")
    : resolve(repoRoot, "services/ai-runtime/.venv/bin/python");

const candidates = [];
if (fs.existsSync(venvPython)) {
  candidates.push([venvPython, [], [validator]]);
}
if (process.platform === "win32") {
  candidates.push(
    ["py", ["-3.12"], ["-3.12", validator]],
    ["py", ["-3.11"], ["-3.11", validator]],
    ["python", [], [validator]],
  );
} else {
  candidates.push(["python3", [], [validator]], ["python", [], [validator]]);
}

for (const [cmd, probePrefix, runArgs] of candidates) {
  const probe = spawnSync(cmd, [...probePrefix, "--version"], {
    stdio: "ignore",
  });
  if (probe.status === 0) {
    const res = spawnSync(cmd, runArgs, { stdio: "inherit" });
    process.exit(res.status ?? 1);
  }
}

console.error("Governance runner failed: Python 3.x interpreter not found on PATH.");
process.exit(1);
