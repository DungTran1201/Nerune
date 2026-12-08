import type { CodePreviewLanguage } from "@vrm/platform-contracts";

export type NormalizedCodeLanguage =
  | "html"
  | "svg"
  | "javascript"
  | "python"
  | "css"
  | "json"
  | "typescript"
  | "markdown"
  | "text";

export interface CodeArtifactBlock {
  id: string;
  index: number;
  language: NormalizedCodeLanguage;
  rawLanguage: string;
  title: string;
  code: string;
  lineCount: number;
  byteLength: number;
  isComplete: boolean;
  isRunnable: boolean;
  previewLanguage: CodePreviewLanguage | null;
}

export type ParsedMessagePart =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "code";
      artifact: CodeArtifactBlock;
    };

const MAX_PARSE_CACHE_ENTRIES = 200;
const parsedContentCache = new Map<string, ParsedMessagePart[]>();

const LANGUAGE_ALIASES: Record<string, NormalizedCodeLanguage> = {
  html: "html",
  htm: "html",
  xhtml: "html",
  svg: "svg",
  py: "python",
  python: "python",
  python3: "python",
  js: "javascript",
  javascript: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  typescript: "typescript",
  css: "css",
  json: "json",
  md: "markdown",
  markdown: "markdown",
};

const LANGUAGE_LABELS: Record<NormalizedCodeLanguage, string> = {
  html: "HTML",
  svg: "SVG",
  javascript: "JavaScript",
  python: "Python",
  css: "CSS",
  json: "JSON",
  typescript: "TypeScript",
  markdown: "Markdown",
  text: "Code",
};

export function normalizeCodeLanguage(raw?: string): NormalizedCodeLanguage {
  const cleaned = (raw || "").trim().toLowerCase().split(/\s+/)[0] || "";
  if (!cleaned) return "text";
  return LANGUAGE_ALIASES[cleaned] || "text";
}

export function getCodeLanguageLabel(lang: NormalizedCodeLanguage): string {
  return LANGUAGE_LABELS[lang] || "Code";
}

export function getPreviewLanguage(
  lang: NormalizedCodeLanguage,
): CodePreviewLanguage | null {
  if (lang === "html") return "html";
  if (lang === "svg") return "svg";
  if (lang === "javascript") return "javascript";
  return null;
}

export function isRunnableCodeLanguage(lang: NormalizedCodeLanguage): boolean {
  return (
    lang === "html" ||
    lang === "svg" ||
    lang === "javascript" ||
    lang === "python"
  );
}

