import { execFile } from "node:child_process";

export {
  MAX_WEB_ASSET_BYTES,
  MAX_SESSION_WEB_ASSETS_BYTES,
  MAX_WEB_CACHE_BYTES,
  WEB_CACHE_TTL_MS,
  WEB_ASSET_FETCH_TIMEOUT_MS,
  MAX_ESM_DEPENDENCY_FILES,
  MAX_ESM_DEPTH,
  validateExternalAssetUrl,
  inferSafeAssetContentType,
  WebAssetDiskCache,
  locateLocalThreeRoot,
  resolveLocalThreeSubpath,
  type ExternalAssetFetcher,
  type SessionAssetRecord,
} from "./html-compiler/asset-cache.js";
export {
  HTML_LIBRARY_REGISTRY,
  resolveBareSpecifierToCdnUrl,
  inferPkgNameFromUrl,
  type HtmlLibraryDescriptor,
} from "./html-compiler/library-registry.js";
export { detectMissingLocalImports } from "./html-compiler/local-import-detector.js";
export {
  SANDBOX_CONSOLE_BRIDGE_SCRIPT,
  buildSandboxedHtmlDocument,
  resolveAndRewriteHtmlAssets,
  type ResolveHtmlAssetsOptions,
  type ResolveHtmlAssetsResult,
} from "./html-compiler/html-compiler.service.js";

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
