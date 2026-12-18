import os from "node:os";
import type {
  LocalGpuLiveStats,
  LocalResourceTelemetrySnapshot,
} from "@vrm/platform-contracts";
import type { RuntimeLifecycleManager } from "../runtime/runtime-lifecycle.js";
import {
  readDiskStats,
  readLinuxAvailableRamGb,
  runCommandWithTimeout,
  type HardwareEvaluatorService,
} from "./hardware-evaluator.service.js";
import type { LocalModelManagerService } from "./local-model-manager.service.js";

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 ** 3;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type GpuLiveProbeFn = () => Promise<LocalGpuLiveStats | null>;

const GPU_PROBE_CACHE_TTL_MS = 1_500;
let cachedNvidiaProbe: {
  expiresAt: number;
  value: LocalGpuLiveStats | null;
} | null = null;
let inFlightNvidiaProbe: Promise<LocalGpuLiveStats | null> | null = null;

async function probeNvidiaLiveGpu(): Promise<LocalGpuLiveStats | null> {
  if (process.env.YCW_SKIP_GPU_PROBE === "1" || process.env.VITEST === "true") {
    return null;
  }
  const now = Date.now();
  if (cachedNvidiaProbe && cachedNvidiaProbe.expiresAt > now) {
    return cachedNvidiaProbe.value;
  }
  if (inFlightNvidiaProbe) {
    return inFlightNvidiaProbe;
  }

  inFlightNvidiaProbe = (async () => {
    try {
      const out = await runCommandWithTimeout(
        "nvidia-smi",
        [
          "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
          "--format=csv,noheader,nounits",
        ],
        1200,
      );
      if (!out) {
        cachedNvidiaProbe = {
          expiresAt: Date.now() + GPU_PROBE_CACHE_TTL_MS,
          value: null,
        };
        return null;
      }
      const firstLine = out.split(/\r?\n/)[0] || "";
      const parts = firstLine.split(",").map((p) => p.trim());
      if (parts.length < 4) {
        cachedNvidiaProbe = {
          expiresAt: Date.now() + GPU_PROBE_CACHE_TTL_MS,
          value: null,
        };
        return null;
      }

      const util = Number(parts[1]);
      const vramUsed = Number(parts[2]);
      const vramTotal = Number(parts[3]);
      const temp = parts[4] !== undefined ? Number(parts[4]) : Number.NaN;

      if (!Number.isFinite(vramTotal) || vramTotal <= 0) {
        cachedNvidiaProbe = {
          expiresAt: Date.now() + GPU_PROBE_CACHE_TTL_MS,
          value: null,
        };
        return null;
      }

      const value: LocalGpuLiveStats = {
        detected: true,
        name: parts[0] || "NVIDIA GPU",
        backend: "cuda",
        vramTotalMb: Math.round(vramTotal),
        vramUsedMb: Number.isFinite(vramUsed) ? Math.round(vramUsed) : null,
        utilizationPct: Number.isFinite(util)
          ? Math.max(0, Math.min(100, Math.round(util)))
          : null,
        temperatureC: Number.isFinite(temp) ? Math.round(temp) : null,
      };
      cachedNvidiaProbe = {
        expiresAt: Date.now() + GPU_PROBE_CACHE_TTL_MS,
        value,
      };
      return value;
    } finally {
      inFlightNvidiaProbe = null;
    }
  })();

  return inFlightNvidiaProbe;
}

/**
 * Collects live RAM, GPU/VRAM, model disk storage, and Python sidecar residency
 * metrics for the Model Manager Local Resource Dashboard.
 */
export class LocalResourceMonitorService {
  constructor(
    private readonly hardwareEvaluator: HardwareEvaluatorService,
    private readonly localModelManager: LocalModelManagerService,
    private readonly modelsDir: string,
    private readonly gpuLiveProbe?: GpuLiveProbeFn,
  ) {}

