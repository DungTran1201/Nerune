import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { nextTick } from "vue";
import { initSchema } from "../electron/server/database.js";
import { AuthService } from "../electron/server/auth-service.js";
import { createManagedServer } from "../electron/server/server.js";
import { initMasterKey } from "../electron/server/crypto.js";
import { useAppStore } from "@vrm/app-core";
import ChatCodeSandboxPane from "../src/workspace/components/ChatCodeSandboxPane.vue";
import { CodeSandboxService } from "../electron/server/services/code-sandbox.service.js";
import {
  detectMissingLocalImports,
  extractMissingModuleFromStderr,
  HTML_LIBRARY_REGISTRY,
  inspectPythonDependencies,
  parsePythonRequirementDirectives,
  resolveAndRewriteHtmlAssets,
  resolveBareSpecifierToCdnUrl,
  validateExternalAssetUrl,
  validatePipPackageSpec,
  WebAssetDiskCache,
} from "../electron/server/services/code-sandbox-packages.js";

async function createMinimalWheelInDir(
  pythonCmd: string,
  wheelhouseDir: string,
  pkgName: string,
  moduleCode: string,
): Promise<boolean> {
  const script = [
    "import base64, hashlib, os, sys, zipfile",
    "wheel_dir, pkg, code = sys.argv[1], sys.argv[2], sys.argv[3]",
    "os.makedirs(wheel_dir, exist_ok=True)",
    "whl_path = os.path.join(wheel_dir, f'{pkg}-1.0.0-py3-none-any.whl')",
    "dist_info = f'{pkg}-1.0.0.dist-info'",
    "files = {",
    "    f'{pkg}/__init__.py': code.encode('utf-8'),",
    "    f'{dist_info}/METADATA': f'Metadata-Version: 2.1\\nName: {pkg}\\nVersion: 1.0.0\\n'.encode('utf-8'),",
    "    f'{dist_info}/WHEEL': b'Wheel-Version: 1.0\\nGenerator: ycw-test\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n',",
    "}",
    "with zipfile.ZipFile(whl_path, 'w') as zf:",
    "    rec_lines = []",
    "    for name, data in files.items():",
    "        zf.writestr(name, data)",
    "        h = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode('ascii').rstrip('=')",
    "        rec_lines.append(f'{name},sha256={h},{len(data)}')",
    "    rec_lines.append(f'{dist_info}/RECORD,,')",
    "    zf.writestr(f'{dist_info}/RECORD', ('\\n'.join(rec_lines) + '\\n').encode('utf-8'))",
  ].join("\n");

  return new Promise((resolve) => {
    execFile(
      pythonCmd,
      ["-c", script, wheelhouseDir, pkgName, moduleCode],
      { timeout: 8000, windowsHide: true },
      (err) => resolve(!err),
    );
  });
}

