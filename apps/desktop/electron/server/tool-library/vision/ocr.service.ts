import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ToolLibrarySecurityError } from "../security/file-access-policy.js";

const execFileAsync = promisify(execFile);

export interface OcrBBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrWord {
  text: string;
  bbox: OcrBBox;
}

export interface OcrLine {
  text: string;
  bbox: OcrBBox;
  words: OcrWord[];
}

export interface OcrResult {
  engine: string;
  language: string;
  text: string;
  lines: OcrLine[];
  durationMs: number;
}

export interface OcrBackendAdapter {
  readonly id: string;
  isAvailable(): Promise<boolean>;
  recognize(imageBuffer: Buffer, language: string): Promise<OcrResult>;
}

const WINRT_OCR_SCRIPT = String.raw`
param([string]$ImgPath, [string]$LangTag)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') })[0]
function Await-WinRt($op, $resultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $netTask.Wait(8000) | Out-Null
  return $netTask.Result
}

$file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ImgPath)) ([Windows.Storage.StorageFile])
$stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = $null
if ($LangTag) {
  try {
    $lang = New-Object Windows.Globalization.Language($LangTag)
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  } catch {}
}
if (-not $engine) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
}
if (-not $engine) {
  throw "WINRT_OCR_LANGUAGE_UNAVAILABLE"
}

$res = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$linesOut = @()
foreach ($line in $res.Lines) {
  $wordsOut = @()
  $minX = [double]::MaxValue; $minY = [double]::MaxValue
  $maxX = 0.0; $maxY = 0.0
  foreach ($w in $line.Words) {
    $r = $w.BoundingRect
    if ($r.X -lt $minX) { $minX = $r.X }
    if ($r.Y -lt $minY) { $minY = $r.Y }
    if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
    if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
    $wordsOut += @{
      text = $w.Text
      bbox = @{ x = [Math]::Round($r.X); y = [Math]::Round($r.Y); width = [Math]::Round($r.Width); height = [Math]::Round($r.Height) }
    }
  }
  if ($minX -eq [double]::MaxValue) { $minX = 0; $minY = 0 }
  $linesOut += @{
    text = $line.Text
    bbox = @{ x = [Math]::Round($minX); y = [Math]::Round($minY); width = [Math]::Round([Math]::Max(0, $maxX - $minX)); height = [Math]::Round([Math]::Max(0, $maxY - $minY)) }
    words = $wordsOut
  }
}
$payload = @{
  language = $engine.RecognizerLanguage.LanguageTag
  text = $res.Text
  lines = $linesOut
}
$payload | ConvertTo-Json -Depth 6 -Compress
`;

export class WinRtOcrBackend implements OcrBackendAdapter {
  public readonly id = "winrt-ocr";
  private availableCache: boolean | null = null;

