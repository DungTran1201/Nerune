import crypto from "node:crypto";
import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CodePackageInfo } from "@vrm/platform-contracts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const MAX_WEB_ASSET_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const MAX_SESSION_WEB_ASSETS_BYTES = 32 * 1024 * 1024; // 32 MB per session
export const MAX_WEB_CACHE_BYTES = 256 * 1024 * 1024; // 256 MB disk LRU cache
export const WEB_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const WEB_ASSET_FETCH_TIMEOUT_MS = 12_000;
export const MAX_ESM_DEPENDENCY_FILES = 48;
export const MAX_ESM_DEPTH = 4;

/**
 * Well-known Python import module -> PyPI package name mapping.
 */
export const IMPORT_TO_PYPI_MAP: Record<string, string> = {
  pil: "pillow",
  PIL: "pillow",
  cv2: "opencv-python-headless",
  sklearn: "scikit-learn",
  yaml: "PyYAML",
  bs4: "beautifulsoup4",
  dotenv: "python-dotenv",
  dateutil: "python-dateutil",
  Crypto: "pycryptodome",
  Cryptodome: "pycryptodomex",
  jwt: "PyJWT",
  fitz: "PyMuPDF",
  docx: "python-docx",
  pptx: "python-pptx",
  magic: "python-magic",
  serial: "pyserial",
  usb: "pyusb",
  wx: "wxPython",
  gi: "PyGObject",
  googleapiclient: "google-api-python-client",
  telegram: "python-telegram-bot",
  discord: "discord.py",
  jose: "python-jose",
  multipart: "python-multipart",
  duckdb: "duckdb",
  polars: "polars",
  pandas: "pandas",
  numpy: "numpy",
  matplotlib: "matplotlib",
  scipy: "scipy",
  seaborn: "seaborn",
  requests: "requests",
  httpx: "httpx",
  aiohttp: "aiohttp",
  pydantic: "pydantic",
  sympy: "sympy",
  networkx: "networkx",
  plotly: "plotly",
  openpyxl: "openpyxl",
  xlrd: "xlrd",
  lxml: "lxml",
  sqlalchemy: "SQLAlchemy",
  fastapi: "fastapi",
  flask: "Flask",
  tqdm: "tqdm",
  tabulate: "tabulate",
  rich: "rich",
  colorama: "colorama",
  faker: "Faker",
  chardet: "chardet",
  statsmodels: "statsmodels",
};

const PYTHON_PIP_SPEC_RE =
  /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}(?:\[[a-zA-Z0-9._,-]{1,40}\])?(?:(?:===|==|~=|!=|>=|<=|>|<)[a-zA-Z0-9.*+_,-]{1,40})?$/;

const PYTHON_STDLIB_FALLBACK = new Set([
  "__future__",
  "_thread",
  "abc",
  "argparse",
  "array",
  "ast",
  "asyncio",
  "atexit",
  "base64",
  "binascii",
  "bisect",
  "builtins",
  "bz2",
  "calendar",
  "cmath",
  "cmd",
  "code",
  "codecs",
  "collections",
  "colorsys",
  "concurrent",
  "configparser",
  "contextlib",
  "contextvars",
  "copy",
  "csv",
  "ctypes",
  "dataclasses",
  "datetime",
  "decimal",
  "difflib",
  "dis",
  "email",
  "enum",
  "errno",
  "faulthandler",
  "fileinput",
  "fnmatch",
  "fractions",
  "functools",
  "gc",
  "getopt",
  "getpass",
  "gettext",
  "glob",
  "graphlib",
  "gzip",
  "hashlib",
  "heapq",
  "hmac",
  "html",
  "http",
  "imaplib",
  "importlib",
  "inspect",
  "io",
  "ipaddress",
  "itertools",
  "json",
  "keyword",
  "linecache",
  "locale",
  "logging",
  "lzma",
  "math",
  "mimetypes",
  "mmap",
  "multiprocessing",
  "numbers",
  "operator",
  "os",
  "pathlib",
  "pickle",
  "pkgutil",
  "platform",
  "plistlib",
  "pprint",
  "profile",
  "queue",
  "quopri",
  "random",
  "re",
  "reprlib",
  "resource",
  "secrets",
  "select",
  "selectors",
  "shelve",
  "shlex",
  "shutil",
  "signal",
  "site",
  "smtplib",
  "socket",
  "socketserver",
  "sqlite3",
  "ssl",
  "stat",
  "statistics",
  "string",
  "struct",
  "subprocess",
  "sys",
  "sysconfig",
  "tarfile",
  "tempfile",
  "textwrap",
  "threading",
  "time",
  "timeit",
  "tkinter",
  "token",
  "tokenize",
  "tomllib",
  "trace",
  "traceback",
  "tracemalloc",
  "types",
  "typing",
  "unicodedata",
  "unittest",
  "urllib",
  "uuid",
  "venv",
  "warnings",
  "wave",
  "weakref",
  "webbrowser",
  "xml",
  "zipfile",
  "zipimport",
  "zlib",
  "zoneinfo",
]);

