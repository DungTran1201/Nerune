import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DESKTOP_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(DESKTOP_DIR, "../..");
const STAGE_DIR = path.join(DESKTOP_DIR, "build-resources", "app-stage");
const AI_RUNTIME_DIR = path.join(DESKTOP_DIR, "build-resources", "ai-runtime");

function rmDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function copyFiltered(src, dst, filterFn = () => true) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (!filterFn(srcPath, entry)) continue;
    if (entry.isDirectory()) {
      copyFiltered(srcPath, dstPath, filterFn);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    } else if (entry.isSymbolicLink()) {
      const real = fs.realpathSync(srcPath);
      const stat = fs.statSync(real);
      if (stat.isDirectory()) {
        copyFiltered(real, dstPath, filterFn);
      } else {
        fs.copyFileSync(real, dstPath);
      }
    }
  }
}

console.log("[stage-package] Preparing self-contained Electron app stage...");

// 1. Ensure sample VRM exists on disk
const sampleVrm = path.join(DESKTOP_DIR, "assets", "sample-vrm", "AvatarSample_B.vrm");
if (!fs.existsSync(sampleVrm)) {
  throw new Error(
    `Missing bundled sample VRM at ${sampleVrm}. Run: pnpm --filter @vrm/desktop download:sample-vrm`,
  );
}

// 2. Ensure standalone Python AI runtime bundle exists and always sync latest ycw_runtime source
const bundledPy = path.join(AI_RUNTIME_DIR, "python", "python.exe");
if (!fs.existsSync(bundledPy)) {
  console.log("[stage-package] Standalone Python AI runtime not found; building it now...");
  const scriptPath = path.join(REPO_ROOT, "scripts", "build-standalone-python.ps1");
  execFileSync(
    "powershell",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { cwd: REPO_ROOT, stdio: "inherit" },
  );
}
if (!fs.existsSync(bundledPy)) {
  throw new Error(`Standalone Python AI runtime missing at ${bundledPy}`);
}

const runtimeSrcOrigin = path.join(REPO_ROOT, "services", "ai-runtime", "src", "ycw_runtime");
const runtimeSrcDst = path.join(AI_RUNTIME_DIR, "src", "ycw_runtime");
rmDir(runtimeSrcDst);
copyFiltered(runtimeSrcOrigin, runtimeSrcDst, (_p, entry) => entry.name !== "__pycache__" && !entry.name.endsWith(".pyc"));

const isolatedEnv = { ...process.env };
delete isolatedEnv["PYTHONHOME"];
delete isolatedEnv["PYTHONSTARTUP"];
delete isolatedEnv["PYTHONUSERBASE"];
delete isolatedEnv["VIRTUAL_ENV"];
delete isolatedEnv["CONDA_PREFIX"];
isolatedEnv["PYTHONPATH"] = path.join(AI_RUNTIME_DIR, "src");
isolatedEnv["PYTHONUTF8"] = "1";
isolatedEnv["PYTHONNOUSERSITE"] = "1";
isolatedEnv["PYTHONDONTWRITEBYTECODE"] = "1";

const healthStdout = execFileSync(
  bundledPy,
  ["-u", "-m", "ycw_runtime.main", "--health-check"],
  { cwd: REPO_ROOT, env: isolatedEnv, encoding: "utf8" },
).trim();
const healthReport = JSON.parse(healthStdout);
if (healthReport.status !== "ready") {
  throw new Error(`Bundled Python sidecar failed core readiness check: ${healthStdout}`);
}
fs.writeFileSync(
  path.join(AI_RUNTIME_DIR, "runtime-capabilities.json"),
  JSON.stringify(healthReport, null, 2) + "\n",
  "utf8",
);
console.log(
  `[stage-package] Verified bundled Python ${healthReport.pythonVersion} (${(healthReport.capabilities || []).length} capabilities)`,
);