function countLines(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

function deriveArtifactTitle(
  lang: NormalizedCodeLanguage,
  rawHeader: string,
  index: number,
): string {
  const parts = rawHeader.trim().split(/\s+/);
  const meta = parts.slice(1).join(" ").trim();
  if (meta) {
    return meta.slice(0, 60);
  }
  const label = getCodeLanguageLabel(lang);
  return index === 0 ? `${label} Snippet` : `${label} Snippet #${index + 1}`;
}

/**
 * Parses fenced Markdown code blocks (` ```lang ... ``` `) from message text.
 * Uses a bounded LRU cache for completed messages to keep Vue re-renders and
 * streaming updates low-allocation.
 */
export function parseMessageArtifacts(
  content: string,
  options?: { messageId?: string; cacheable?: boolean },
): ParsedMessagePart[] {
  if (!content) return [];

  const cacheable = options?.cacheable !== false;
  const cacheKey = `${options?.messageId || ""}::${content}`;
  if (cacheable) {
    const cached = parsedContentCache.get(cacheKey);
    if (cached) {
      // Refresh LRU recency
      parsedContentCache.delete(cacheKey);
      parsedContentCache.set(cacheKey, cached);
      return cached;
    }
  }

  const parts: ParsedMessagePart[] = [];
  const fenceOpenRe = /(^|\n)```([^\n`]*)\r?\n/g;
  let cursor = 0;
  let blockIndex = 0;

  while (cursor < content.length) {
    fenceOpenRe.lastIndex = cursor;
    const openMatch = fenceOpenRe.exec(content);
    if (!openMatch) {
      const tail = content.slice(cursor);
      if (tail) parts.push({ type: "text", text: tail });
      break;
    }

    const prefixLen = openMatch[1] ? openMatch[1].length : 0;
    const fenceStart = openMatch.index + prefixLen;
    if (fenceStart > cursor) {
      const before = content.slice(cursor, fenceStart);
      if (before) parts.push({ type: "text", text: before });
    }

    const header = (openMatch[2] || "").trim();
    const codeStart = openMatch.index + openMatch[0].length;
    const closeIdx = content.indexOf("\n```", codeStart);
    const eofCloseIdx =
      closeIdx === -1 && content.slice(codeStart).endsWith("```")
        ? content.length - 3
        : -1;

    let codeEnd = -1;
    let nextCursor = content.length;
    let isComplete = false;

    if (closeIdx !== -1) {
      codeEnd = closeIdx;
      const afterTicks = content.indexOf("\n", closeIdx + 4);
      nextCursor = afterTicks === -1 ? content.length : afterTicks + 1;
      isComplete = true;
    } else if (eofCloseIdx !== -1) {
      codeEnd = eofCloseIdx;
      nextCursor = content.length;
      isComplete = true;
    } else {
      // Unclosed fence while streaming
      codeEnd = content.length;
      nextCursor = content.length;
      isComplete = false;
    }

    const rawCode = content.slice(codeStart, codeEnd).replace(/\r\n/g, "\n");
    const language = normalizeCodeLanguage(header);
    const previewLanguage = getPreviewLanguage(language);
    const artifact: CodeArtifactBlock = {
      id: `${options?.messageId || "msg"}_code_${blockIndex}`,
      index: blockIndex,
      language,
      rawLanguage: header.split(/\s+/)[0] || "text",
      title: deriveArtifactTitle(language, header, blockIndex),
      code: rawCode,
      lineCount: countLines(rawCode),
      byteLength: new TextEncoder().encode(rawCode).length,
      isComplete,
      isRunnable: isRunnableCodeLanguage(language),
      previewLanguage,
    };

    parts.push({ type: "code", artifact });
    blockIndex += 1;
    cursor = nextCursor;
  }

  if (cacheable && parts.length > 0) {
    if (parsedContentCache.size >= MAX_PARSE_CACHE_ENTRIES) {
      const oldestKey = parsedContentCache.keys().next().value;
      if (oldestKey !== undefined) {
        parsedContentCache.delete(oldestKey);
      }
    }
    parsedContentCache.set(cacheKey, parts);
  }

  return parts;
}

export function clearArtifactParserCache(): void {
  parsedContentCache.clear();
}

export function getArtifactParserCacheSize(): number {
  return parsedContentCache.size;
}

const CLIENT_CONSOLE_BRIDGE = `<script>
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
  function emit(lv, args){
    try {
      var out = [];
      for (var i = 0; i < args.length; i++) out.push(fmt(args[i]));
      window.parent.postMessage({ source: "ycw-code-sandbox", level: lv, text: out.join(" ").slice(0, 2000) }, "*");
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
    emit("error", [e && e.message ? e.message : "Script error"]);
  });
  window.addEventListener("pointerdown", function(){
    try {
      var ae = document.activeElement;
      if (!ae || ae === document.body || ae === document.documentElement) window.focus();
    } catch(_) {}
  }, { passive: true });
})();
</script>`;

/**
 * Builds fallback `srcdoc` HTML when running outside the Electron HTTP server
 * (e.g. unit tests or offline browser preview).
 */
export function buildClientSandboxHtml(
  language: CodePreviewLanguage,
  code: string,
): string {
  const norm = language.toLowerCase();
  if (norm === "svg") {
    return `<!DOCTYPE html><html><head><meta charset="UTF-8" /><style>html,body{margin:0;padding:16px;min-height:100%;display:flex;align-items:center;justify-content:center;background:#fff;color:#111;}</style>${CLIENT_CONSOLE_BRIDGE}</head><body>${code}</body></html>`;
  }
  if (norm === "javascript" || norm === "js") {
    const safeJs = code.replace(/<\/script/gi, "<\\/script");
    return `<!DOCTYPE html><html><head><meta charset="UTF-8" /><style>html,body{margin:0;padding:12px;background:#0f172a;color:#e2e8f0;font:13px/1.5 monospace;}</style>${CLIENT_CONSOLE_BRIDGE}</head><body><pre id="ycw-js-output">Executed JavaScript</pre><script>${safeJs}</script></body></html>`;
  }
  if (/<head[^>]*>/i.test(code)) {
    return code.replace(/<head([^>]*)>/i, `<head$1>${CLIENT_CONSOLE_BRIDGE}`);
  }
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" />${CLIENT_CONSOLE_BRIDGE}</head><body>${code}</body></html>`;
}
