import fs from "node:fs/promises";
import path from "node:path";
import type {
  CodeMissingLocalImport,
  CodePackageInfo,
  CodePreviewLanguage,
} from "@vrm/platform-contracts";
import {
  defaultSafeExternalFetch,
  isThreeCdnUrl,
  makeAssetKey,
  MAX_ESM_DEPTH,
  MAX_ESM_DEPENDENCY_FILES,
  MAX_SESSION_WEB_ASSETS_BYTES,
  resolveLocalThreeSubpath,
  validateExternalAssetUrl,
  WEB_ASSET_FETCH_TIMEOUT_MS,
  WebAssetDiskCache,
  type ExternalAssetFetcher,
  type SessionAssetRecord,
} from "./asset-cache.js";
import {
  HTML_LIBRARY_REGISTRY,
  inferPkgNameFromUrl,
  normalizeThreeAddonSubpath,
  resolveBareSpecifierToCdnUrl,
} from "./library-registry.js";
import { detectMissingLocalImports } from "./local-import-detector.js";

export const SANDBOX_CONSOLE_BRIDGE_SCRIPT = `<script>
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
      window.parent.postMessage({ source: "ycw-code-sandbox", type: "console", level: level, text: parts.join(" ").slice(0, 2000) }, "*");
    } catch(_) {}
  }
  var lastInteractionPing = 0;
  function pingInteraction(){
    var now = Date.now();
    if (now - lastInteractionPing < 25000) return;
    lastInteractionPing = now;
    try {
      window.parent.postMessage({ source: "ycw-code-sandbox", type: "interaction" }, "*");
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
    if (e && e.target && e.target !== window) {
      var tag = (e.target.tagName || "RESOURCE").toLowerCase();
      var src = e.target.src || e.target.href || "";
      if (src) emit("error", ["Failed to load <" + tag + ">:", src]);
      return;
    }
    emit("error", [e && e.message ? e.message : "Script error"]);
  }, true);
  window.addEventListener("unhandledrejection", function(e){
    emit("error", ["Unhandled rejection:", e ? e.reason : "unknown"]);
  });
  window.addEventListener("pointerdown", function(){
    pingInteraction();
    try {
      var ae = document.activeElement;
      if (!ae || ae === document.body || ae === document.documentElement) window.focus();
    } catch(_) {}
  }, { passive: true });
  window.addEventListener("keydown", pingInteraction, { passive: true });
  window.addEventListener("wheel", pingInteraction, { passive: true });
})();
</script>`;

