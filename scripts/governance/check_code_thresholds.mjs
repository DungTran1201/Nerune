import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

const SCAN_ROOTS = ["apps", "packages", "services/ai-runtime/src"];
const SKIP_DIRS = new Set([
  "node_modules",
  ".venv",
  "venv",
  "dist",
  "dist-electron",
  "release",
  "__pycache__",
  ".pytest_cache",
]);

const MAX_CODE_LINES = 400;
const MAX_VUE_LINES = 500;

function walk(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.endsWith(".egg-info")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, results);
    } else if (entry.isFile() && /\.(ts|vue|py)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const oversized = [];
const emptyCatches = [];

for (const rootRel of SCAN_ROOTS) {
  const rootAbs = path.join(REPO_ROOT, rootRel);
  for (const file of walk(rootAbs)) {
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, "/");
    if (rel.endsWith(".spec.ts") || rel.endsWith(".d.ts")) continue;

    const text = fs.readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/).length;
    const threshold = rel.endsWith(".vue") ? MAX_VUE_LINES : MAX_CODE_LINES;
    if (lines > threshold) {
      oversized.push({ rel, lines, threshold });
    }

    if (rel.endsWith(".ts") || rel.endsWith(".vue")) {
      const catchRegex = /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g;
      let match;
      while ((match = catchRegex.exec(text)) !== null) {
        const line = text.slice(0, match.index).split(/\r?\n/).length;
        emptyCatches.push({ rel, line });
      }
    }
  }
}

oversized.sort((a, b) => b.lines - a.lines);

console.log(
  `[quality:check] Oversized source modules (> ${MAX_CODE_LINES}L TS/Py, > ${MAX_VUE_LINES}L Vue): ${oversized.length}`,
);
for (const item of oversized.slice(0, 20)) {
  console.log(
    `  WARN ${item.rel}: ${item.lines} lines (threshold ${item.threshold})`,
  );
}
if (oversized.length > 20) {
  console.log(`  ... and ${oversized.length - 20} more.`);
}

console.log(
  `[quality:check] Empty catch {} blocks without comment/handling: ${emptyCatches.length}`,
);
for (const item of emptyCatches.slice(0, 15)) {
  console.log(`  WARN ${item.rel}:${item.line}`);
}

const strict = process.argv.includes("--strict");
if (strict && (oversized.length > 0 || emptyCatches.length > 0)) {
  process.exit(1);
}