export function validatePipPackageSpec(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("-")) return null;
  if (
    trimmed.includes("://") ||
    trimmed.includes("git+") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    /\s/.test(trimmed)
  ) {
    return null;
  }
  if (!PYTHON_PIP_SPEC_RE.test(trimmed)) return null;
  return trimmed;
}

export function normalizePyPiPackageName(moduleOrPkg: string): string {
  const trimmed = moduleOrPkg.trim();
  if (!trimmed) return "";
  const mapped = IMPORT_TO_PYPI_MAP[trimmed];
  if (mapped) return mapped;
  return trimmed.replace(/_/g, "-");
}

/**
 * Extracts explicit `# pip: pkg1 pkg2` or `# requirements: pkg1, pkg2` directives.
 */
export function parsePythonRequirementDirectives(code: string): string[] {
  const specs: string[] = [];
  const seen = new Set<string>();
  const lines = code.split(/\r?\n/);
  for (const line of lines.slice(0, 60)) {
    const m = line.match(/^\s*#\s*(?:pip|requirements?)\s*:\s*(.+)$/i);
    if (!m || !m[1]) continue;
    const tokens = m[1].split(/[\s,]+/);
    for (const tok of tokens) {
      const valid = validatePipPackageSpec(tok);
      if (valid && !seen.has(valid.toLowerCase())) {
        seen.add(valid.toLowerCase());
        specs.push(valid);
      }
    }
  }
  return specs;
}

/**
 * Fallback regex-based static import scanner when AST inspection cannot run.
 */
export function extractStaticPythonImports(code: string): string[] {
  const modules = new Set<string>();
  const lines = code.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const importMatch = line.match(/^import\s+(.+)$/);
    if (importMatch && importMatch[1]) {
      const clean = importMatch[1].split("#")[0] || "";
      for (const part of clean.split(",")) {
        const mod = part
          .trim()
          .split(/\s+as\s+/i)[0]
          ?.split(".")[0]
          ?.trim();
        if (mod && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(mod)) {
          modules.add(mod);
        }
      }
      continue;
    }
    const fromMatch = line.match(
      /^from\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s+import\s+/,
    );
    if (fromMatch && fromMatch[1] && !fromMatch[1].startsWith(".")) {
      const top = fromMatch[1].split(".")[0]?.trim();
      if (top) modules.add(top);
    }
  }
  return Array.from(modules).filter((m) => !PYTHON_STDLIB_FALLBACK.has(m));
}

export interface PythonDependencyInspection {
  syntaxOk: boolean;
  detectedModules: string[];
  missingModules: string[];
  missingPipPackages: string[];
  installedModules: string[];
}

const PYTHON_INSPECT_SCRIPT = [
  "import ast, importlib.util, json, site, sys",
  "pkgs_dir = sys.argv[1]",
  "if pkgs_dir:",
  "    site.addsitedir(pkgs_dir)",
  "    if pkgs_dir not in sys.path:",
  "        sys.path.insert(0, pkgs_dir)",
  'src = sys.stdin.buffer.read().decode("utf-8", errors="replace")',
  "try:",
  "    tree = ast.parse(src)",
  "except SyntaxError:",
  '    print(json.dumps({"syntaxOk": False, "detected": [], "missing": [], "installed": []}))',
  "    sys.exit(0)",
  'stdlib = getattr(sys, "stdlib_module_names", set())',
  "mods = []",
  "seen = set()",
  "for node in ast.walk(tree):",
  "    if isinstance(node, ast.Import):",
  "        for alias in node.names:",
  '            top = alias.name.split(".")[0]',
  "            if top and top not in seen:",
  "                seen.add(top)",
  "                mods.append(top)",
  "    elif isinstance(node, ast.ImportFrom):",
  "        if node.level == 0 and node.module:",
  '            top = node.module.split(".")[0]',
  "            if top and top not in seen:",
  "                seen.add(top)",
  "                mods.append(top)",
  "detected = []",
  "missing = []",
  "installed = []",
  "for m in mods:",
  "    if m in stdlib or m in sys.builtin_module_names:",
  "        continue",
  "    detected.append(m)",
  "    try:",
  "        spec = importlib.util.find_spec(m)",
  "    except Exception:",
  "        spec = None",
  "    if spec is None:",
  "        missing.append(m)",
  "    else:",
  "        installed.append(m)",
  'print(json.dumps({"syntaxOk": True, "detected": detected, "missing": missing, "installed": installed}))',
].join("\n");

