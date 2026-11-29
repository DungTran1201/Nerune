import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const validator = resolve(here, "validate_repo.py");

const candidates =
  process.platform === "win32"
    ? [
        ["py", ["-3.12", validator]],
        ["py", ["-3.11", validator]],
        ["python", [validator]],
      ]
    : [
        ["python3", [validator]],
        ["python", [validator]],
      ];

for (const [cmd, args] of candidates) {
  const probe = spawnSync(cmd, ["--version"], { stdio: "ignore" });
  if (probe.status === 0) {
    const res = spawnSync(cmd, args, { stdio: "inherit" });
    process.exit(res.status ?? 1);
  }
}

console.error("Governance runner failed: Python 3.x interpreter not found on PATH.");
process.exit(1);
