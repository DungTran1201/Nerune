import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MAX_WEB_ASSET_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const MAX_SESSION_WEB_ASSETS_BYTES = 32 * 1024 * 1024; // 32 MB per session
export const MAX_WEB_CACHE_BYTES = 256 * 1024 * 1024; // 256 MB disk LRU cache
export const WEB_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const WEB_ASSET_FETCH_TIMEOUT_MS = 12_000;
export const MAX_ESM_DEPENDENCY_FILES = 48;
export const MAX_ESM_DEPTH = 4;

export interface SessionAssetRecord {
  assetKey: string;
  filePath: string;
  contentType: string;
  sizeBytes: number;
  sourceUrl: string;
}

export type ExternalAssetFetcher = (
  url: string,
  signal: AbortSignal,
) => Promise<{
  bytes: Buffer;
  contentType: string;
  finalUrl: string;
}>;

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fe80:") ||
      lower.startsWith("fc") ||
      lower.startsWith("fd")
    ) {
      return true;
    }
    if (lower.startsWith("::ffff:")) {
      return isPrivateOrLoopbackIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

/**
 * Validates external asset URLs against SSRF (HTTPS-only, public hosts only).
 */
export function validateExternalAssetUrl(rawUrl: string): URL | null {
  if (!rawUrl || rawUrl.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "443") return null;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return null;
  }
  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    return null;
  }
  return parsed;
}

async function assertPublicHostnameResolution(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackIp(hostname)) {
      throw new Error(`Blocked private IP target: ${hostname}`);
    }
    return;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error(`DNS resolution returned no addresses for ${hostname}`);
  }
  for (const rec of records) {
    if (isPrivateOrLoopbackIp(rec.address)) {
      throw new Error(
        `Blocked private/loopback DNS target (${rec.address}) for ${hostname}`,
      );
    }
  }
}

export function inferSafeAssetContentType(
  pathnameOrExt: string,
  headerType?: string,
): string {
  const lowerPath = pathnameOrExt.toLowerCase();
  if (
    lowerPath.endsWith(".js") ||
    lowerPath.endsWith(".mjs") ||
    lowerPath.endsWith(".cjs")
  ) {
    return "application/javascript; charset=utf-8";
  }
  if (lowerPath.endsWith(".css")) return "text/css; charset=utf-8";
  if (lowerPath.endsWith(".wasm")) return "application/wasm";
  if (lowerPath.endsWith(".json")) return "application/json; charset=utf-8";
  if (lowerPath.endsWith(".svg")) return "image/svg+xml";
  if (lowerPath.endsWith(".png")) return "image/png";
  if (lowerPath.endsWith(".jpg") || lowerPath.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lowerPath.endsWith(".woff2")) return "font/woff2";
  if (lowerPath.endsWith(".woff")) return "font/woff";

  const clean = (headerType || "").split(";")[0]?.trim().toLowerCase() || "";
  if (
    clean === "application/javascript" ||
    clean === "text/javascript" ||
    clean === "application/x-javascript"
  ) {
    return "application/javascript; charset=utf-8";
  }
  if (clean === "text/css") return "text/css; charset=utf-8";
  if (clean === "application/wasm") return "application/wasm";
  if (clean === "application/json") return "application/json; charset=utf-8";
  if (clean.startsWith("image/") || clean.startsWith("font/")) return clean;
  return "application/javascript; charset=utf-8";
}