  public async isAvailable(): Promise<boolean> {
    if (process.platform !== "win32") return false;
    if (this.availableCache !== null) return this.availableCache;
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Add-Type -AssemblyName System.Runtime.WindowsRuntime; [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null; if ([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages.Count -gt 0) { 'OK' }",
        ],
        { timeout: 4500 },
      );
      this.availableCache = stdout.includes("OK");
      return this.availableCache;
    } catch {
      this.availableCache = false;
      return false;
    }
  }

  public async recognize(
    imageBuffer: Buffer,
    language = "en-US",
  ): Promise<OcrResult> {
    const started = Date.now();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nerune-ocr-"));
    const imgPath = path.join(tmpDir, `${crypto.randomUUID()}.png`);
    const scriptPath = path.join(tmpDir, "run-ocr.ps1");
    try {
      await fs.writeFile(imgPath, imageBuffer);
      await fs.writeFile(scriptPath, WINRT_OCR_SCRIPT, "utf8");
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          scriptPath,
          "-ImgPath",
          imgPath,
          "-LangTag",
          language,
        ],
        { timeout: 10000, maxBuffer: 2 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout.trim() || "{}") as {
        language?: string;
        text?: string;
        lines?: OcrLine[];
      };
      return {
        engine: this.id,
        language: parsed.language || language,
        text: parsed.text || "",
        lines: Array.isArray(parsed.lines) ? parsed.lines : [],
        durationMs: Math.max(0, Date.now() - started),
      };
    } catch (err) {
      throw new ToolLibrarySecurityError(
        "ocr_execution_failed",
        err instanceof Error ? err.message : "WinRT OCR execution failed.",
        500,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export class TesseractCliOcrBackend implements OcrBackendAdapter {
  public readonly id = "tesseract";
  private availableCache: boolean | null = null;

  public async isAvailable(): Promise<boolean> {
    if (this.availableCache !== null) return this.availableCache;
    try {
      await execFileAsync("tesseract", ["--version"], { timeout: 2500 });
      this.availableCache = true;
      return true;
    } catch {
      this.availableCache = false;
      return false;
    }
  }

  public async recognize(
    imageBuffer: Buffer,
    language = "eng",
  ): Promise<OcrResult> {
    const started = Date.now();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "nerune-tess-"));
    const imgPath = path.join(tmpDir, `${crypto.randomUUID()}.png`);
    const tessLang = language.toLowerCase().startsWith("en") ? "eng" : "eng";
    try {
      await fs.writeFile(imgPath, imageBuffer);
      const { stdout } = await execFileAsync(
        "tesseract",
        [imgPath, "stdout", "-l", tessLang, "tsv"],
        { timeout: 10000, maxBuffer: 2 * 1024 * 1024 },
      );
      const linesMap = new Map<string, OcrWord[]>();
      const rows = stdout.split(/\r?\n/).slice(1);
      for (const row of rows) {
        const cols = row.split("\t");
        if (cols.length < 12) continue;
        const text = (cols[11] || "").trim();
        if (!text) continue;
        const lineKey = `${cols[1]}:${cols[2]}:${cols[3]}:${cols[4]}`;
        const word: OcrWord = {
          text,
          bbox: {
            x: Number(cols[6] || 0),
            y: Number(cols[7] || 0),
            width: Number(cols[8] || 0),
            height: Number(cols[9] || 0),
          },
        };
        const arr = linesMap.get(lineKey) ?? [];
        arr.push(word);
        linesMap.set(lineKey, arr);
      }
      const lines: OcrLine[] = Array.from(linesMap.values()).map((words) => {
        const minX = Math.min(...words.map((w) => w.bbox.x));
        const minY = Math.min(...words.map((w) => w.bbox.y));
        const maxX = Math.max(...words.map((w) => w.bbox.x + w.bbox.width));
        const maxY = Math.max(...words.map((w) => w.bbox.y + w.bbox.height));
        return {
          text: words.map((w) => w.text).join(" "),
          bbox: {
            x: minX,
            y: minY,
            width: Math.max(0, maxX - minX),
            height: Math.max(0, maxY - minY),
          },
          words,
        };
      });
      return {
        engine: this.id,
        language,
        text: lines.map((l) => l.text).join("\n"),
        lines,
        durationMs: Math.max(0, Date.now() - started),
      };
    } catch (err) {
      throw new ToolLibrarySecurityError(
        "ocr_execution_failed",
        err instanceof Error ? err.message : "Tesseract OCR failed.",
        500,
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export class OcrService {
  private readonly backends: OcrBackendAdapter[];

  constructor(backends?: OcrBackendAdapter[]) {
    this.backends = backends ?? [
      new WinRtOcrBackend(),
      new TesseractCliOcrBackend(),
    ];
  }

  public async getStatus(): Promise<{
    available: boolean;
    engine: string | null;
    status: "ready" | "needs-config";
    reason?: string;
  }> {
    for (const b of this.backends) {
      if (await b.isAvailable()) {
        return { available: true, engine: b.id, status: "ready" };
      }
    }
    return {
      available: false,
      engine: null,
      status: "needs-config",
      reason:
        "No real OCR engine (Windows.Media.Ocr or Tesseract CLI) is available on this host.",
    };
  }

  public async recognize(
    imageBuffer: Buffer,
    language = "en-US",
  ): Promise<OcrResult> {
    for (const b of this.backends) {
      if (await b.isAvailable()) {
        return b.recognize(imageBuffer, language);
      }
    }
    throw new ToolLibrarySecurityError(
      "ocr_backend_unavailable",
      "Real OCR engine is not configured or unavailable on this system (needs-config).",
      503,
      "Enable Windows OCR language support or install Tesseract CLI.",
    );
  }
}
