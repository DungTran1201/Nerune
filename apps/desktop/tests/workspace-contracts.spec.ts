import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import { APP_METADATA, DEFAULT_SETTINGS } from "@vrm/shared";
import { detectPlatform, createWebFallbackAPI } from "@vrm/app-core";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../..");

function collectJsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(full);
    }
  }
  return results;
}

describe("Workspace Contracts and Architecture Integrity", () => {
  it("defines valid application metadata and defaults", () => {
    expect(APP_METADATA.name).toBe("YourCustomWaifu — Desktop AI Companion");
    expect(APP_METADATA.shortName).toBe("YourCustomWaifu");
    expect(APP_METADATA.license).toBe("MIT");
    expect(DEFAULT_SETTINGS.theme).toBe("light");
  });

  it("detects Web platform when window.desktopAPI is not injected", () => {
    expect(detectPlatform()).toBe("web");
  });

  it("generates compliant fallback diagnostics in browser environment", async () => {
    const fallbackAPI = createWebFallbackAPI();
    const diagnostics = await fallbackAPI.getDiagnostics();

    expect(diagnostics.platform).toBe("web");
    expect(diagnostics.appVersion).toBe(APP_METADATA.version);
    expect(diagnostics.capabilities.desktopIntegration).toBe(false);
    expect(diagnostics.capabilities.fileSystemAccess).toBe(false);

    const ping = await fallbackAPI.ping();
    expect(ping).toBe("pong:web-fallback");
  });

  it("OPS-001: loads compiled ESM packages in native Node without Vite bundler and verifies zero extensionless relative imports", () => {
    const contractsDist = path.join(
      REPO_ROOT,
      "packages/platform-contracts/dist/index.js",
    );
    const sharedDist = path.join(REPO_ROOT, "packages/shared/dist/index.js");

    expect(fs.existsSync(contractsDist)).toBe(true);
    expect(fs.existsSync(sharedDist)).toBe(true);

    // 1. Static check across all compiled ESM .js files (`packages/*/dist` and `dist-electron`)
    const scanRoots = [
      path.join(REPO_ROOT, "packages/platform-contracts/dist"),
      path.join(REPO_ROOT, "packages/shared/dist"),
      path.join(REPO_ROOT, "apps/desktop/dist-electron"),
    ];
    const relImportRegex =
      /(?:import|export)\s+(?:[^;\n]*?\s+from\s+)?["'](\.\.?\/[^"']+)["']|import\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g;
    const unresolved: string[] = [];

    for (const root of scanRoots) {
      for (const jsFile of collectJsFiles(root)) {
        const content = fs.readFileSync(jsFile, "utf8");
        let match: RegExpExecArray | null;
        while ((match = relImportRegex.exec(content)) !== null) {
          const spec = match[1] || match[2];
          if (!spec) continue;
          const resolvedTarget = path.resolve(path.dirname(jsFile), spec);
          if (!fs.existsSync(resolvedTarget)) {
            unresolved.push(`${path.relative(REPO_ROOT, jsFile)} -> ${spec}`);
          }
        }
      }
    }
    expect(unresolved).toEqual([]);

    // 2. Real native Node ESM subprocess import check (strict `node:internal/modules/esm/resolve`)
    const contractsUrl = pathToFileURL(contractsDist).href;
    const sharedUrl = pathToFileURL(sharedDist).href;
    const serverDist = path.join(
      REPO_ROOT,
      "apps/desktop/dist-electron/server/server.js",
    );
    const serverCheckSnippet = fs.existsSync(serverDist)
      ? `await import(${JSON.stringify(pathToFileURL(serverDist).href)});`
      : "";

    const script = `
      const c = await import(${JSON.stringify(contractsUrl)});
      const s = await import(${JSON.stringify(sharedUrl)});
      if (!c.IPC_CHANNELS || !s.APP_METADATA) process.exit(2);
      ${serverCheckSnippet}
      console.log("ESM_OK");
    `;

    const stdout = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { encoding: "utf8", timeout: 10000 },
    );
    expect(stdout.trim()).toBe("ESM_OK");
  });
});
