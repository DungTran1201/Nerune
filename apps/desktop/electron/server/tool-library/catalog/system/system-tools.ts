import os from "node:os";
import { SOLARIS_SYSTEM_TOOL_DEFINITIONS } from "@vrm/shared";
import {
  collectHostHardwareProbe,
  readDiskStats,
  readLinuxAvailableRamGb,
  runCommandWithTimeout,
} from "../../../services/hardware-evaluator.service.js";
import type { SolarisToolRegistration } from "../../infrastructure/tool-definition-registry.js";

const defById = new Map(SOLARIS_SYSTEM_TOOL_DEFINITIONS.map((d) => [d.id, d]));
const SYSTEM_INFO_DEF = defById.get("system_info")!;
const RESOURCE_MONITOR_DEF = defById.get("resource_monitor")!;
const PROCESS_INSPECTOR_DEF = defById.get("process_inspector")!;

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 ** 3;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function sampleCpuTotals(): { idle: number; total: number } {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

async function measureHostCpuPercent(windowMs: number): Promise<number | null> {
  const start = sampleCpuTotals();
  if (start.total <= 0) return null;
  await new Promise((resolve) => setTimeout(resolve, windowMs));
  const end = sampleCpuTotals();
  const totalDelta = end.total - start.total;
  const idleDelta = end.idle - start.idle;
  if (totalDelta <= 0) return null;
  const busyPct = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.max(0, Math.min(100, round2(busyPct)));
}

export interface ProcessEntry {
  pid: number;
  name: string;
  memoryMb: number;
  cpuSeconds: number | null;
  status: string;
}

async function queryOsProcesses(timeoutMs: number): Promise<{
  source: "os_process_table" | "node_process_fallback";
  entries: ProcessEntry[];
}> {
  if (process.platform === "win32") {
    const out = await runCommandWithTimeout(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-Process | Select-Object Id,ProcessName,CPU,WorkingSet64,Responding | ConvertTo-Json -Compress",
      ],
      timeoutMs,
    );
    if (out) {
      try {
        const parsed = JSON.parse(out);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const entries: ProcessEntry[] = list
          .filter((item) => item && typeof item.Id === "number")
          .map((item) => ({
            pid: Number(item.Id),
            name: String(item.ProcessName || "unknown"),
            memoryMb: round2(Number(item.WorkingSet64 || 0) / BYTES_PER_MB),
            cpuSeconds:
              typeof item.CPU === "number" && Number.isFinite(item.CPU)
                ? round2(item.CPU)
                : null,
            status: item.Responding === false ? "not_responding" : "running",
          }));
        if (entries.length > 0) {
          return { source: "os_process_table", entries };
        }
      } catch {
        // fallback below
      }
    }
  } else {
    const out = await runCommandWithTimeout(
      "ps",
      ["-eo", "pid,comm,%cpu,rss,stat"],
      timeoutMs,
    );
    if (out) {
      const lines = out.split(/\r?\n/).slice(1);
      const entries: ProcessEntry[] = [];
      for (const line of lines) {
        const m = line
          .trim()
          .match(/^(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)/);
        if (!m) continue;
        entries.push({
          pid: Number(m[1]),
          name: m[2]!,
          cpuSeconds: Number(m[3]),
          memoryMb: round2((Number(m[4]) * 1024) / BYTES_PER_MB),
          status: m[5]!,
        });
      }
      if (entries.length > 0) {
        return { source: "os_process_table", entries };
      }
    }
  }

  return {
    source: "node_process_fallback",
    entries: [
      {
        pid: process.pid,
        name: process.title || "node",
        memoryMb: round2(process.memoryUsage().rss / BYTES_PER_MB),
        cpuSeconds: round2(process.uptime()),
        status: "running",
      },
    ],
  };
}

