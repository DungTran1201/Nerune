import type {
  CodeMissingLocalImport,
  CodeMissingLocalImportKind,
} from "@vrm/platform-contracts";

function isLocalRelativePath(raw: string): boolean {
  const val = raw.trim();
  if (!val) return false;
  if (
    val.startsWith("http://") ||
    val.startsWith("https://") ||
    val.startsWith("//") ||
    val.startsWith("data:") ||
    val.startsWith("blob:") ||
    val.startsWith("javascript:") ||
    val.startsWith("mailto:") ||
    val.startsWith("#") ||
    val.startsWith("/api/v1/code/sessions/")
  ) {
    return false;
  }
  return true;
}

function buildSuggestion(
  specifier: string,
  kind: CodeMissingLocalImportKind,
): string {
  switch (kind) {
    case "script":
    case "module":
      return `Local file "${specifier}" is not bundled. Inline its JavaScript directly inside a <script> tag in this single HTML file.`;
    case "stylesheet":
      return `Local stylesheet "${specifier}" is not bundled. Inline its CSS inside a <style> tag in this single HTML file.`;
    case "style-asset":
      return `Local CSS reference "${specifier}" is missing. Replace with a data URI or HTTPS asset URL.`;
    case "asset":
      return `Local asset "${specifier}" cannot be loaded from disk in single-file mode. Embed it as a data:/blob: URI or use a public HTTPS URL.`;
  }
}

/**
 * Scans single-file HTML source for local/relative user-created imports
 * (`./app.js`, `./styles.css`, `./helper.mjs`, `./texture.png`, `fetch('./data.json')`, etc.)
 * so the compiler can notify the user clearly without failing silently.
 */
export function detectMissingLocalImports(
  html: string,
): CodeMissingLocalImport[] {
  const found = new Map<string, CodeMissingLocalImport>();

  const record = (specifier: string, kind: CodeMissingLocalImportKind) => {
    const clean = specifier.trim();
    if (!isLocalRelativePath(clean)) return;
    const key = `${kind}::${clean}`;
    if (!found.has(key)) {
      found.set(key, {
        specifier: clean,
        kind,
        suggestion: buildSuggestion(clean, kind),
      });
    }
  };

  const scriptSrcRe = /<script\b[^>]*\bsrc\s*=\s*(['"])([^'"]+)\1/gi;
  for (const m of html.matchAll(scriptSrcRe)) {
    const isMod = /\btype\s*=\s*(['"])module\1/i.test(m[0]);
    record(m[2]!, isMod ? "module" : "script");
  }

  const linkRe = /<link\b[^>]*\bhref\s*=\s*(['"])([^'"]+)\1[^>]*>/gi;
  for (const m of html.matchAll(linkRe)) {
    if (/\brel\s*=\s*(['"])stylesheet\1/i.test(m[0])) {
      record(m[2]!, "stylesheet");
    }
  }

  const mediaSrcRe =
    /<(?:img|video|audio|source|embed)\b[^>]*\bsrc\s*=\s*(['"])([^'"]+)\1/gi;
  for (const m of html.matchAll(mediaSrcRe)) {
    record(m[2]!, "asset");
  }

  const importMapRe =
    /<script\b[^>]*\btype\s*=\s*(['"])importmap\1[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(importMapRe)) {
    try {
      const parsed = JSON.parse(m[2] || "{}") as {
        imports?: Record<string, string>;
      };
      if (parsed.imports && typeof parsed.imports === "object") {
        for (const val of Object.values(parsed.imports)) {
          if (typeof val === "string" && isLocalRelativePath(val)) {
            record(val, "module");
          }
        }
      }
    } catch {
      // Invalid importmap JSON is handled elsewhere
    }
  }

  const moduleBlockRe =
    /<script\b[^>]*\btype\s*=\s*(['"])module\1[^>]*>([\s\S]*?)<\/script>/gi;
  const relImportRe =
    /(?:\b(?:import|export)\s+(?:[^'"`;]*?\s+from\s+)?|\bimport\s*\(\s*)(['"])(\.\.?\/[^'"]+|\/[^'"]+)\1/g;
  for (const m of html.matchAll(moduleBlockRe)) {
    const body = m[2] || "";
    for (const im of body.matchAll(relImportRe)) {
      record(im[2]!, "module");
    }
  }

  const scriptBodyRe =
    /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  const fetchOrLoadRe =
    /(?:\bfetch\s*\(\s*|\.load(?:Async)?\s*\(\s*)(['"])(\.\.?\/[^'"]+)\1/g;
  for (const m of html.matchAll(scriptBodyRe)) {
    const body = m[1] || "";
    for (const fm of body.matchAll(fetchOrLoadRe)) {
      record(fm[2]!, "asset");
    }
  }

  const styleBlockRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  const cssRefRe =
    /(?:@import\s+(?:url\s*\(\s*)?|\burl\s*\(\s*)(['"]?)(\.\.?\/[^'")\s]+)\1/gi;
  for (const m of html.matchAll(styleBlockRe)) {
    const body = m[1] || "";
    for (const cm of body.matchAll(cssRefRe)) {
      record(cm[2]!, "style-asset");
    }
  }

  return Array.from(found.values());
}