  public async collectSnapshot(
    runtime: RuntimeLifecycleManager,
  ): Promise<LocalResourceTelemetrySnapshot> {
    const timestamp = new Date().toISOString();

    // 1. Live Host RAM & Control Plane RSS
    const totalMb = Math.max(1, Math.round(os.totalmem() / BYTES_PER_MB));
    const freeGbRaw = os.freemem() / BYTES_PER_GB;
    const availGb = await readLinuxAvailableRamGb(freeGbRaw);
    const availableMb = Math.min(
      totalMb,
      Math.max(0, Math.round(availGb * 1024)),
    );
    const usedMb = Math.max(0, totalMb - availableMb);
    const usedPct = round1((usedMb / totalMb) * 100);
    const controlPlaneRssMb = round1(process.memoryUsage().rss / BYTES_PER_MB);

    // 2. Live Disk & Installed Local Model Footprint
    const [disk, localList, hwReport] = await Promise.all([
      readDiskStats(this.modelsDir),
      this.localModelManager.listModels(),
      this.hardwareEvaluator.evaluate(),
    ]);

    const readyModels = localList.models.filter((m) => m.status === "ready");
    const modelsBytes = readyModels.reduce(
      (sum, m) =>
        sum + (m.downloadedBytes > 0 ? m.downloadedBytes : m.sizeBytes),
      0,
    );
    const totalDiskGb = Math.max(0, round2(disk.totalGb));
    const freeDiskGb = Math.max(0, round2(disk.freeGb));
    const usedDiskGb = Math.max(0, round2(totalDiskGb - freeDiskGb));
    const diskUsedPct =
      totalDiskGb > 0 ? round1((usedDiskGb / totalDiskGb) * 100) : 0;

    // 3. Live GPU / VRAM Probe (falls back to HardwareEvaluator metadata without fabricating %)
    let gpu: LocalGpuLiveStats | null = this.gpuLiveProbe
      ? await this.gpuLiveProbe().catch(() => null)
      : await probeNvidiaLiveGpu().catch(() => null);

    if (!gpu) {
      gpu = {
        detected: hwReport.gpu.detected,
        name: hwReport.gpu.name,
        backend: hwReport.gpu.backend,
        vramTotalMb: Math.round((hwReport.gpu.vramGb || 0) * 1024),
        vramUsedMb: null,
        utilizationPct: null,
        temperatureC: null,
      };
    }

    // 4. Live Sidecar Health & Resident GGUF Models
    let sidecarStatus = "unavailable";
    let sidecarRssMb = 0;
    let cpuPercent = 0;
    let activeRequests = 0;
    let loadedLocalModels: LocalResourceTelemetrySnapshot["runtime"]["loadedLocalModels"] =
      [];
    let ggufReady = false;
    let safetensorsReady = false;

    try {
      const health = await runtime.gateway.getHealth();
      sidecarStatus = health.status;
      sidecarRssMb = round1(health.rssMb || 0);
      cpuPercent = round1(health.cpuPercent || 0);
      activeRequests = health.activeRequests || 0;
      loadedLocalModels = Array.isArray(health.loadedLocalModels)
        ? health.loadedLocalModels
        : [];
      const caps = Array.isArray(health.capabilities)
        ? health.capabilities
        : [];
      const optionalDeps =
        health.dependencies &&
        typeof health.dependencies.optional === "object" &&
        health.dependencies.optional !== null
          ? (health.dependencies.optional as Record<
              string,
              { available?: boolean } | undefined
            >)
          : undefined;
      ggufReady = Boolean(
        optionalDeps?.["local_gguf"]?.available ||
        caps.includes("local_gguf_inference"),
      );
      safetensorsReady = Boolean(
        optionalDeps?.["local_safetensors"]?.available ||
        caps.includes("local_safetensors_inference"),
      );
    } catch {
      sidecarStatus = runtime.isDisposed() ? "draining" : "unavailable";
    }

    return {
      timestamp,
      ram: {
        totalMb,
        usedMb,
        availableMb,
        usedPct,
        controlPlaneRssMb,
        sidecarRssMb,
      },
      gpu,
      storage: {
        targetDir: this.modelsDir,
        totalGb: totalDiskGb,
        freeGb: freeDiskGb,
        usedGb: usedDiskGb,
        usedPct: diskUsedPct,
        modelsBytes,
        readyModelsCount: readyModels.length,
        totalModelsCount: localList.models.length,
      },
      runtime: {
        gateway: runtime.gateway.name,
        sidecarStatus,
        cpuPercent,
        activeRequests,
        loadedLocalModels,
        localCapabilities: {
          ggufReady,
          safetensorsReady,
        },
      },
    };
  }
}