export const SOLARIS_SYSTEM_TOOLS: SolarisToolRegistration[] = [
  {
    definition: SYSTEM_INFO_DEF,
    handler: async (args, config) => {
      const section = typeof args.section === "string" ? args.section : "all";
      const includeHardware =
        args.includeHardwareProbe !== false &&
        section !== "os" &&
        section !== "cpu" &&
        section !== "memory";
      const includeHostname = config.includeHostname !== false;
      const includeGpuProbe = config.includeGpuProbe !== false;

      const cpus = os.cpus() || [];
      const osInfo = {
        platform: process.platform,
        type: os.type(),
        release: os.release(),
        arch: process.arch,
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(os.uptime()),
        ...(includeHostname ? { hostname: os.hostname() } : {}),
      };
      const cpuInfo = {
        model: cpus[0]?.model?.trim() || "Unknown CPU",
        architecture: process.arch,
        logicalCores: Math.max(1, cpus.length),
        speedMhz: cpus[0]?.speed || null,
        endianness: os.endianness(),
      };
      const totalRamGb = round2(os.totalmem() / BYTES_PER_GB);
      const freeRamGb = round2(os.freemem() / BYTES_PER_GB);
      const memoryInfo = {
        totalGb: totalRamGb,
        freeGb: freeRamGb,
        usedGb: round2(Math.max(0, totalRamGb - freeRamGb)),
      };

      let hardwareProbe: Record<string, unknown> | undefined;
      if (includeHardware && (section === "all" || section === "hardware")) {
        const probe = await collectHostHardwareProbe(os.homedir());
        hardwareProbe = {
          diskMount: probe.targetDir,
          freeDiskGb: probe.freeDiskGb,
          totalDiskGb: probe.totalDiskGb,
          gpu: includeGpuProbe
            ? probe.gpu
            : {
                detected: false,
                name: "Disabled by configuration",
                backend: "cpu",
                vramGb: 0,
              },
        };
      }

      if (section === "os") return { os: osInfo };
      if (section === "cpu") return { cpu: cpuInfo };
      if (section === "memory") return { memory: memoryInfo };
      if (section === "hardware") return { hardware: hardwareProbe ?? {} };

      return {
        os: osInfo,
        cpu: cpuInfo,
        memory: memoryInfo,
        ...(hardwareProbe ? { hardware: hardwareProbe } : {}),
      };
    },
  },
  {
    definition: RESOURCE_MONITOR_DEF,
    handler: async (args, config) => {
      const maxWin =
        typeof config.defaultSampleWindowMs === "number"
          ? Math.max(50, Math.min(1000, config.defaultSampleWindowMs))
          : 300;
      const requestedWin =
        typeof args.sampleWindowMs === "number" ? args.sampleWindowMs : 150;
      const sampleWindowMs = Math.max(
        50,
        Math.min(maxWin, Math.round(requestedWin)),
      );

      const cpuUtilizationPct = await measureHostCpuPercent(sampleWindowMs);
      const totalMb = Math.max(1, Math.round(os.totalmem() / BYTES_PER_MB));
      const freeGbRaw = os.freemem() / BYTES_PER_GB;
      const availGb = await readLinuxAvailableRamGb(freeGbRaw);
      const availableMb = Math.min(
        totalMb,
        Math.max(0, Math.round(availGb * 1024)),
      );
      const usedMb = Math.max(0, totalMb - availableMb);
      const usedPct = round2((usedMb / totalMb) * 100);

      const includeDisk = args.includeDisk !== false;
      const diskTargetPath =
        config.diskTarget === "cwd" ? process.cwd() : os.homedir();
      const disk = includeDisk ? await readDiskStats(diskTargetPath) : null;

      const allowGpu =
        config.enableGpuProbe !== false && args.includeGpu !== false;
      let gpu: Record<string, unknown> = {
        detected: false,
        available: false,
        reason: allowGpu
          ? "Live GPU telemetry unavailable (no NVIDIA SMI probe)"
          : "GPU probe disabled for this run",
      };

      if (
        allowGpu &&
        process.env.YCW_SKIP_GPU_PROBE !== "1" &&
        process.env.VITEST !== "true"
      ) {
        const out = await runCommandWithTimeout(
          "nvidia-smi",
          [
            "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu",
            "--format=csv,noheader,nounits",
          ],
          1200,
        );
        if (out) {
          const parts = (out.split(/\r?\n/)[0] || "")
            .split(",")
            .map((p) => p.trim());
          const vramTotalMb = Number(parts[3]);
          if (
            parts.length >= 4 &&
            Number.isFinite(vramTotalMb) &&
            vramTotalMb > 0
          ) {
            const util = Number(parts[1]);
            const vramUsedMb = Number(parts[2]);
            const tempC =
              parts[4] !== undefined ? Number(parts[4]) : Number.NaN;
            gpu = {
              detected: true,
              available: true,
              name: parts[0] || "NVIDIA GPU",
              utilizationPct: Number.isFinite(util) ? util : null,
              vramUsedMb: Number.isFinite(vramUsedMb) ? vramUsedMb : null,
              vramTotalMb,
              temperatureC: Number.isFinite(tempC) ? tempC : null,
            };
          }
        }
      }

      return {
        timestamp: new Date().toISOString(),
        cpu: {
          model: os.cpus()[0]?.model?.trim() || "Unknown CPU",
          logicalCores: Math.max(1, os.cpus().length),
          utilizationPct: cpuUtilizationPct,
          sampleWindowMs,
          loadAverage: process.platform === "win32" ? null : os.loadavg(),
        },
        ram: {
          totalMb,
          usedMb,
          availableMb,
          usedPct,
          processRssMb: round2(process.memoryUsage().rss / BYTES_PER_MB),
        },
        ...(disk
          ? {
              disk: {
                mountPath: diskTargetPath,
                totalGb: disk.totalGb,
                freeGb: disk.freeGb,
                usedGb: round2(Math.max(0, disk.totalGb - disk.freeGb)),
                usedPct:
                  disk.totalGb > 0
                    ? round2(
                        ((disk.totalGb - disk.freeGb) / disk.totalGb) * 100,
                      )
                    : 0,
              },
            }
          : {}),
        gpu,
      };
    },
  },
  {
    definition: PROCESS_INSPECTOR_DEF,
    handler: async (args, config) => {
      const maxResults =
        typeof config.maxResults === "number"
          ? Math.max(1, Math.min(50, Math.floor(config.maxResults)))
          : 25;
      const requestedLimit =
        typeof args.limit === "number" ? Math.floor(args.limit) : 12;
      const limit = Math.max(1, Math.min(maxResults, requestedLimit));
      const timeoutMs =
        typeof config.timeoutMs === "number"
          ? Math.max(500, Math.min(5000, Math.floor(config.timeoutMs)))
          : 2500;
      const sortBy = typeof args.sortBy === "string" ? args.sortBy : "memory";
      const nameFilter =
        typeof args.nameFilter === "string"
          ? args.nameFilter.trim().slice(0, 64).toLowerCase()
          : "";

      const raw = await queryOsProcesses(timeoutMs);
      let list = raw.entries;
      if (nameFilter) {
        list = list.filter((p) => p.name.toLowerCase().includes(nameFilter));
      }

      list = [...list].sort((a, b) => {
        if (sortBy === "cpu")
          return (b.cpuSeconds ?? -1) - (a.cpuSeconds ?? -1);
        if (sortBy === "pid") return a.pid - b.pid;
        if (sortBy === "name") return a.name.localeCompare(b.name);
        return b.memoryMb - a.memoryMb;
      });

      const sliced = list.slice(0, limit);
      return {
        source: raw.source,
        totalMatched: list.length,
        count: sliced.length,
        processes: sliced,
      };
    },
  },
];