/**
 * Wraps user/agent HTML, SVG, or JavaScript in an isolated preview document
 * with a lightweight postMessage console + interaction bridge.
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

function upgradeDeprecatedThreeUmdUrl(url: string): string | null {
  if (!/\/build\/three(?:\.min)?\.js(?:\?.*)?$/i.test(url)) {
    return null;
  }
  const versionMatch = url.match(/three@([0-9]+(?:\.[0-9]+){0,2})/i);
  if (versionMatch && versionMatch[1]) {
    const majorMinor = versionMatch[1].split(".");
    const minor = parseInt(majorMinor[1] || "0", 10);
    if (minor >= 150) {
      return url.replace(
        /\/build\/three(?:\.min)?\.js(?:\?.*)?$/i,
        "/build/three.module.js",
      );
    }
    return null;
  }
  if (/\/three\/build\/three(?:\.min)?\.js/i.test(url)) {
    return url.replace(
      /\/build\/three(?:\.min)?\.js(?:\?.*)?$/i,
      "/build/three.module.js",
    );
  }
  return null;
}

function collectModuleSpecifiers(html: string): string[] {
  const specs = new Set<string>();
  const moduleBlockRe =
    /<script\b[^>]*\btype\s*=\s*(['"])module\1[^>]*>([\s\S]*?)<\/script>/gi;
  const specRe =
    /(?:\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?|\bimport\s*\(\s*)(['"])([^'"]+)\1/g;
  for (const m of html.matchAll(moduleBlockRe)) {
    const body = m[2] || "";
    for (const sm of body.matchAll(specRe)) {
      if (sm[2]) specs.add(sm[2]);
    }
  }
  return Array.from(specs);
}

function injectIntoHeadOrTop(html: string, snippet: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n${snippet}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html([^>]*)>/i, `<html$1><head>${snippet}</head>`);
  }
  return `${snippet}\n${html}`;
}

function injectBeforeFirstScriptOrHead(html: string, snippet: string): string {
  if (/<script\b/i.test(html)) {
    return html.replace(/<script\b/i, `${snippet}\n<script`);
  }
  return injectIntoHeadOrTop(html, snippet);
}

function upgradeInlineThreeScriptsToModule(
  html: string,
  threeModuleLocalUrl: string,
): string {
  // 1. Upgrade classic inline <script> blocks referencing THREE to <script type="module">
  let updated = html.replace(
    /<script(?![^>]*\bsrc\s*=)(?![^>]*\btype\s*=)([^>]*)>([\s\S]*?)<\/script>/gi,
    (full, attrs: string, body: string) => {
      if (!/\bTHREE\b/.test(body)) return full;
      const topFnNames = new Set<string>();
      for (const m of body.matchAll(
        /(?:^|[\n;])[ \t]*(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g,
      )) {
        if (m[1]) topFnNames.add(m[1]);
      }
      const exportsSuffix =
        topFnNames.size > 0
          ? `\n${Array.from(topFnNames)
              .map(
                (fn) =>
                  `if (typeof ${fn} === "function") window.${fn} = ${fn};`,
              )
              .join("\n")}`
          : "";
      return `<script type="module"${attrs}>\nimport * as _YcwThreeNS from "${threeModuleLocalUrl}";\nconst THREE = Object.assign({}, _YcwThreeNS, window.THREE || {});\nwindow.THREE = THREE;\n${body}${exportsSuffix}\n</script>`;
    },
  );

  // 2. Ensure <script type="module"> blocks referencing THREE without importing/declaring it still get THREE
  updated = updated.replace(
    /<script\b([^>]*\btype\s*=\s*(['"])module\2[^>]*)>([\s\S]*?)<\/script>/gi,
    (full, attrs: string, _q: string, body: string) => {
      if (!/\bTHREE\b/.test(body)) return full;
      const alreadyBound =
        /\b(?:import\s+[^;]*?\bTHREE\b|(?:const|let|var|function|class)\s+THREE\b)/.test(
          body,
        );
      if (alreadyBound) {
        if (!/\bwindow\.THREE\s*=/.test(body)) {
          return `<script${attrs}>\n${body}\nwindow.THREE = window.THREE || THREE;\n</script>`;
        }
        return full;
      }
      return `<script${attrs}>\nimport * as _YcwThreeNS from "${threeModuleLocalUrl}";\nconst THREE = Object.assign({}, _YcwThreeNS, window.THREE || {});\nwindow.THREE = THREE;\n${body}\n</script>`;
    },
  );

  return updated;
}

function mergeOrInjectImportMap(
  html: string,
  newEntries: Record<string, string>,
): string {
  const existingRe =
    /<script\b[^>]*\btype\s*=\s*(['"])importmap\1[^>]*>([\s\S]*?)<\/script>/i;
  const match = html.match(existingRe);
  if (match && match[2] !== undefined) {
    try {
      const parsed = JSON.parse(match[2]) as {
        imports?: Record<string, string>;
      };
      const merged = {
        ...parsed,
        imports: { ...(parsed.imports || {}), ...newEntries },
      };
      return html.replace(
        match[0],
        `<script type="importmap">\n${JSON.stringify(merged, null, 2)}\n</script>`,
      );
    } catch {
      // Fall through to injecting a fresh importmap
    }
  }
  const mapScript = `<script type="importmap">\n${JSON.stringify({ imports: newEntries }, null, 2)}\n</script>`;
  return injectIntoHeadOrTop(html, mapScript);
}

export interface ResolveHtmlAssetsOptions {
  sessionId: string;
  sessionWebAssetsDir: string;
  existingAssets: Map<string, SessionAssetRecord>;
  cache: WebAssetDiskCache;
  fetcher?: ExternalAssetFetcher;
  signal?: AbortSignal;
}

export interface ResolveHtmlAssetsResult {
  html: string;
  resolvedPackages: CodePackageInfo[];
  missingLocalFiles: CodeMissingLocalImport[];
  warnings: string[];
  totalBytes: number;
}

/**
 * Single-file HTML compiler pipeline:
 * 1. Detects missing local user-created imports (`./app.js`, `./style.css`, etc.)
 * 2. Downloads, caches to disk (0 MB idle RAM), and rewrites CDN scripts/styles
 * 3. Upgrades deprecated classic Three.js scripts (r150+) to ES modules
 * 4. Resolves `<script type="importmap">`, ES module URLs, bare specifiers, and implicit globals
 */