describe("Compilation Sessions, Ephemeral Package Resolution & Auto-Cleanup", () => {
  enableAutoUnmount(afterEach);
  let tmpRoot: string;
  let db: DatabaseSync;
  let authService: AuthService;
  let serverObj: ReturnType<typeof createManagedServer>;
  let apiUrl = "";
  let token = "";

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ycw-pkg-test-"));
    await initMasterKey();
    db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    initSchema(db);
    authService = new AuthService(db);

    serverObj = createManagedServer({
      db,
      usePythonSidecar: false,
    });
    await new Promise<void>((resolve) => {
      serverObj.server.listen(0, "127.0.0.1", () => {
        const addr = serverObj.server.address() as { port: number };
        apiUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const reg = await authService.register(
      "pkg.tester@desktop.local",
      "Password1234!",
      "Package Tester",
    );
    token = reg.sessionToken;
  });

  afterEach(async () => {
    await serverObj.dispose();
    db.close();
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  });

  describe("Python Dependency Inspection & Validation", () => {
    it("parses # pip directives, validates package specs safely, and rejects injection flags", () => {
      const directives = parsePythonRequirementDirectives(
        "# pip: pandas>=2.0, numpy\n# requirements: pillow\nimport pandas as pd\n",
      );
      expect(directives).toEqual(["pandas>=2.0", "numpy", "pillow"]);

      expect(validatePipPackageSpec("pandas")).toBe("pandas");
      expect(validatePipPackageSpec("scikit-learn==1.5.2")).toBe(
        "scikit-learn==1.5.2",
      );
      expect(
        validatePipPackageSpec("--extra-index-url=https://evil.test"),
      ).toBeNull();
      expect(validatePipPackageSpec("git+https://github.com/a/b")).toBeNull();
      expect(validatePipPackageSpec("pandas; rm -rf /")).toBeNull();
      expect(validatePipPackageSpec("../local_wheel")).toBeNull();

      expect(
        extractMissingModuleFromStderr(
          "Traceback...\nModuleNotFoundError: No module named 'pandas.core'",
        ),
      ).toBe("pandas");
    });

    it("detects third-party imports via Python AST while ignoring stdlib and comments", async () => {
      const sandbox = new CodeSandboxService({
        sessionsRootDir: path.join(tmpRoot, "sessions"),
        cacheRootDir: path.join(tmpRoot, "cache"),
      });
      try {
        const pyBin = await sandbox.resolvePythonBinary();
        if (!pyBin) return;

        const code = [
          "# import fake_comment_pkg",
          "import json, math, os, sys",
          "import pandas as pd",
          "from PIL import Image",
          "from sklearn.linear_model import LinearRegression",
          "import ycw_definitely_uninstalled_pkg",
          'note = "import not_a_real_module"',
        ].join("\n");

        const info = await inspectPythonDependencies(
          pyBin.command,
          pyBin.prefixArgs,
          path.join(tmpRoot, "empty_pkgs"),
          code,
        );
        expect(info.syntaxOk).toBe(true);
        expect(info.detectedModules).toContain("pandas");
        expect(info.detectedModules).toContain("PIL");
        expect(info.detectedModules).toContain("sklearn");
        expect(info.detectedModules).toContain(
          "ycw_definitely_uninstalled_pkg",
        );
        expect(info.detectedModules).not.toContain("json");
        expect(info.detectedModules).not.toContain("fake_comment_pkg");
        expect(info.detectedModules).not.toContain("not_a_real_module");
        // Every detected 3rd-party module must either already be installed in host Python or mapped to PyPI missing list
        expect(info.missingPipPackages).toContain(
          "ycw-definitely-uninstalled-pkg",
        );
        for (const [mod, pipName] of [
          ["pandas", "pandas"],
          ["PIL", "pillow"],
          ["sklearn", "scikit-learn"],
        ] as const) {
          if (!info.installedModules.includes(mod)) {
            expect(info.missingPipPackages).toContain(pipName);
          }
        }
      } finally {
        await sandbox.dispose();
      }
    });
  });

  describe("Ephemeral Python Session Packages & Isolation", () => {
    it("installs missing packages into session py_pkgs via real pip wheelhouse, caches within session, and isolates across sessions", async () => {
      const wheelhouse = path.join(tmpRoot, "wheelhouse");
      const sessionsDir = path.join(tmpRoot, "sessions");
      const cacheDir = path.join(tmpRoot, "cache");

      let pipCalls = 0;
      const sandbox = new CodeSandboxService({
        sessionsRootDir: sessionsDir,
        cacheRootDir: cacheDir,
        pythonPackageInstaller: async ({
          pythonCommand,
          prefixArgs,
          packages,
          targetDir,
        }) => {
          pipCalls += 1;
          const started = Date.now();
          await fs.mkdir(targetDir, { recursive: true });
          return new Promise((resolve) => {
            execFile(
              pythonCommand,
              [
                ...prefixArgs,
                "-m",
                "pip",
                "install",
                "--no-index",
                "--find-links",
                wheelhouse,
                "--target",
                targetDir,
                "--no-input",
                "--disable-pip-version-check",
                "--no-warn-script-location",
                ...packages,
              ],
              { timeout: 20_000, windowsHide: true },
              (err, stdout, stderr) => {
                resolve({
                  ok: !err,
                  log: `${stdout}\n${stderr}`.trim(),
                  durationMs: Math.max(1, Date.now() - started),
                });
              },
            );
          });
        },
      });

      try {
        const pyBin = await sandbox.resolvePythonBinary();
        if (!pyBin) return;

        const built1 = await createMinimalWheelInDir(
          pyBin.command,
          wheelhouse,
          "ycw_demo_pkg",
          'def greet(name):\n    return f"Hello {name} from temp pkg"\n',
        );
        const built2 = await createMinimalWheelInDir(
          pyBin.command,
          wheelhouse,
          "ycw_dyn_pkg",
          'VALUE = "dynamic_ok_77"\n',
        );
        if (!built1 || !built2) return;

        const snippet = [
          "import ycw_demo_pkg",
          'print(ycw_demo_pkg.greet("Aiko"))',
        ].join("\n");

        // 1. Compile mode reports missing package without installing
        const compileRes = await sandbox.executePython("u1", snippet, {
          mode: "compile",
          scopeKey: "conv:pkg1",
        });
        expect(compileRes.ok).toBe(true);
        expect(compileRes.compileOk).toBe(true);
        expect(compileRes.missingPackages).toContain("ycw-demo-pkg");
        expect(pipCalls).toBe(0);

        // 2. Run mode auto-installs missing package into session py_pkgs and executes under -I
        const run1 = await sandbox.executePython("u1", snippet, {
          mode: "run",
          sessionId: compileRes.sessionId,
        });
        expect(run1.ok).toBe(true);
        expect(run1.stdout).toContain("Hello Aiko from temp pkg");
        expect(run1.sessionId).toBe(compileRes.sessionId);
        expect(pipCalls).toBe(1);

        // 3. Re-run inside same session finds package already installed (0 extra pip calls!)
        const run2 = await sandbox.executePython("u1", snippet, {
          mode: "run",
          sessionId: compileRes.sessionId,
        });
        expect(run2.ok).toBe(true);
        expect(run2.stdout).toContain("Hello Aiko from temp pkg");
        expect(pipCalls).toBe(1);

        // 4. Reactive dynamic import fallback (__import__) auto-installs and succeeds
        const dynRun = await sandbox.executePython(
          "u1",
          'mod = __import__("ycw_dyn_pkg")\nprint(mod.VALUE)',
          { mode: "run", sessionId: compileRes.sessionId },
        );
        expect(dynRun.ok).toBe(true);
        expect(dynRun.stdout).toContain("dynamic_ok_77");

        // 5. Different user/session does NOT share u1's py_pkgs
        const u2Compile = await sandbox.executePython("u2", snippet, {
          mode: "compile",
        });
        expect(u2Compile.missingPackages).toContain("ycw-demo-pkg");
      } finally {
        await sandbox.dispose();
      }
    }, 30_000);
  });

  describe("HTML / JS / Three.js Asset Resolution, SSRF Guard & Disk Cache", () => {
    it("blocks SSRF private/loopback/insecure URLs", () => {
      expect(
        validateExternalAssetUrl(
          "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.min.js",
        ),
      ).not.toBeNull();
      expect(
        validateExternalAssetUrl(
          "http://cdn.jsdelivr.net/npm/three/build/three.min.js",
        ),
      ).toBeNull();
      expect(validateExternalAssetUrl("https://127.0.0.1/evil.js")).toBeNull();
      expect(validateExternalAssetUrl("https://localhost/evil.js")).toBeNull();
      expect(
        validateExternalAssetUrl("https://169.254.169.254/latest"),
      ).toBeNull();
      expect(validateExternalAssetUrl("https://192.168.1.10/x.js")).toBeNull();
      expect(validateExternalAssetUrl("file:///etc/passwd")).toBeNull();
    });

    it("resolves CDN scripts, importmaps, nested ESM imports, and disk cache hits", async () => {
      const cache = new WebAssetDiskCache(path.join(tmpRoot, "web-cache"), {
        maxCacheBytes: 1024 * 1024,
      });
      const sessionWebDir = path.join(tmpRoot, "session_web");
      const sessionAssets = new Map();
      let fetchCalls = 0;

      const fakeFetcher = async (url: string) => {
        fetchCalls += 1;
        if (url === "https://cdn.example.com/three/build/three.module.js") {
          return {
            bytes: Buffer.from(
              'import { Core } from "./three.core.js"; export class Scene { constructor(){ this.c = Core; } }',
              "utf8",
            ),
            contentType: "application/javascript; charset=utf-8",
            finalUrl: url,
          };
        }
        if (url === "https://cdn.example.com/three/build/three.core.js") {
          return {
            bytes: Buffer.from("export const Core = 1;", "utf8"),
            contentType: "application/javascript; charset=utf-8",
            finalUrl: url,
          };
        }
        if (
          url ===
          "https://cdn.example.com/three/examples/jsm/controls/OrbitControls.js"
        ) {
          return {
            bytes: Buffer.from(
              'import { Scene } from "three"; export class OrbitControls {}',
              "utf8",
            ),
            contentType: "application/javascript; charset=utf-8",
            finalUrl: url,
          };
        }
        throw new Error(`Unexpected URL ${url}`);
      };

      const htmlInput = `<!DOCTYPE html><html><head>
        <script type="importmap">
        {
          "imports": {
            "three": "https://cdn.example.com/three/build/three.module.js",
            "three/addons/": "https://cdn.example.com/three/examples/jsm/"
          }
        }
        </script>
      </head><body>
        <script type="module">
          import * as THREE from 'three';
          import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
          console.log(THREE, OrbitControls);
        </script>
      </body></html>`;

      const res1 = await resolveAndRewriteHtmlAssets(htmlInput, {
        sessionId: "abcdef1234567890",
        sessionWebAssetsDir: sessionWebDir,
        existingAssets: sessionAssets,
        cache,
        fetcher: fakeFetcher,
      });

      expect(fetchCalls).toBe(3);
      expect(res1.warnings).toEqual([]);
      expect(res1.html).not.toContain("https://cdn.example.com");
      expect(res1.html).toContain(
        "/api/v1/code/sessions/abcdef1234567890/assets/",
      );
      expect(sessionAssets.size).toBe(3);

      // Verify nested ./three.core.js inside three.module.js was rewritten to local session asset URL
      const moduleAsset = Array.from(sessionAssets.values()).find((a) =>
        a.sourceUrl.endsWith("three.module.js"),
      );
      expect(moduleAsset).toBeDefined();
      const rewrittenModuleText = await fs.readFile(
        moduleAsset!.filePath,
        "utf8",
      );
      expect(rewrittenModuleText).toContain(
        "/api/v1/code/sessions/abcdef1234567890/assets/",
      );
      expect(rewrittenModuleText).not.toContain("./three.core.js");

      // Second preview hits disk cache with 0 network fetches
      const sessionAssets2 = new Map();
      const res2 = await resolveAndRewriteHtmlAssets(htmlInput, {
        sessionId: "1111222233334444",
        sessionWebAssetsDir: path.join(tmpRoot, "session_web_2"),
        existingAssets: sessionAssets2,
        cache,
        fetcher: fakeFetcher,
      });
      expect(fetchCalls).toBe(3);
      expect(res2.resolvedPackages.some((p) => p.status === "cached")).toBe(
        true,
      );
    });

    it("falls back to local Three.js offline when CDN fails and resolves implicit THREE usage", async () => {
      const sandbox = new CodeSandboxService({
        sessionsRootDir: path.join(tmpRoot, "sessions"),
        cacheRootDir: path.join(tmpRoot, "cache"),
        externalAssetFetcher: async () => {
          throw new Error("Offline network failure");
        },
      });
      try {
        const html = `<html><head></head><body><script>
          const scene = new THREE.Scene();
          console.log(typeof scene);
        </script></body></html>`;

        const preview = await sandbox.createPreview("u1", "html", html);
        expect(preview.sessionId).toBeTruthy();
        expect(
          preview.resolvedPackages.some(
            (p) => p.name === "three" && p.source === "local",
          ),
        ).toBe(true);

        const servedHtml = sandbox.getPreviewHtml(preview.previewId)!;
        expect(servedHtml).toContain(
          `/api/v1/code/sessions/${preview.sessionId}/assets/`,
        );
        expect(servedHtml).toContain('import * as _YcwThreeNS from "');
        expect(servedHtml).toContain("window.THREE = THREE");

        // Extract asset key and verify getSessionAsset reads it from disk
        const match = servedHtml.match(
          new RegExp(
            `/api/v1/code/sessions/${preview.sessionId}/assets/([a-f0-9]+\\.[a-z0-9]+)`,
          ),
        );
        expect(match?.[1]).toBeTruthy();
        const asset = await sandbox.getSessionAsset(
          preview.sessionId,
          match![1]!,
        );
        expect(asset).not.toBeNull();
        expect(asset!.contentType).toContain("javascript");
        expect(asset!.bytes.byteLength).toBeGreaterThan(10_000);
      } finally {
        await sandbox.dispose();
      }
    });

    it("upgrades deprecated r150+ three.min.js scripts to ES module while preserving onclick globals and pointerdown focus", async () => {
      const requestedUrls: string[] = [];
      const sandbox = new CodeSandboxService({
        sessionsRootDir: path.join(tmpRoot, "sessions_upgrade"),
        cacheRootDir: path.join(tmpRoot, "cache_upgrade"),
        externalAssetFetcher: async (url) => {
          requestedUrls.push(url);
          return {
            bytes: Buffer.from("export class Scene {}", "utf8"),
            contentType: "application/javascript; charset=utf-8",
            finalUrl: url,
          };
        },
      });
      try {
        const html = `<!DOCTYPE html><html><head></head><body>
          <button onclick="rotateCamera()">Rotate</button>
          <script src="https://cdn.jsdelivr.net/npm/three@0.153.0/build/three.min.js"></script>
          <script>
            const scene = new THREE.Scene();
            function rotateCamera() { return scene; }
          </script>
        </body></html>`;

        const preview = await sandbox.createPreview("u1", "html", html);
        expect(requestedUrls).toEqual([
          "https://cdn.jsdelivr.net/npm/three@0.153.0/build/three.module.js",
        ]);
        const servedHtml = sandbox.getPreviewHtml(preview.previewId)!;
        expect(servedHtml).not.toContain("three.min.js");
        expect(servedHtml).toContain('import * as _YcwThreeNS from "');
        expect(servedHtml).toContain("window.THREE = THREE");
        expect(servedHtml).toContain("window.rotateCamera = rotateCamera");
        expect(servedHtml).toContain('addEventListener("pointerdown"');
        expect(servedHtml).toContain('type: "interaction"');
      } finally {
        await sandbox.dispose();
      }
    });

    it("binds THREE across mixed module/classic scripts, bare addon aliases without explicit three import, and legacy examples/js addons", async () => {
      const requestedUrls: string[] = [];
      const sandbox = new CodeSandboxService({
        sessionsRootDir: path.join(tmpRoot, "sessions_mixed_three"),
        cacheRootDir: path.join(tmpRoot, "cache_mixed_three"),
        externalAssetFetcher: async (url) => {
          requestedUrls.push(url);
          if (url.includes("OrbitControls")) {
            return {
              bytes: Buffer.from(
                'import { Controls } from "three"; export class OrbitControls extends Controls {}',
                "utf8",
              ),
              contentType: "application/javascript; charset=utf-8",
              finalUrl: url,
            };
          }
          return {
            bytes: Buffer.from(
              "export class Scene {} export class Controls {}",
              "utf8",
            ),
            contentType: "application/javascript; charset=utf-8",
            finalUrl: url,
          };
        },
      });

      try {
        // Case A: bare addon alias without explicit `import * as THREE from 'three'`
        const htmlA = `<!DOCTYPE html><html><head></head><body>
          <script type="module">
            import { OrbitControls } from "three/addons/OrbitControls";
            const s = new THREE.Scene();
            console.log(s, OrbitControls);
          </script>
        </body></html>`;
        const prevA = await sandbox.createPreview("u1", "html", htmlA);
        const servedA = sandbox.getPreviewHtml(prevA.previewId)!;
        expect(prevA.resolvedPackages.map((p) => p.name)).toEqual(
          expect.arrayContaining(["three/addons/OrbitControls", "three"]),
        );
        expect(servedA).toContain('"three":');
        expect(servedA).toContain("const THREE = Object.assign");
        expect(requestedUrls).toContain(
          "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js",
        );

        // Case B: module imports three + second classic <script> uses THREE
        const htmlB = `<!DOCTYPE html><html><head></head><body>
          <script type="module">
            import * as THREE from "three";
            console.log(THREE.Scene);
          </script>
          <script>
            const s2 = new THREE.Scene();
          </script>
        </body></html>`;
        const prevB = await sandbox.createPreview("u1", "html", htmlB);
        const servedB = sandbox.getPreviewHtml(prevB.previewId)!;
        expect(servedB).toContain("window.THREE = window.THREE || THREE");
        expect(servedB).toContain("const THREE = Object.assign");

        // Case C: legacy three@0.153.0/build/three.min.js + examples/js/controls/OrbitControls.js aligned to 0.170.0 ESM
        const htmlC = `<!DOCTYPE html><html><head></head><body>
          <script src="https://cdn.jsdelivr.net/npm/three@0.153.0/build/three.min.js"></script>
          <script src="https://cdn.jsdelivr.net/npm/three@0.153.0/examples/js/controls/OrbitControls.js"></script>
          <script>
            const c = new THREE.OrbitControls();
          </script>
        </body></html>`;
        const prevC = await sandbox.createPreview("u1", "html", htmlC);
        const servedC = sandbox.getPreviewHtml(prevC.previewId)!;
        expect(servedC).not.toContain("three.min.js");
        expect(servedC).toContain("Object.assign({}, _ThreeCore");
        expect(requestedUrls).toContain(
          "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
        );
      } finally {
        await sandbox.dispose();
      }
    });

    it("detects missing local user-created imports and resolves broad HTML library registry specifiers", () => {
      const sampleHtml = `<!DOCTYPE html><html><head>
        <link rel="stylesheet" href="./styles.css" />
        <script type="importmap">{ "imports": { "custom": "./local-lib.js", "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js" } }</script>
        <style>.hero { background: url('./bg.png'); }</style>
      </head><body>
        <img src="assets/logo.svg" />
        <img src="data:image/png;base64,AAA" />
        <script src="./app.js"></script>
        <script type="module">
          import { helper } from "../utils/helper.mjs";
          fetch("./data.json");
        </script>
      </body></html>`;

      const missing = detectMissingLocalImports(sampleHtml);
      const specs = missing.map((m) => m.specifier);
      expect(specs).toEqual(
        expect.arrayContaining([
          "./styles.css",
          "./local-lib.js",
          "./bg.png",
          "assets/logo.svg",
          "./app.js",
          "../utils/helper.mjs",
          "./data.json",
        ]),
      );
      expect(specs).not.toContain("data:image/png;base64,AAA");
      expect(specs.some((s) => s.includes("jsdelivr"))).toBe(false);

      expect(HTML_LIBRARY_REGISTRY.length).toBeGreaterThanOrEqual(20);
      expect(
        resolveBareSpecifierToCdnUrl("three/addons/controls/OrbitControls.js")
          ?.url,
      ).toContain("examples/jsm/controls/OrbitControls.js");
      expect(resolveBareSpecifierToCdnUrl("gsap")?.pkgName).toBe("gsap");
      expect(resolveBareSpecifierToCdnUrl("chart.js")?.pkgName).toBe(
        "chart.js",
      );
      expect(resolveBareSpecifierToCdnUrl("mermaid")?.pkgName).toBe("mermaid");
    });
  });

  describe("Session Auto-Expiration, HTTP Endpoints & Disk Cleanup", () => {
    it("automatically deletes idle compilation sessions and disk directories after TTL expires", async () => {
      const sessionsRoot = path.join(tmpRoot, "auto_clean_sessions");
      const sandbox = new CodeSandboxService({
        sessionsRootDir: sessionsRoot,
        cacheRootDir: path.join(tmpRoot, "cache"),
        sessionIdleTtlMs: 120,
        sweepIntervalMs: 40,
      });

      try {
        const sess = await sandbox.createOrTouchSession("u1", {
          scopeKey: "conv:ttl",
        });
        expect(sandbox.getActiveSessionCount()).toBe(1);
        const statBefore = await fs.stat(sess.dirPath);
        expect(statBefore.isDirectory()).toBe(true);

        // Wait past idle TTL + sweeper tick
        await new Promise((r) => setTimeout(r, 280));
        expect(sandbox.getActiveSessionCount()).toBe(0);
        expect(sandbox.expiredSessionsCleaned).toBeGreaterThanOrEqual(1);
        await expect(fs.stat(sess.dirPath)).rejects.toThrow();
      } finally {
        await sandbox.dispose();
      }
    });

    it("exposes session CRUD routes and serves CORS-enabled sandbox assets with traversal rejection", async () => {
      const createSessRes = await fetch(`${apiUrl}/api/v1/code/sessions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ scopeKey: "conv:http_test" }),
      });
      expect(createSessRes.status).toBe(200);
      const sessJson = (await createSessRes.json()) as any;
      expect(sessJson.sessionId).toMatch(/^[a-f0-9]{32}$/);

      const previewRes = await fetch(`${apiUrl}/api/v1/code/preview`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          language: "html",
          sessionId: sessJson.sessionId,
          code: '<script type="module">import * as THREE from "three"; console.log(THREE);</script>',
        }),
      });
      expect(previewRes.status).toBe(200);
      const previewJson = (await previewRes.json()) as any;
      expect(previewJson.sessionId).toBe(sessJson.sessionId);

      const htmlRes = await fetch(`${apiUrl}${previewJson.previewPath}`);
      const htmlText = await htmlRes.text();
      const assetMatch = htmlText.match(
        /\/api\/v1\/code\/sessions\/[a-f0-9]+\/assets\/([a-f0-9]+\.[a-z0-9]+)/,
      );
      if (assetMatch) {
        const assetRes = await fetch(`${apiUrl}${assetMatch[0]}`);
        expect(assetRes.status).toBe(200);
        expect(assetRes.headers.get("access-control-allow-origin")).toBe("*");
        expect(assetRes.headers.get("x-content-type-options")).toBe("nosniff");
      }

      // Path traversal must be rejected (401 unauthenticated / 404 authenticated)
      const traversalRes = await fetch(
        `${apiUrl}/api/v1/code/sessions/${sessJson.sessionId}/assets/..%2F..%2Fpackage.json`,
      );
      expect([401, 404]).toContain(traversalRes.status);

      const authTraversalRes = await fetch(
        `${apiUrl}/api/v1/code/sessions/${sessJson.sessionId}/assets/..%2F..%2Fpackage.json`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(authTraversalRes.status).toBe(404);

      const listRes = await fetch(`${apiUrl}/api/v1/code/sessions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as any;
      expect(listJson.sessions.length).toBe(1);

      // Heartbeat /touch extends active session TTL
      const touchRes = await fetch(
        `${apiUrl}/api/v1/code/sessions/${sessJson.sessionId}/touch`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        },
      );
      expect(touchRes.status).toBe(200);
      const touched = (await touchRes.json()) as any;
      expect(touched.sessionId).toBe(sessJson.sessionId);

      const delRes = await fetch(
        `${apiUrl}/api/v1/code/sessions/${sessJson.sessionId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      expect(delRes.status).toBe(200);

      const getAfterDel = await fetch(
        `${apiUrl}/api/v1/code/sessions/${sessJson.sessionId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(getAfterDel.status).toBe(404);
    });

    it("renders resolved package chips and Clear Session button in ChatCodeSandboxPane", async () => {
      (window as any).VITE_API_BASE_URL = apiUrl;
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.sessionToken = token;

      const wrapper = mount(ChatCodeSandboxPane, {
        props: {
          authenticated: true,
          conversationId: "conv_ui_pkg",
          artifact: {
            id: "art_py_pandas",
            index: 0,
            language: "python",
            rawLanguage: "python",
            title: "Pandas Demo",
            code: "import pandas as pd\nprint(pd.__name__)",
            lineCount: 2,
            byteLength: 38,
            isComplete: true,
            isRunnable: true,
            previewLanguage: null,
          },
        },
      });

      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 40));
        await nextTick();
        if (wrapper.find("#code-pane-reset-session-btn").exists()) break;
      }

      expect(wrapper.find("#code-pane-reset-session-btn").exists()).toBe(true);
      expect(wrapper.text()).toContain("Needs: pandas");

      await wrapper.find("#code-pane-reset-session-btn").trigger("click");
      await new Promise((r) => setTimeout(r, 80));
      await nextTick();

      const listRes = await fetch(`${apiUrl}/api/v1/code/sessions`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const listJson = (await listRes.json()) as any;
      expect(listJson.sessions.length).toBeGreaterThanOrEqual(1);
    });

    it("notifies user in ChatCodeSandboxPane when single-file HTML references missing local imports", async () => {
      (window as any).VITE_API_BASE_URL = apiUrl;
      const store = useAppStore();
      store.state.isAuthenticated = true;
      store.state.isGuest = false;
      store.state.sessionToken = token;

      const wrapper = mount(ChatCodeSandboxPane, {
        props: {
          authenticated: true,
          conversationId: "conv_ui_missing_imports",
          artifact: {
            id: "art_html_missing",
            index: 0,
            language: "html",
            rawLanguage: "html",
            title: "HTML With Missing Local Imports",
            code: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./theme.css"></head><body><script src="./custom-helper.js"></script><h1>Hi</h1></body></html>',
            lineCount: 1,
            byteLength: 148,
            isComplete: true,
            isRunnable: true,
            previewLanguage: "html",
          },
        },
      });

      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 40));
        await nextTick();
        if (wrapper.find("#code-pane-missing-imports").exists()) break;
      }

      const banner = wrapper.find("#code-pane-missing-imports");
      expect(banner.exists()).toBe(true);
      expect(banner.text()).toContain("./theme.css");
      expect(banner.text()).toContain("./custom-helper.js");
    });
  });
});
