import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  HardwareAccelerator,
  HardwareCheckItem,
  HardwareEvaluationReport,
  HardwareTier,
  LocalModelEligibility,
  LocalModelId,
} from "@vrm/platform-contracts";
import { LOCAL_QWEN3_MODELS } from "@vrm/shared";

export interface HardwareProbeData {
  cpuModel: string;
  logicalCores: number;
  physicalCores: number;
  arch: string;
  speedMhz: number;
  totalRamGb: number;
  freeRamGb: number;
  availableRamGb: number;
  targetDir: string;
  freeDiskGb: number;
  totalDiskGb: number;
  gpu: {
    detected: boolean;
    name: string;
    vramGb: number;
    backend: HardwareAccelerator;
    driverVersion?: string;
  };
}

const BYTES_PER_GB = 1024 ** 3;
// Allow minor OS/BIOS reserved memory variance (e.g. 8 GB physical reporting 7.75 GB usable).
const RAM_RESERVE_TOLERANCE_GB = 0.3;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function findExistingParent(dirPath: string): string {
  let current = path.resolve(dirPath);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export async function readDiskStats(
  targetDir: string,
): Promise<{ freeGb: number; totalGb: number }> {
  try {
    const probePath = findExistingParent(targetDir);
    const stats = await fsp.statfs(probePath);
    const bsize = Number(stats.bsize || 4096);
    const freeBytes = Number(stats.bavail ?? stats.bfree ?? 0) * bsize;
    const totalBytes = Number(stats.blocks ?? 0) * bsize;
    return {
      freeGb: round2(freeBytes / BYTES_PER_GB),
      totalGb: round2(totalBytes / BYTES_PER_GB),
    };
  } catch {
    return { freeGb: 0, totalGb: 0 };
  }
}

export async function readLinuxAvailableRamGb(
  fallbackFreeGb: number,
): Promise<number> {
  if (process.platform !== "linux") return fallbackFreeGb;
  try {
    const raw = await fsp.readFile("/proc/meminfo", "utf8");
    const match = raw.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    if (match && match[1]) {
      return round2((Number(match[1]) * 1024) / BYTES_PER_GB);
    }
  } catch {
    // ignore
  }
  return fallbackFreeGb;
}

export function runCommandWithTimeout(
  cmd: string,
  args: string[],
  timeoutMs = 1500,
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

async function detectGpu(
  totalRamGb: number,
): Promise<HardwareProbeData["gpu"]> {
  if (process.env.YCW_SKIP_GPU_PROBE === "1" || process.env.VITEST === "true") {
    return {
      detected: false,
      name: "CPU Only",
      vramGb: 0,
      backend: "cpu",
    };
  }

  // 1. Check NVIDIA CUDA GPU via nvidia-smi (cross-platform)
  const nvidiaOut = await runCommandWithTimeout("nvidia-smi", [
    "--query-gpu=name,memory.total,driver_version",
    "--format=csv,noheader,nounits",
  ]);
  if (nvidiaOut) {
    const firstLine = nvidiaOut.split(/\r?\n/)[0] || "";
    const parts = firstLine.split(",").map((p) => p.trim());
    if (parts.length >= 2) {
      const vramMb = Number(parts[1]);
      if (Number.isFinite(vramMb) && vramMb > 0) {
        return {
          detected: true,
          name: parts[0] || "NVIDIA GPU",
          vramGb: round2(vramMb / 1024),
          backend: "cuda",
          driverVersion: parts[2] || undefined,
        };
      }
    }
  }

  // 2. macOS Apple Silicon Metal unified memory
  if (process.platform === "darwin" && process.arch === "arm64") {
    return {
      detected: true,
      name: "Apple Silicon Unified GPU",
      vramGb: round2(totalRamGb * 0.7),
      backend: "metal",
    };
  }

  // 3. Windows non-NVIDIA adapter probe
  if (process.platform === "win32") {
    const psOut = await runCommandWithTimeout("powershell", [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress",
    ]);
    if (psOut) {
      try {
        const parsed = JSON.parse(psOut) as {
          Name?: string;
          AdapterRAM?: number;
          DriverVersion?: string;
        };
        if (parsed?.Name) {
          const ramBytes = Number(parsed.AdapterRAM || 0);
          const vramGb =
            Number.isFinite(ramBytes) && ramBytes > 0
              ? round2(ramBytes / BYTES_PER_GB)
              : 0;
          const isDiscrete = !/microsoft basic|vmware|virtualbox|remote/i.test(
            parsed.Name,
          );
          return {
            detected: isDiscrete,
            name: parsed.Name,
            vramGb,
            backend: isDiscrete && vramGb >= 2 ? "vulkan" : "cpu",
            driverVersion: parsed.DriverVersion,
          };
        }
      } catch {
        // ignore JSON parse failure
      }
    }
  }

  return {
    detected: false,
    name: "CPU Only",
    vramGb: 0,
    backend: "cpu",
  };
}

export async function collectHostHardwareProbe(
  targetDir: string,
): Promise<HardwareProbeData> {
  const cpus = os.cpus() || [];
  const logicalCores = Math.max(1, cpus.length || 1);
  const physicalCores = Math.max(1, Math.floor(logicalCores / 2));
  const totalRamGb = round2(os.totalmem() / BYTES_PER_GB);
  const freeRamGb = round2(os.freemem() / BYTES_PER_GB);
  const availableRamGb = await readLinuxAvailableRamGb(freeRamGb);
  const disk = await readDiskStats(targetDir);
  const gpu = await detectGpu(totalRamGb);

  return {
    cpuModel: cpus[0]?.model?.trim() || "Unknown CPU",
    logicalCores,
    physicalCores,
    arch: process.arch,
    speedMhz: cpus[0]?.speed || 0,
    totalRamGb,
    freeRamGb,
    availableRamGb,
    targetDir,
    freeDiskGb: disk.freeGb,
    totalDiskGb: disk.totalGb,
    gpu,
  };
}

/**
 * Pure deterministic hardware evaluator against curated Qwen3 model requirements.
 */
export function evaluateHardwareAgainstCatalog(
  probe: HardwareProbeData,
): HardwareEvaluationReport {
  const eligibilityMap = {} as Record<LocalModelId, LocalModelEligibility>;

  for (const model of LOCAL_QWEN3_MODELS) {
    const req = model.requirements;
    const is64Bit = probe.arch === "x64" || probe.arch === "arm64";
    const ramPassed =
      probe.totalRamGb + RAM_RESERVE_TOLERANCE_GB >= req.minRamGb;
    const freeRamPassed = probe.availableRamGb >= req.minFreeRamGb;
    const diskPassed = probe.freeDiskGb >= req.minDiskGb;
    const cpuPassed = probe.logicalCores >= req.minCpuCores;

    const checks: HardwareCheckItem[] = [
      {
        metric: "arch",
        label: "CPU Architecture",
        passed: is64Bit,
        required: "64-bit (x64 / arm64)",
        actual: probe.arch,
        message: is64Bit
          ? `64-bit architecture (${probe.arch}) supported`
          : `Unsupported architecture (${probe.arch}); 64-bit OS required`,
      },
      {
        metric: "ram",
        label: "Total System RAM",
        passed: ramPassed,
        required: `${req.minRamGb} GB`,
        actual: `${probe.totalRamGb} GB`,
        message: ramPassed
          ? `System RAM (${probe.totalRamGb} GB) meets ${req.minRamGb} GB minimum`
          : `Insufficient total RAM: ${probe.totalRamGb} GB detected, requires >= ${req.minRamGb} GB`,
      },
      {
        metric: "free_ram",
        label: "Available Memory",
        passed: freeRamPassed,
        required: `${req.minFreeRamGb} GB free`,
        actual: `${probe.availableRamGb} GB free`,
        message: freeRamPassed
          ? `Available RAM (${probe.availableRamGb} GB) can load model weights`
          : `Low free memory: ${probe.availableRamGb} GB available, requires >= ${req.minFreeRamGb} GB free`,
      },
      {
        metric: "disk",
        label: "Free Disk Space",
        passed: diskPassed,
        required: `${req.minDiskGb} GB free`,
        actual: `${probe.freeDiskGb} GB free`,
        message: diskPassed
          ? `Storage (${probe.freeDiskGb} GB free) meets ${req.minDiskGb} GB requirement`
          : `Insufficient disk space: ${probe.freeDiskGb} GB free, requires >= ${req.minDiskGb} GB`,
      },
      {
        metric: "cpu",
        label: "CPU Logical Cores",
        passed: cpuPassed,
        required: `${req.minCpuCores} cores`,
        actual: `${probe.logicalCores} cores`,
        message: cpuPassed
          ? `${probe.logicalCores} logical CPU cores detected`
          : `Insufficient CPU cores: ${probe.logicalCores} detected, requires >= ${req.minCpuCores}`,
      },
    ];

    const blockingReasons = checks
      .filter((c) => !c.passed)
      .map((c) => c.message);
    const eligible = blockingReasons.length === 0;

    const warnings: string[] = [];
    if (eligible && !probe.gpu.detected) {
      warnings.push(
        "No discrete GPU detected; inference will run on CPU (slower token generation).",
      );
    } else if (
      eligible &&
      probe.gpu.detected &&
      probe.gpu.vramGb < req.recommendedVramGb
    ) {
      warnings.push(
        `GPU VRAM (${probe.gpu.vramGb} GB) is below ${req.recommendedVramGb} GB; partial CPU offload will be used.`,
      );
    }

    const meetsRecommended =
      eligible &&
      ((probe.totalRamGb + RAM_RESERVE_TOLERANCE_GB >= req.recommendedRamGb &&
        probe.logicalCores >= req.minCpuCores * 2) ||
        (probe.gpu.detected && probe.gpu.vramGb >= req.recommendedVramGb));

    const tier: LocalModelEligibility["tier"] = !eligible
      ? "incompatible"
      : meetsRecommended
        ? "recommended"
        : "compatible";

    const throughputProfiles: Record<
      LocalModelId,
      { cpuSlope: number; cpuMin: number; cpuMax: number; gpuTps: number }
    > = {
      "qwen3-0.6b": { cpuSlope: 3.5, cpuMin: 8, cpuMax: 45, gpuTps: 65 },
      "qwen3-0.6b-base": { cpuSlope: 3.5, cpuMin: 8, cpuMax: 45, gpuTps: 65 },
      "qwen3-1.7b": { cpuSlope: 1.6, cpuMin: 4, cpuMax: 24, gpuTps: 40 },
      "qwen3-4b-instruct-2507": {
        cpuSlope: 0.9,
        cpuMin: 2,
        cpuMax: 14,
        gpuTps: 28,
      },
    };
    const profile = throughputProfiles[model.id];
    const baseCpuTps = Math.min(
      profile.cpuMax,
      Math.max(profile.cpuMin, probe.logicalCores * profile.cpuSlope),
    );
    const gpuBoost =
      probe.gpu.detected && probe.gpu.vramGb >= req.recommendedVramGb
        ? profile.gpuTps
        : 0;
    const estimatedTokensPerSec = eligible
      ? Math.round(Math.max(baseCpuTps, gpuBoost))
      : 0;

    eligibilityMap[model.id] = {
      modelId: model.id,
      eligible,
      tier,
      estimatedTokensPerSec,
      checks,
      blockingReasons,
      warnings,
    };
  }

  let overallTier: HardwareTier = "insufficient";
  if (
    eligibilityMap["qwen3-4b-instruct-2507"].tier === "recommended" ||
    eligibilityMap["qwen3-1.7b"].tier === "recommended"
  ) {
    overallTier = "high";
  } else if (eligibilityMap["qwen3-1.7b"].eligible) {
    overallTier = "standard";
  } else if (eligibilityMap["qwen3-0.6b"].eligible) {
    overallTier = "entry";
  }

  return {
    evaluatedAt: new Date().toISOString(),
    cpu: {
      model: probe.cpuModel,
      logicalCores: probe.logicalCores,
      physicalCores: probe.physicalCores,
      arch: probe.arch,
      speedMhz: probe.speedMhz,
    },
    memory: {
      totalGb: probe.totalRamGb,
      freeGb: probe.freeRamGb,
      availableGb: probe.availableRamGb,
    },
    storage: {
      targetDir: probe.targetDir,
      freeGb: probe.freeDiskGb,
      totalGb: probe.totalDiskGb,
    },
    gpu: probe.gpu,
    accelerator: probe.gpu.backend,
    overallTier,
    modelEligibility: eligibilityMap,
  };
}

export class HardwareEvaluatorService {
  private cachedReport: HardwareEvaluationReport | null = null;

  constructor(
    private readonly defaultModelsDir: string,
    private readonly probeFn: (
      targetDir: string,
    ) => Promise<HardwareProbeData> = collectHostHardwareProbe,
  ) {}

  public async evaluate(options?: {
    modelsDir?: string;
    forceRefresh?: boolean;
  }): Promise<HardwareEvaluationReport> {
    if (this.cachedReport && !options?.forceRefresh) {
      return this.cachedReport;
    }
    const targetDir = options?.modelsDir || this.defaultModelsDir;
    const probe = await this.probeFn(targetDir);
    const report = evaluateHardwareAgainstCatalog(probe);
    this.cachedReport = report;
    return report;
  }

  public getCachedReport(): HardwareEvaluationReport | null {
    return this.cachedReport;
  }
}