export async function inspectPythonDependencies(
  pythonCommand: string,
  prefixArgs: string[],
  pyPkgsDir: string,
  code: string,
): Promise<PythonDependencyInspection> {
  const directivePackages = parsePythonRequirementDirectives(code);

  const astResult = await new Promise<{
    syntaxOk: boolean;
    detected: string[];
    missing: string[];
    installed: string[];
  } | null>((resolve) => {
    const child = execFile(
      pythonCommand,
      [
        ...prefixArgs,
        "-I",
        "-X",
        "utf8",
        "-B",
        "-c",
        PYTHON_INSPECT_SCRIPT,
        pyPkgsDir,
      ],
      { timeout: 6000, windowsHide: true, maxBuffer: 256 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          resolve(parsed);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.end(code, "utf8");
  });

  if (!astResult) {
    const staticMods = extractStaticPythonImports(code);
    const pipSet = new Set<string>(directivePackages);
    for (const mod of staticMods) {
      const pkg = validatePipPackageSpec(normalizePyPiPackageName(mod));
      if (pkg) pipSet.add(pkg);
    }
    return {
      syntaxOk: true,
      detectedModules: staticMods,
      missingModules: staticMods,
      missingPipPackages: Array.from(pipSet),
      installedModules: [],
    };
  }

  const pipMap = new Map<string, string>();
  for (const pkg of directivePackages) {
    const base = pkg.split(/[<>=!~[]/)[0]!.toLowerCase();
    pipMap.set(base, pkg);
  }
  for (const mod of astResult.missing) {
    if (PYTHON_STDLIB_FALLBACK.has(mod)) continue;
    const pkg = validatePipPackageSpec(normalizePyPiPackageName(mod));
    if (pkg) {
      const base = pkg.toLowerCase();
      if (!pipMap.has(base)) {
        pipMap.set(base, pkg);
      }
    }
  }

  return {
    syntaxOk: astResult.syntaxOk,
    detectedModules: astResult.detected,
    missingModules: astResult.missing,
    missingPipPackages: Array.from(pipMap.values()),
    installedModules: astResult.installed,
  };
}

/**
 * Extracts missing module name from Python `ModuleNotFoundError` / `ImportError` stderr.
 */
export function extractMissingModuleFromStderr(stderr: string): string | null {
  if (!stderr) return null;
  const noMod = stderr.match(
    /ModuleNotFoundError:\s*No module named ['"]([a-zA-Z0-9_.-]+)['"]/,
  );
  if (noMod && noMod[1]) {
    return noMod[1].split(".")[0] || null;
  }
  const missingOptional = stderr.match(
    /ImportError:\s*Missing optional dependency ['"]([a-zA-Z0-9_.-]+)['"]/,
  );
  if (missingOptional && missingOptional[1]) {
    return missingOptional[1];
  }
  return null;
}

// ============================================================================
// HTML / JS / CSS Dependency Resolver, SSRF Guard & Bounded Disk Cache
// ============================================================================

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

export type ExternalAssetFetcher = (
  url: string,
  signal: AbortSignal,
) => Promise<{
  bytes: Buffer;
  contentType: string;
  finalUrl: string;
}>;

async function defaultSafeExternalFetch(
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
  // esm.sh / unpkg bare module paths often lack .js extension in URL
  return "application/javascript; charset=utf-8";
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

export interface SessionAssetRecord {
  assetKey: string;
  filePath: string;
  contentType: string;
  sizeBytes: number;
  sourceUrl: string;
}

interface HtmlPackageDescriptor {
  name: string;
  globalPattern?: RegExp;
  umdUrl: string;
  esmUrl: string;
}

const HTML_PACKAGE_REGISTRY: HtmlPackageDescriptor[] = [
  {
    name: "three",
    globalPattern: /\bTHREE\s*\./,
    umdUrl: "https://cdn.jsdelivr.net/npm/three@0.149.0/build/three.min.js",
    esmUrl: "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
  },
  {
    name: "chart.js",
    globalPattern: /\bnew\s+Chart\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js",
    esmUrl: "https://esm.sh/chart.js@4.4.4",
  },
  {
    name: "d3",
    globalPattern: /\bd3\.(?:select|selectAll|scaleLinear|csv|json)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js",
    esmUrl: "https://esm.sh/d3@7.9.0",
  },
  {
    name: "p5",
    globalPattern: /\bnew\s+p5\s*\(/,
    umdUrl: "https://cdn.jsdelivr.net/npm/p5@1.11.2/lib/p5.min.js",
    esmUrl: "https://esm.sh/p5@1.11.2",
  },
  {
    name: "axios",
    globalPattern: /\baxios\.(?:get|post|create)\b/,
    umdUrl: "https://cdn.jsdelivr.net/npm/axios@1.7.9/dist/axios.min.js",
    esmUrl: "https://esm.sh/axios@1.7.9",
  },
];

let cachedLocalThreeRoot: string | null | undefined;

export function locateLocalThreeRoot(): string | null {
  if (cachedLocalThreeRoot !== undefined) return cachedLocalThreeRoot;
  const candidates = [
    path.resolve(__dirname, "../../../../node_modules/three"),
    path.resolve(__dirname, "../../../../../node_modules/three"),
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

function isThreeCdnUrl(url: string): boolean {
  return /(?:jsdelivr|unpkg|cdnjs|esm\.sh).*\/three(?:\.js)?(?:@|\/|\.js)/i.test(
    url,
  );
}

/**
 * Detects deprecated classic UMD `build/three.js` / `build/three.min.js` CDN URLs
 * (deprecated in r150+, removed in r160+) and returns an equivalent ES module URL.
 */
function upgradeDeprecatedThreeUmdUrl(url: string): string | null {
  if (!/\/build\/three(?:\.min)?\.js(?:\?.*)?$/i.test(url)) {
    return null;
  }
  const versionMatch = url.match(/three@([0-9]+(?:\.[0-9]+){0,2})/i);
  if (versionMatch && versionMatch[1]) {
    const majorMinor = versionMatch[1].split(".");
    const minor = parseInt(majorMinor[1] || "0", 10);
    // r150+ deprecated three.min.js; r160+ removed it completely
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

async function resolveLocalThreeSubpath(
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

function makeAssetKey(seed: string, extHint: string): string {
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
  warnings: string[];
  totalBytes: number;
}

/**
 * Scans HTML/JS for external `<script src>`, `<link href>`, `<script type="importmap">`,
 * ES module imports, and implicit globals (e.g. `THREE`), downloads/caches assets to disk,
 * and rewrites references to local session-scoped `/api/v1/code/sessions/:id/assets/:key` URLs.
 */
export async function resolveAndRewriteHtmlAssets(
  rawHtml: string,
  options: ResolveHtmlAssetsOptions,
): Promise<ResolveHtmlAssetsResult> {
  const fetcher = options.fetcher || defaultSafeExternalFetch;
  const resolvedPackages: CodePackageInfo[] = [];
  const warnings: string[] = [];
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
      if (validated) {
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          WEB_ASSET_FETCH_TIMEOUT_MS,
        );
        const onParentAbort = () => controller.abort();
        options.signal?.addEventListener("abort", onParentAbort, {
          once: true,
        });
        try {
          const fetched = await fetcher(
            validated.toString(),
            controller.signal,
          );
          bytes = fetched.bytes;
          contentType = fetched.contentType;
          finalUrl = fetched.finalUrl;
          await options.cache.put(targetUrl, fetched);
        } catch (err: any) {
          // Offline fallback for Three.js using bundled local `three` package
          if (isThreeCdnUrl(targetUrl)) {
            const localThree = await resolveLocalThreeSubpath(
              validated.pathname,
            );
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
      } else {
        throw new Error(`Rejected unsafe external URL: ${targetUrl}`);
      }
    }

    // Rewrite relative or https ESM imports inside JS files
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
  const hasLegacyThreeUmdAddons =
    /<script\b[^>]*\bsrc\s*=\s*['"][^'"]*three[^'"]*\/examples\/js\/[^'"]*['"]/i.test(
      html,
    );

  // 1. Rewrite <script ... src="https://...">
  const scriptSrcRe =
    /<script\b([^>]*?)\bsrc\s*=\s*(['"])(https?:\/\/[^'"]+)\2([^>]*)>/gi;
  const scriptMatches = Array.from(html.matchAll(scriptSrcRe));
  for (const m of scriptMatches) {
    const fullTag = m[0];
    const url = m[3]!;
    const pkgHint = inferPkgNameFromUrl(url);
    const upgradedEsmUrl = !hasLegacyThreeUmdAddons
      ? upgradeDeprecatedThreeUmdUrl(url)
      : null;
    const effectiveUrl = upgradedEsmUrl || url;
    try {
      const resolved = await resolveExternalOrLocalModule(
        effectiveUrl,
        pkgHint,
        0,
      );
      if (resolved.isLocalEsmFallback || upgradedEsmUrl) {
        // Modern ESM three.module.js upgrade or offline local fallback
        classicScriptsNeedingGlobalThree.push(resolved.localPath);
        html = html.replace(
          fullTag,
          `<!-- upgraded ${pkgHint} to ES module -->`,
        );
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

  // 2. Rewrite <link ... rel="stylesheet" ... href="https://..."> (any attr order)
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

  // 3. Rewrite <script type="importmap"> entries and resolve referenced addons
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
            // Prefix mapping (e.g. "three/addons/": "https://unpkg.com/.../examples/jsm/")
            for (const usedSpec of importedSpecifiers) {
              if (usedSpec.startsWith(specKey)) {
                const sub = usedSpec.slice(specKey.length);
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

  // 4. Resolve direct HTTPS or bare specifiers inside <script type="module">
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
        // Bare specifier like "three" or "three/addons/controls/OrbitControls.js"
        const mapped = await resolveBareModuleSpecifier(
          spec,
          resolveExternalOrLocalModule,
          storeBytesInSession,
        );
        if (mapped) {
          bareImportsToMap.set(spec, mapped);
        }
      }
    }
    html = html.replace(m[0], m[0].replace(m[2]!, body));
  }

  if (bareImportsToMap.size > 0) {
    const mapEntries = Object.fromEntries(bareImportsToMap.entries());
    const mapScript = `<script type="importmap">\n${JSON.stringify({ imports: mapEntries }, null, 2)}\n</script>`;
    html = injectIntoHeadOrTop(html, mapScript);
  }

  // 5. Offline fallback for classic script THREE or implicit missing global (Case E)
  if (classicScriptsNeedingGlobalThree.length > 0) {
    const threeUrl = classicScriptsNeedingGlobalThree[0]!;
    html = upgradeInlineThreeScriptsToModule(html, threeUrl);
  } else {
    for (const desc of HTML_PACKAGE_REGISTRY) {
      if (!desc.globalPattern) continue;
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
              // Also store three.core.js dependency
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
    warnings,
    totalBytes: totalSessionBytes,
  };
}

async function resolveBareModuleSpecifier(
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
): Promise<string | null> {
  if (specifier === "three" || specifier.startsWith("three/")) {
    const cdnUrl =
      specifier === "three"
        ? "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js"
        : specifier.startsWith("three/addons/")
          ? `https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/${specifier.slice("three/addons/".length)}`
          : `https://cdn.jsdelivr.net/npm/${specifier}`;
    try {
      const res = await resolveExternal(cdnUrl, specifier, 0);
      return res.localPath;
    } catch {
      const local = await resolveLocalThreeSubpath(specifier);
      if (local) {
        let jsText = local.bytes.toString("utf8");
        // Rewrite ./three.core.js or ../../build/three.module.js
        const coreMatch = jsText.match(/(['"])\.\/three\.core\.js\1/);
        if (coreMatch) {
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
        return await storeBytesInSession(
          local.virtualPath,
          Buffer.from(jsText, "utf8"),
          local.contentType,
          specifier,
          "local",
          "cached",
        );
      }
      return null;
    }
  }

  const known = HTML_PACKAGE_REGISTRY.find((d) => d.name === specifier);
  if (known) {
    try {
      const res = await resolveExternal(known.esmUrl, known.name, 0);
      return res.localPath;
    } catch {
      return null;
    }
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

function inferPkgNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const npmIdx = parts.indexOf("npm");
    if (npmIdx !== -1 && parts[npmIdx + 1]) {
      return parts[npmIdx + 1]!;
    }
    const libsIdx = parts.indexOf("libs");
    if (libsIdx !== -1 && parts[libsIdx + 1]) {
      return parts[libsIdx + 1]!;
    }
    return parts[parts.length - 1] || parsed.hostname;
  } catch {
    return "external-asset";
  }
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
  return html.replace(
    /<script(?![^>]*\bsrc\s*=)(?![^>]*\btype\s*=)([^>]*)>([\s\S]*?)<\/script>/gi,
    (full, attrs: string, body: string) => {
      if (!/\bTHREE\b/.test(body)) return full;
      // Preserve function declarations on window so HTML onclick="..." handlers keep working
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
      return `<script type="module"${attrs}>\nimport * as THREE from "${threeModuleLocalUrl}";\nwindow.THREE = THREE;\n${body}${exportsSuffix}\n</script>`;
    },
  );
}