export async function defaultSafeExternalFetch(
  rawUrl: string,
  signal: AbortSignal,
): Promise<{ bytes: Buffer; contentType: string; finalUrl: string }> {
  let currentUrl = rawUrl;
  for (let hop = 0; hop < 5; hop += 1) {
    const validated = validateExternalAssetUrl(currentUrl);
    if (!validated) {
      throw new Error(`Unsafe external asset URL rejected: ${currentUrl}`);
    }
    await assertPublicHostnameResolution(
      validated.hostname.replace(/^\[|\]$/g, ""),
    );

    const res = await fetch(validated.toString(), {
      method: "GET",
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "YourCustomWaifu-Sandbox/1.0",
        Accept: "*/*",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error(`Redirect without Location header (${res.status})`);
      }
      currentUrl = new URL(loc, validated).toString();
      continue;
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${validated.toString()}`);
    }

    const declaredLen = Number(res.headers.get("content-length") || "0");
    if (declaredLen > MAX_WEB_ASSET_BYTES) {
      throw new Error(
        `Asset exceeds ${MAX_WEB_ASSET_BYTES} byte limit (${declaredLen} bytes)`,
      );
    }

    const reader = res.body?.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_WEB_ASSET_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `Asset stream exceeded ${MAX_WEB_ASSET_BYTES} byte limit`,
            );
          }
          chunks.push(Buffer.from(value));
        }
      }
    } else {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > MAX_WEB_ASSET_BYTES) {
        throw new Error(`Asset exceeded ${MAX_WEB_ASSET_BYTES} byte limit`);
      }
      chunks.push(Buffer.from(ab));
    }

    const rawType = res.headers.get("content-type") || "";
    return {
      bytes: Buffer.concat(chunks),
      contentType: inferSafeAssetContentType(validated.pathname, rawType),
      finalUrl: validated.toString(),
    };
  }
  throw new Error(`Too many redirects fetching ${rawUrl}`);
}

interface WebCacheMeta {
  url: string;
  finalUrl: string;
  contentType: string;
  sizeBytes: number;
  createdAtMs: number;
  lastAccessedAtMs: number;
}

/**
 * Bounded disk-backed LRU cache for external web libraries (0 MB idle RAM).
 */
export class WebAssetDiskCache {
  private readonly maxCacheBytes: number;
  private readonly ttlMs: number;

  constructor(
    private readonly cacheDir: string,
    options?: { maxCacheBytes?: number; ttlMs?: number },
  ) {
    this.maxCacheBytes = options?.maxCacheBytes ?? MAX_WEB_CACHE_BYTES;
    this.ttlMs = options?.ttlMs ?? WEB_CACHE_TTL_MS;
  }

  private keyForUrl(url: string): string {
    return crypto.createHash("sha256").update(url).digest("hex");
  }

  public async get(
    url: string,
  ): Promise<{ bytes: Buffer; contentType: string; finalUrl: string } | null> {
    const key = this.keyForUrl(url);
    const binPath = path.join(this.cacheDir, `${key}.bin`);
    const metaPath = path.join(this.cacheDir, `${key}.json`);
    try {
      const metaRaw = await fs.readFile(metaPath, "utf8");
      const meta = JSON.parse(metaRaw) as WebCacheMeta;
      const now = Date.now();
      if (now - meta.createdAtMs > this.ttlMs) {
        await Promise.all([
          fs.rm(binPath, { force: true }),
          fs.rm(metaPath, { force: true }),
        ]);
        return null;
      }
      const bytes = await fs.readFile(binPath);
      meta.lastAccessedAtMs = now;
      await fs
        .writeFile(metaPath, JSON.stringify(meta), "utf8")
        .catch(() => {});
      return {
        bytes,
        contentType: meta.contentType,
        finalUrl: meta.finalUrl,
      };
    } catch {
      return null;
    }
  }

  public async put(
    url: string,
    entry: { bytes: Buffer; contentType: string; finalUrl: string },
  ): Promise<void> {
    if (entry.bytes.byteLength > MAX_WEB_ASSET_BYTES) return;
    await fs.mkdir(this.cacheDir, { recursive: true });
    const key = this.keyForUrl(url);
    const binPath = path.join(this.cacheDir, `${key}.bin`);
    const metaPath = path.join(this.cacheDir, `${key}.json`);
    const now = Date.now();
    const meta: WebCacheMeta = {
      url,
      finalUrl: entry.finalUrl,
      contentType: entry.contentType,
      sizeBytes: entry.bytes.byteLength,
      createdAtMs: now,
      lastAccessedAtMs: now,
    };
    await fs.writeFile(binPath, entry.bytes);
    await fs.writeFile(metaPath, JSON.stringify(meta), "utf8");
    await this.enforceDiskBudget();
  }

  public async enforceDiskBudget(): Promise<void> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.cacheDir);
    } catch {
      return;
    }
    const metas: Array<{ key: string; meta: WebCacheMeta }> = [];
    let totalBytes = 0;
    const now = Date.now();

    for (const file of entries) {
      if (!file.endsWith(".json")) continue;
      const key = file.slice(0, -5);
      const metaPath = path.join(this.cacheDir, file);
      try {
        const meta = JSON.parse(
          await fs.readFile(metaPath, "utf8"),
        ) as WebCacheMeta;
        if (now - meta.createdAtMs > this.ttlMs) {
          await fs.rm(path.join(this.cacheDir, `${key}.bin`), { force: true });
          await fs.rm(metaPath, { force: true });
          continue;
        }
        totalBytes += meta.sizeBytes || 0;
        metas.push({ key, meta });
      } catch {
        await fs.rm(metaPath, { force: true }).catch(() => {});
      }
    }

    if (totalBytes <= this.maxCacheBytes) return;
    metas.sort((a, b) => a.meta.lastAccessedAtMs - b.meta.lastAccessedAtMs);
    for (const item of metas) {
      if (totalBytes <= this.maxCacheBytes) break;
      await fs.rm(path.join(this.cacheDir, `${item.key}.bin`), { force: true });
      await fs.rm(path.join(this.cacheDir, `${item.key}.json`), {
        force: true,
      });
      totalBytes -= item.meta.sizeBytes || 0;
    }
  }
}

let cachedLocalThreeRoot: string | null | undefined;

export function locateLocalThreeRoot(): string | null {
  if (cachedLocalThreeRoot !== undefined) return cachedLocalThreeRoot;
  const candidates = [
    path.resolve(__dirname, "../../../../../node_modules/three"),
    path.resolve(__dirname, "../../../../node_modules/three"),
    path.resolve(process.cwd(), "apps/desktop/node_modules/three"),
    path.resolve(process.cwd(), "node_modules/three"),
  ];
  for (const dir of candidates) {
    if (existsSync(path.join(dir, "build/three.module.js"))) {
      cachedLocalThreeRoot = dir;
      return dir;
    }
  }
  cachedLocalThreeRoot = null;
  return null;
}

export function isThreeCdnUrl(url: string): boolean {
  return /(?:jsdelivr|unpkg|cdnjs|esm\.sh).*\/three(?:\.js)?(?:@|\/|\.js)/i.test(
    url,
  );
}

export async function resolveLocalThreeSubpath(
  subpath: string,
): Promise<{ bytes: Buffer; contentType: string; virtualPath: string } | null> {
  const root = locateLocalThreeRoot();
  if (!root) return null;

  let rel = subpath.replace(/^\/+/, "");
  if (!rel || rel === "three") {
    rel = "build/three.module.js";
  } else if (rel.startsWith("addons/")) {
    rel = `examples/jsm/${rel.slice("addons/".length)}`;
  } else if (rel.endsWith("/three.min.js") || rel.endsWith("/three.js")) {
    rel = "build/three.module.js";
  } else if (rel.includes("/examples/jsm/")) {
    const idx = rel.indexOf("/examples/jsm/");
    rel = rel.slice(idx + 1);
  } else if (rel.includes("/examples/js/")) {
    const idx = rel.indexOf("/examples/js/");
    rel = `examples/jsm/${rel.slice(idx + "/examples/js/".length)}`;
  } else if (rel.includes("/build/")) {
    const idx = rel.indexOf("/build/");
    rel = rel.slice(idx + 1);
  }

  const resolved = path.resolve(root, rel);
  if (!resolved.startsWith(path.resolve(root) + path.sep)) {
    return null;
  }
  try {
    const bytes = await fs.readFile(resolved);
    return {
      bytes,
      contentType: inferSafeAssetContentType(resolved),
      virtualPath: `local-three://${rel.replace(/\\/g, "/")}`,
    };
  } catch {
    return null;
  }
}

export function makeAssetKey(seed: string, extHint: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, 24);
  const extMatch = extHint.match(
    /\.(mjs|cjs|js|css|wasm|json|svg|png|jpg|jpeg|woff2|woff)(?:$|\?)/i,
  );
  const ext = extMatch ? `.${extMatch[1]!.toLowerCase()}` : ".js";
  return `${hash}${ext}`;
}