export async function resolveAndRewriteHtmlAssets(
  rawHtml: string,
  options: ResolveHtmlAssetsOptions,
): Promise<ResolveHtmlAssetsResult> {
  const fetcher = options.fetcher || defaultSafeExternalFetch;
  const resolvedPackages: CodePackageInfo[] = [];
  const warnings: string[] = [];
  const missingLocalFiles = detectMissingLocalImports(rawHtml);
  const urlToAssetPath = new Map<string, string>();
  let totalSessionBytes = 0;
  for (const existing of options.existingAssets.values()) {
    totalSessionBytes += existing.sizeBytes;
  }

  await fs.mkdir(options.sessionWebAssetsDir, { recursive: true });
  let esmFilesFetched = 0;

  const storeBytesInSession = async (
    sourceId: string,
    bytes: Buffer,
    contentType: string,
    pkgName: string,
    sourceKind: "cdn" | "local",
    status: "cached" | "installed",
  ): Promise<string> => {
    const already = urlToAssetPath.get(sourceId);
    if (already) return already;

    if (totalSessionBytes + bytes.byteLength > MAX_SESSION_WEB_ASSETS_BYTES) {
      throw new Error(
        `Session web asset budget exceeded (${MAX_SESSION_WEB_ASSETS_BYTES} bytes)`,
      );
    }

    const assetKey = makeAssetKey(sourceId, sourceId);
    const filePath = path.join(options.sessionWebAssetsDir, assetKey);
    await fs.writeFile(filePath, bytes);
    options.existingAssets.set(assetKey, {
      assetKey,
      filePath,
      contentType,
      sizeBytes: bytes.byteLength,
      sourceUrl: sourceId,
    });
    totalSessionBytes += bytes.byteLength;

    const localPath = `/api/v1/code/sessions/${options.sessionId}/assets/${assetKey}`;
    urlToAssetPath.set(sourceId, localPath);
    resolvedPackages.push({
      name: pkgName,
      source: sourceKind,
      status,
      sizeBytes: bytes.byteLength,
    });
    return localPath;
  };

  const resolveExternalOrLocalModule = async (
    targetUrl: string,
    pkgNameHint: string,
    depth: number,
  ): Promise<{ localPath: string; isLocalEsmFallback: boolean }> => {
    const existing = urlToAssetPath.get(targetUrl);
    if (existing) {
      return { localPath: existing, isLocalEsmFallback: false };
    }

    let bytes: Buffer | null = null;
    let contentType = "application/javascript; charset=utf-8";
    let finalUrl = targetUrl;
    let sourceKind: "cdn" | "local" = "cdn";
    let status: "cached" | "installed" = "installed";
    let isLocalEsmFallback = false;

    const cached = await options.cache.get(targetUrl);
    if (cached) {
      bytes = cached.bytes;
      contentType = cached.contentType;
      finalUrl = cached.finalUrl;
      status = "cached";
    } else {
      const validated = validateExternalAssetUrl(targetUrl);
      if (!validated) {
        throw new Error(`Rejected unsafe external URL: ${targetUrl}`);
      }
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        WEB_ASSET_FETCH_TIMEOUT_MS,
      );
      const onParentAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onParentAbort, { once: true });
      try {
        const fetched = await fetcher(validated.toString(), controller.signal);
        bytes = fetched.bytes;
        contentType = fetched.contentType;
        finalUrl = fetched.finalUrl;
        await options.cache.put(targetUrl, fetched);
      } catch (err: any) {
        if (isThreeCdnUrl(targetUrl)) {
          const localThree = await resolveLocalThreeSubpath(validated.pathname);
          if (localThree) {
            bytes = localThree.bytes;
            contentType = localThree.contentType;
            finalUrl = localThree.virtualPath;
            sourceKind = "local";
            status = "cached";
            isLocalEsmFallback = !targetUrl.includes("module");
          }
        }
        if (!bytes) {
          throw err;
        }
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onParentAbort);
      }
    }

    if (
      bytes &&
      contentType.includes("javascript") &&
      depth < MAX_ESM_DEPTH &&
      esmFilesFetched < MAX_ESM_DEPENDENCY_FILES
    ) {
      let jsText = bytes.toString("utf8");
      const esmImportRe =
        /(\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?|\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+|\/[^'"]+|https:\/\/[^'"]+)\2/g;
      const matches = Array.from(jsText.matchAll(esmImportRe));
      if (matches.length > 0) {
        for (const m of matches) {
          const specifier = m[3];
          if (!specifier) continue;
          if (esmFilesFetched >= MAX_ESM_DEPENDENCY_FILES) break;
          let childTarget: string | null = null;
          if (finalUrl.startsWith("local-three://")) {
            const baseSub = finalUrl.slice("local-three://".length);
            const joined = path.posix.normalize(
              path.posix.join(path.posix.dirname(baseSub), specifier),
            );
            const localChild = await resolveLocalThreeSubpath(joined);
            if (localChild) {
              esmFilesFetched += 1;
              const childPath = await storeBytesInSession(
                localChild.virtualPath,
                localChild.bytes,
                localChild.contentType,
                `${pkgNameHint} (${path.posix.basename(joined)})`,
                "local",
                "cached",
              );
              jsText = jsText
                .split(m[0])
                .join(`${m[1]}${m[2]}${childPath}${m[2]}`);
              continue;
            }
          } else {
            try {
              childTarget = new URL(specifier, finalUrl).toString();
            } catch {
              childTarget = null;
            }
          }
          if (childTarget && validateExternalAssetUrl(childTarget)) {
            esmFilesFetched += 1;
            try {
              const childRes = await resolveExternalOrLocalModule(
                childTarget,
                `${pkgNameHint} dep`,
                depth + 1,
              );
              jsText = jsText
                .split(m[0])
                .join(`${m[1]}${m[2]}${childRes.localPath}${m[2]}`);
            } catch (childErr: any) {
              warnings.push(
                `Failed sub-dependency ${childTarget}: ${childErr?.message || "fetch failed"}`,
              );
            }
          }
        }
        bytes = Buffer.from(jsText, "utf8");
      }
    }

    const localPath = await storeBytesInSession(
      targetUrl,
      bytes,
      contentType,
      pkgNameHint,
      sourceKind,
      status,
    );
    return { localPath, isLocalEsmFallback };
  };

  let html = rawHtml;
  const classicScriptsNeedingGlobalThree: string[] = [];
  const upgradedThreeAddonModules: Array<{ tag: string; localPath: string }> =
    [];
  let resolvedThreeModuleUrl: string | null = null;

  const hasUpgradedLegacyThreeAddon = /three[^/]*\/examples\/js\//i.test(html);

  // Pass 1: External <script src="https://...">
  const scriptSrcRe =
    /<script\b([^>]*?)\bsrc\s*=\s*(['"])(https?:\/\/[^'"]+)\2([^>]*)>/gi;
  for (const m of Array.from(html.matchAll(scriptSrcRe))) {
    const fullTag = m[0];
    const url = m[3]!;
    const pkgHint = inferPkgNameFromUrl(url);
    const isCoreThreeUrl =
      /\/build\/three(?:\.min|\.module)?\.js(?:$|\?)/i.test(url) ||
      /\/three(?:\.min)?\.js(?:$|\?)/i.test(url);
    const isLegacyThreeAddonUrl =
      /three[^/]*\/examples\/js\//i.test(url) && isThreeCdnUrl(url);
    const upgradedCore = upgradeDeprecatedThreeUmdUrl(url);
    const upgradedEsmUrl =
      isCoreThreeUrl && hasUpgradedLegacyThreeAddon && upgradedCore
        ? "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"
        : upgradedCore
          ? upgradedCore
          : isLegacyThreeAddonUrl
            ? `https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/${url.split(/\/examples\/js\//i)[1]}`
            : null;
    const effectiveUrl = upgradedEsmUrl || url;
    try {
      const resolved = await resolveExternalOrLocalModule(
        effectiveUrl,
        pkgHint,
        0,
      );
      if (
        isCoreThreeUrl &&
        (resolved.isLocalEsmFallback ||
          upgradedEsmUrl ||
          /three\.module\.js/i.test(effectiveUrl))
      ) {
        resolvedThreeModuleUrl = resolved.localPath;
      }
      if (isCoreThreeUrl && (resolved.isLocalEsmFallback || upgradedEsmUrl)) {
        classicScriptsNeedingGlobalThree.push(resolved.localPath);
        html = html.replace(
          fullTag,
          `<!-- upgraded ${pkgHint} to ES module -->`,
        );
      } else if (
        !isCoreThreeUrl &&
        (resolved.isLocalEsmFallback || isLegacyThreeAddonUrl)
      ) {
        upgradedThreeAddonModules.push({
          tag: fullTag,
          localPath: resolved.localPath,
        });
      } else {
        const cleanedTag = fullTag
          .replace(url, resolved.localPath)
          .replace(/\s+integrity\s*=\s*(['"])[^'"]*\1/gi, "")
          .replace(/\s+crossorigin(?:\s*=\s*(['"])[^'"]*\1)?/gi, "");
        html = html.replace(fullTag, cleanedTag);
      }
    } catch (err: any) {
      warnings.push(`Could not load script ${url}: ${err?.message || "error"}`);
      resolvedPackages.push({
        name: pkgHint,
        source: "cdn",
        status: "failed",
        detail: err?.message || "Failed to fetch external script",
      });
    }
  }

  // Pass 2: External <link rel="stylesheet" href="https://...">
  const linkHrefRe =
    /<link\b([^>]*?)\bhref\s*=\s*(['"])(https?:\/\/[^'"]+)\2([^>]*)>/gi;
  for (const m of Array.from(html.matchAll(linkHrefRe))) {
    const fullTag = m[0];
    if (!/\brel\s*=\s*(['"])stylesheet\1/i.test(fullTag)) continue;
    const url = m[3]!;
    const pkgHint = inferPkgNameFromUrl(url);
    try {
      const resolved = await resolveExternalOrLocalModule(url, pkgHint, 0);
      const cleanedTag = fullTag
        .replace(url, resolved.localPath)
        .replace(/\s+integrity\s*=\s*(['"])[^'"]*\1/gi, "")
        .replace(/\s+crossorigin(?:\s*=\s*(['"])[^'"]*\1)?/gi, "");
      html = html.replace(fullTag, cleanedTag);
    } catch (err: any) {
      warnings.push(
        `Could not load stylesheet ${url}: ${err?.message || "error"}`,
      );
      resolvedPackages.push({
        name: pkgHint,
        source: "cdn",
        status: "failed",
        detail: err?.message || "Failed to fetch external stylesheet",
      });
    }
  }

  // Pass 3: <script type="importmap">
  const importMapRe =
    /<script\b[^>]*\btype\s*=\s*(['"])importmap\1[^>]*>([\s\S]*?)<\/script>/gi;
  const importedSpecifiers = collectModuleSpecifiers(html);
  let hasImportMap = false;
  const resolvedImportMapEntries: Record<string, string> = {};

  for (const m of Array.from(html.matchAll(importMapRe))) {
    hasImportMap = true;
    const fullTag = m[0];
    const jsonBody = m[2] || "{}";
    try {
      const parsed = JSON.parse(jsonBody) as {
        imports?: Record<string, string>;
      };
      if (parsed.imports && typeof parsed.imports === "object") {
        const nextImports: Record<string, string> = {};
        for (const [specKey, targetVal] of Object.entries(parsed.imports)) {
          if (typeof targetVal !== "string") continue;
          if (specKey.endsWith("/") && targetVal.endsWith("/")) {
            for (const usedSpec of importedSpecifiers) {
              if (usedSpec.startsWith(specKey)) {
                const rawSub = usedSpec.slice(specKey.length);
                const sub = specKey.startsWith("three/")
                  ? normalizeThreeAddonSubpath(rawSub)
                  : rawSub;
                const concreteUrl = `${targetVal}${sub}`;
                try {
                  const res = await resolveExternalOrLocalModule(
                    concreteUrl,
                    usedSpec,
                    0,
                  );
                  nextImports[usedSpec] = res.localPath;
                  resolvedImportMapEntries[usedSpec] = res.localPath;
                } catch (err: any) {
                  warnings.push(
                    `Failed importmap subpath ${usedSpec}: ${err?.message || "error"}`,
                  );
                }
              }
            }
          } else if (validateExternalAssetUrl(targetVal)) {
            try {
              const res = await resolveExternalOrLocalModule(
                targetVal,
                specKey,
                0,
              );
              nextImports[specKey] = res.localPath;
              resolvedImportMapEntries[specKey] = res.localPath;
              if (specKey === "three") {
                resolvedThreeModuleUrl = res.localPath;
              }
            } catch (err: any) {
              warnings.push(
                `Failed importmap entry ${specKey}: ${err?.message || "error"}`,
              );
            }
          } else {
            nextImports[specKey] = targetVal;
          }
        }
        const replacement = `<script type="importmap">\n${JSON.stringify({ ...parsed, imports: nextImports }, null, 2)}\n</script>`;
        html = html.replace(fullTag, replacement);
      }
    } catch {
      warnings.push("Invalid JSON in <script type='importmap'>");
    }
  }

  // Pass 4: <script type="module"> URL & bare specifiers
  const moduleBlockRe =
    /<script\b[^>]*\btype\s*=\s*(['"])module\1[^>]*>([\s\S]*?)<\/script>/gi;
  const bareImportsToMap = new Map<string, string>();

  for (const m of Array.from(html.matchAll(moduleBlockRe))) {
    let body = m[2] || "";
    const specRe =
      /(\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?|\bimport\s*\(\s*)(['"])([^'"]+)\2/g;
    for (const sm of Array.from(body.matchAll(specRe))) {
      const spec = sm[3]!;
      if (spec.startsWith("/api/v1/code/sessions/")) continue;
      if (validateExternalAssetUrl(spec)) {
        try {
          const res = await resolveExternalOrLocalModule(
            spec,
            inferPkgNameFromUrl(spec),
            0,
          );
          body = body
            .split(sm[0])
            .join(`${sm[1]}${sm[2]}${res.localPath}${sm[2]}`);
          if (
            /\/three(?:\.module)?\.js(?:$|\?)/i.test(spec) ||
            /^https:\/\/esm\.sh\/three(?:@|$)/i.test(spec)
          ) {
            resolvedThreeModuleUrl = res.localPath;
          }
        } catch (err: any) {
          warnings.push(
            `Failed module import ${spec}: ${err?.message || "error"}`,
          );
        }
      } else if (
        !spec.startsWith(".") &&
        !spec.startsWith("/") &&
        !resolvedImportMapEntries[spec]
      ) {
        const mapped = await resolveBareModule(
          spec,
          resolveExternalOrLocalModule,
          storeBytesInSession,
          options.existingAssets,
        );
        if (mapped) {
          bareImportsToMap.set(spec, mapped);
          if (spec === "three") {
            resolvedThreeModuleUrl = mapped;
          } else if (
            spec.startsWith("three/") &&
            !resolvedImportMapEntries["three"] &&
            !bareImportsToMap.has("three")
          ) {
            // Addons like `three/addons/controls/OrbitControls.js` internally `import ... from "three"`
            const coreMapped = await resolveBareModule(
              "three",
              resolveExternalOrLocalModule,
              storeBytesInSession,
              options.existingAssets,
            );
            if (coreMapped) {
              bareImportsToMap.set("three", coreMapped);
              resolvedThreeModuleUrl = resolvedThreeModuleUrl || coreMapped;
            }
          }
        }
      }
    }
    html = html.replace(m[0], m[0].replace(m[2]!, body));
  }

  if (bareImportsToMap.size > 0) {
    const mapEntries = Object.fromEntries(bareImportsToMap.entries());
    html = mergeOrInjectImportMap(html, mapEntries);
  }

  // Pass 5: Ensure inline classic/module scripts referencing THREE have access even when loaded via ESM/importmap
  const effectiveThreeModuleUrl =
    classicScriptsNeedingGlobalThree[0] || resolvedThreeModuleUrl;
  if (upgradedThreeAddonModules.length > 0) {
    for (const addon of upgradedThreeAddonModules) {
      const threeBind = effectiveThreeModuleUrl
        ? `import * as _ThreeCore from "${effectiveThreeModuleUrl}";\n`
        : "";
      const threeBase = effectiveThreeModuleUrl
        ? "_ThreeCore"
        : "(window.THREE || {})";
      html = html.replace(
        addon.tag,
        `<script type="module">\n${threeBind}import * as _AddonMod from "${addon.localPath}";\nwindow.THREE = Object.assign({}, ${threeBase}, window.THREE || {}, _AddonMod);\n</script>`,
      );
    }
    if (effectiveThreeModuleUrl) {
      html = mergeOrInjectImportMap(html, { three: effectiveThreeModuleUrl });
    }
  }
  if (effectiveThreeModuleUrl) {
    html = upgradeInlineThreeScriptsToModule(html, effectiveThreeModuleUrl);
  } else {
    for (const desc of HTML_LIBRARY_REGISTRY) {
      if (!desc.globalPattern || !desc.umdUrl) continue;
      const alreadyHasLib =
        new RegExp(`\\b${desc.name.replace(".", "\\.")}\\b`, "i").test(
          Array.from(urlToAssetPath.keys()).join(" "),
        ) ||
        hasImportMap ||
        resolvedPackages.some((p) => p.name.startsWith(desc.name));
      if (!alreadyHasLib && desc.globalPattern.test(html)) {
        try {
          const res = await resolveExternalOrLocalModule(
            desc.umdUrl,
            desc.name,
            0,
          );
          if (res.isLocalEsmFallback && desc.name === "three") {
            html = upgradeInlineThreeScriptsToModule(html, res.localPath);
          } else {
            html = injectBeforeFirstScriptOrHead(
              html,
              `<script src="${res.localPath}"></script>`,
            );
          }
          if (desc.cssUrl) {
            const cssRes = await resolveExternalOrLocalModule(
              desc.cssUrl,
              `${desc.name}.css`,
              0,
            ).catch(() => null);
            if (cssRes) {
              html = injectIntoHeadOrTop(
                html,
                `<link rel="stylesheet" href="${cssRes.localPath}" />`,
              );
            }
          }
        } catch {
          if (desc.name === "three") {
            const localThree = await resolveLocalThreeSubpath(
              "build/three.module.js",
            );
            if (localThree) {
              const localUrl = await storeBytesInSession(
                localThree.virtualPath,
                localThree.bytes,
                localThree.contentType,
                "three",
                "local",
                "cached",
              );
              const core = await resolveLocalThreeSubpath(
                "build/three.core.js",
              );
              if (core) {
                const coreUrl = await storeBytesInSession(
                  core.virtualPath,
                  core.bytes,
                  core.contentType,
                  "three (three.core.js)",
                  "local",
                  "cached",
                );
                const assetKey = localUrl.split("/").pop()!;
                const rec = options.existingAssets.get(assetKey);
                if (rec) {
                  const patched = (
                    await fs.readFile(rec.filePath, "utf8")
                  ).replace(/(['"])\.\/three\.core\.js\1/g, `$1${coreUrl}$1`);
                  await fs.writeFile(rec.filePath, patched, "utf8");
                }
              }
              html = upgradeInlineThreeScriptsToModule(html, localUrl);
            }
          }
        }
      }
    }
  }

  return {
    html,
    resolvedPackages,
    missingLocalFiles,
    warnings,
    totalBytes: totalSessionBytes,
  };
}

async function resolveBareModule(
  specifier: string,
  resolveExternal: (
    url: string,
    pkgHint: string,
    depth: number,
  ) => Promise<{ localPath: string; isLocalEsmFallback: boolean }>,
  storeBytesInSession: (
    sourceId: string,
    bytes: Buffer,
    contentType: string,
    pkgName: string,
    sourceKind: "cdn" | "local",
    status: "cached" | "installed",
  ) => Promise<string>,
  existingAssets: Map<string, SessionAssetRecord>,
): Promise<string | null> {
  const resolvedSpec = resolveBareSpecifierToCdnUrl(specifier);
  if (!resolvedSpec) return null;
  try {
    const res = await resolveExternal(
      resolvedSpec.url,
      resolvedSpec.pkgName,
      0,
    );
    return res.localPath;
  } catch {
    if (specifier === "three" || specifier.startsWith("three/")) {
      const local = await resolveLocalThreeSubpath(specifier);
      if (local) {
        let jsText = local.bytes.toString("utf8");
        if (/(['"])\.\/three\.core\.js\1/.test(jsText)) {
          const core = await resolveLocalThreeSubpath("build/three.core.js");
          if (core) {
            const coreUrl = await storeBytesInSession(
              core.virtualPath,
              core.bytes,
              core.contentType,
              "three (three.core.js)",
              "local",
              "cached",
            );
            jsText = jsText.replace(
              /(['"])\.\/three\.core\.js\1/g,
              `$1${coreUrl}$1`,
            );
          }
        }
        const savedUrl = await storeBytesInSession(
          local.virtualPath,
          Buffer.from(jsText, "utf8"),
          local.contentType,
          specifier,
          "local",
          "cached",
        );
        void existingAssets;
        return savedUrl;
      }
    }
    return null;
  }
}