// 3. Ensure build artifacts exist
const distDir = path.join(DESKTOP_DIR, "dist");
const distElectronDir = path.join(DESKTOP_DIR, "dist-electron");
if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error("Missing renderer build output (apps/desktop/dist/index.html). Run pnpm build first.");
}
if (!fs.existsSync(path.join(distElectronDir, "main", "index.js"))) {
  throw new Error("Missing main build output (apps/desktop/dist-electron/main/index.js). Run pnpm build first.");
}

// 4. Rebuild clean app-stage directory
rmDir(STAGE_DIR);
fs.mkdirSync(STAGE_DIR, { recursive: true });

const desktopPkg = JSON.parse(
  fs.readFileSync(path.join(DESKTOP_DIR, "package.json"), "utf8"),
);

const stagedPkg = {
  name: "nerune-desktop",
  productName: "Nerune",
  version: desktopPkg.version,
  description: desktopPkg.description,
  main: "./dist-electron/main/index.js",
  type: "module",
  author: "DungTran1201",
  license: "MIT",
  dependencies: {
    "@vrm/platform-contracts": desktopPkg.version,
    "@vrm/shared": desktopPkg.version,
    three: desktopPkg.dependencies?.three || "^0.186.1",
  },
};
fs.writeFileSync(
  path.join(STAGE_DIR, "package.json"),
  JSON.stringify(stagedPkg, null, 2) + "\n",
  "utf8",
);

copyFiltered(distDir, path.join(STAGE_DIR, "dist"), (p) => !p.endsWith(".map"));
copyFiltered(distElectronDir, path.join(STAGE_DIR, "dist-electron"), (srcPath, entry) => {
  const rel = path.relative(distElectronDir, srcPath).replace(/\\/g, "/");
  if (rel === "data" || rel.startsWith("data/")) return false;
  if (entry.isFile() && (rel.endsWith(".map") || rel.endsWith(".d.ts"))) return false;
  return true;
});

// 5. Materialize workspace packages (@vrm/platform-contracts, @vrm/shared) without pnpm symlinks or workspace:* protocol
for (const pkgName of ["platform-contracts", "shared"]) {
  const pkgRoot = path.join(REPO_ROOT, "packages", pkgName);
  const pkgDst = path.join(STAGE_DIR, "node_modules", "@vrm", pkgName);
  fs.mkdirSync(pkgDst, { recursive: true });
  const rawPkg = JSON.parse(
    fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"),
  );
  if (rawPkg.dependencies && typeof rawPkg.dependencies === "object") {
    for (const [dep, ver] of Object.entries(rawPkg.dependencies)) {
      if (typeof ver === "string" && ver.startsWith("workspace:")) {
        rawPkg.dependencies[dep] = desktopPkg.version;
      }
    }
  }
  fs.writeFileSync(
    path.join(pkgDst, "package.json"),
    JSON.stringify(rawPkg, null, 2) + "\n",
    "utf8",
  );
  copyFiltered(path.join(pkgRoot, "dist"), path.join(pkgDst, "dist"), (p) => !p.endsWith(".map") && !p.endsWith(".d.ts"));
}

// 6. Materialize three.js runtime assets for offline HTML/3D sandbox previews
const threeSrc = path.join(DESKTOP_DIR, "node_modules", "three");
if (fs.existsSync(threeSrc)) {
  const realThree = fs.realpathSync(threeSrc);
  const threeDst = path.join(STAGE_DIR, "node_modules", "three");
  fs.mkdirSync(threeDst, { recursive: true });
  fs.copyFileSync(path.join(realThree, "package.json"), path.join(threeDst, "package.json"));
  copyFiltered(path.join(realThree, "build"), path.join(threeDst, "build"));
  copyFiltered(path.join(realThree, "examples", "jsm"), path.join(threeDst, "examples", "jsm"));
}

console.log(`[stage-package] Staged clean Electron payload at ${STAGE_DIR}`);
