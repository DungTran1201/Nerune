<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { LocalResourceTelemetrySnapshot } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const props = withDefaults(
  defineProps<{
    liveIntervalMs?: number;
  }>(),
  {
    liveIntervalMs: 2500,
  },
);

interface TelemetrySample {
  label: string;
  ramPct: number;
  gpuPct: number;
  sidecarRssMb: number;
}

const MAX_SAMPLES = 24;

const store = useAppStore();
const liveAutoRefresh = ref(true);
const unloadingNow = ref(false);
const samples = ref<TelemetrySample[]>([]);
const hoveredSampleIdx = ref<number | null>(null);

const snapshot = computed<LocalResourceTelemetrySnapshot | null>(
  () => store.state.localResourceTelemetry,
);

const residentModels = computed(
  () => snapshot.value?.runtime.loadedLocalModels || [],
);

function formatMbToGbOrMb(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return "0 MB";
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function fileBaseName(fullPath: string): string {
  const parts = fullPath.split(/[\\/]/);
  return parts[parts.length - 1] || fullPath;
}

function pushSample(snap: LocalResourceTelemetrySnapshot) {
  const d = new Date(snap.timestamp);
  const label = Number.isNaN(d.getTime())
    ? "--:--"
    : d.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
  const gpuMetric =
    snap.gpu.utilizationPct !== null
      ? snap.gpu.utilizationPct
      : snap.gpu.vramUsedMb !== null && snap.gpu.vramTotalMb > 0
        ? Math.round((snap.gpu.vramUsedMb / snap.gpu.vramTotalMb) * 100)
        : Math.min(100, Math.round(snap.runtime.cpuPercent));

  const next = [
    ...samples.value,
    {
      label,
      ramPct: Math.min(100, Math.max(0, Math.round(snap.ram.usedPct))),
      gpuPct: Math.min(100, Math.max(0, gpuMetric)),
      sidecarRssMb: snap.ram.sidecarRssMb,
    },
  ];
  samples.value =
    next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
}

watch(
  snapshot,
  (next) => {
    if (next) {
      pushSample(next);
    }
  },
  { immediate: true },
);

// SVG Sparkline Geometry
const CHART_W = 640;
const CHART_H = 156;
const PAD = { top: 14, right: 16, bottom: 24, left: 36 };
const PLOT_W = CHART_W - PAD.left - PAD.right;
const PLOT_H = CHART_H - PAD.top - PAD.bottom;

const chartPoints = computed(() => {
  const list = samples.value;
  if (list.length === 0) return [];
  return list.map((s, idx) => {
    const x =
      list.length === 1
        ? PAD.left + PLOT_W / 2
        : PAD.left + (idx / (list.length - 1)) * PLOT_W;
    const yRam = PAD.top + PLOT_H - (s.ramPct / 100) * PLOT_H;
    const yGpu = PAD.top + PLOT_H - (s.gpuPct / 100) * PLOT_H;
    return {
      ...s,
      idx,
      x,
      yRam,
      yGpu,
      showLabel:
        list.length <= 6 ||
        idx === 0 ||
        idx === list.length - 1 ||
        idx % Math.ceil(list.length / 4) === 0,
    };
  });
});

const ramPolyline = computed(() =>
  chartPoints.value
    .map((p) => `${p.x.toFixed(1)},${p.yRam.toFixed(1)}`)
    .join(" "),
);

const gpuPolyline = computed(() =>
  chartPoints.value
    .map((p) => `${p.x.toFixed(1)},${p.yGpu.toFixed(1)}`)
    .join(" "),
);

const ramAreaPath = computed(() => {
  const pts = chartPoints.value;
  if (pts.length === 0) return "";
  const bottom = PAD.top + PLOT_H;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const line = pts
    .map((p) => `L ${p.x.toFixed(1)} ${p.yRam.toFixed(1)}`)
    .join(" ");
  return `M ${first.x.toFixed(1)} ${bottom} ${line} L ${last.x.toFixed(1)} ${bottom} Z`;
});

const hoveredSample = computed(() =>
  hoveredSampleIdx.value !== null
    ? chartPoints.value[hoveredSampleIdx.value] || null
    : null,
);

const vramUsedPct = computed(() => {
  const gpu = snapshot.value?.gpu;
  if (!gpu || gpu.vramUsedMb === null || gpu.vramTotalMb <= 0) return null;
  return Math.min(100, Math.round((gpu.vramUsedMb / gpu.vramTotalMb) * 100));
});

let pollTimer: ReturnType<typeof setInterval> | null = null;

function startPolling() {
  stopPolling();
  if (!liveAutoRefresh.value) return;
  pollTimer = setInterval(() => {
    if (store.state.isAuthenticated && !store.state.isGuest) {
      void store.fetchLocalResourceTelemetry(true);
    }
  }, props.liveIntervalMs);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

watch(liveAutoRefresh, () => {
  startPolling();
});

onMounted(() => {
  if (store.state.isAuthenticated && !store.state.isGuest) {
    void store.fetchLocalResourceTelemetry();
  }
  startPolling();
});

onUnmounted(() => {
  stopPolling();
});

async function handleRefresh() {
  await store.fetchLocalResourceTelemetry();
}

async function handleReleaseLocalRam() {
  unloadingNow.value = true;
  try {
    await store.unloadLocalModelsNow();
    await store.fetchLocalResourceTelemetry(true);
  } finally {
    unloadingNow.value = false;
  }
}
</script>

<template>
  <section
    id="local-resource-dashboard"
    class="local-res-dashboard"
    aria-label="Local Model Real-Time RAM, GPU, and Storage Monitor"
  >
    <!-- Header Toolbar -->
    <div class="lrd-header">
      <div class="lrd-title-group">
        <AppIcon name="cpu" size="16" />
        <div>
          <h4>Local Model Real-Time Resource Monitor</h4>
          <p class="lrd-sub">
            Live host RAM, GPU/VRAM load, model disk footprint, and resident
            GGUF memory state.
          </p>
        </div>
      </div>

      <div class="lrd-controls">
        <button
          id="local-res-live-toggle"
          type="button"
          :class="['live-pill', { active: liveAutoRefresh }]"
          :aria-pressed="liveAutoRefresh"
          @click="liveAutoRefresh = !liveAutoRefresh"
        >
          <span class="live-dot"></span>
          <span>{{ liveAutoRefresh ? "LIVE 2.5s" : "PAUSED" }}</span>
        </button>

        <button
          id="local-res-refresh-btn"
          type="button"
          class="btn-secondary btn-sm"
          :disabled="store.state.localTelemetryLoading"
          @click="handleRefresh"
        >
          <AppIcon name="refresh" size="13" />
          <span>Refresh</span>
        </button>

        <button
          v-if="residentModels.length > 0"
          id="local-res-unload-btn"
          type="button"
          class="btn-secondary btn-sm"
          :disabled="unloadingNow"
          @click="handleReleaseLocalRam"
        >
          {{ unloadingNow ? "Releasing..." : "Unload Local RAM" }}
        </button>
      </div>
    </div>

    <!-- 3 Live Resource Gauge Cards -->
    <div v-if="snapshot" class="lrd-cards-grid">
      <!-- Card 1: RAM & Runtime Memory -->
      <article id="lrd-ram-card" class="lrd-card">
        <div class="lrd-card-top">
          <span class="lrd-card-label">System &amp; Sidecar RAM</span>
          <span class="lrd-pct-badge font-mono"
            >{{ snapshot.ram.usedPct }}%</span
          >
        </div>
        <div id="lrd-ram-value" class="lrd-card-main font-mono">
          {{ formatMbToGbOrMb(snapshot.ram.usedMb) }} /
          {{ formatMbToGbOrMb(snapshot.ram.totalMb) }}
        </div>
        <div
          class="lrd-bar-track"
          role="progressbar"
          :aria-valuenow="Math.round(snapshot.ram.usedPct)"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="lrd-bar-fill fill-ram"
            :style="{ width: `${Math.min(100, snapshot.ram.usedPct)}%` }"
          ></div>
        </div>
        <div class="lrd-card-meta">
          <span>Control Plane: {{ snapshot.ram.controlPlaneRssMb }} MB</span>
          <span>Sidecar RSS: {{ snapshot.ram.sidecarRssMb }} MB</span>
        </div>
      </article>

      <!-- Card 2: GPU & VRAM -->
      <article id="lrd-gpu-card" class="lrd-card">
        <div class="lrd-card-top">
          <span class="lrd-card-label">
            GPU &amp; VRAM ({{ snapshot.gpu.backend.toUpperCase() }})
          </span>
          <span class="lrd-pct-badge font-mono">
            {{
              snapshot.gpu.utilizationPct !== null
                ? `${snapshot.gpu.utilizationPct}%`
                : snapshot.gpu.detected
                  ? "READY"
                  : "CPU"
            }}
          </span>
        </div>
        <div id="lrd-gpu-value" class="lrd-card-main font-mono">
          <template v-if="snapshot.gpu.vramUsedMb !== null">
            {{ formatMbToGbOrMb(snapshot.gpu.vramUsedMb) }} /
            {{ formatMbToGbOrMb(snapshot.gpu.vramTotalMb) }}
          </template>
          <template v-else-if="snapshot.gpu.vramTotalMb > 0">
            {{ formatMbToGbOrMb(snapshot.gpu.vramTotalMb) }} VRAM
          </template>
          <template v-else> CPU Inference Mode </template>
        </div>
        <div
          class="lrd-bar-track"
          role="progressbar"
          :aria-valuenow="vramUsedPct ?? snapshot.gpu.utilizationPct ?? 0"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="lrd-bar-fill fill-gpu"
            :style="{
              width: `${vramUsedPct ?? snapshot.gpu.utilizationPct ?? 0}%`,
            }"
          ></div>
        </div>
        <div class="lrd-card-meta">
          <span class="truncate-name" :title="snapshot.gpu.name">{{
            snapshot.gpu.name
          }}</span>
          <span v-if="snapshot.gpu.temperatureC !== null">
            {{ snapshot.gpu.temperatureC }}°C
          </span>
          <span v-else>
            {{
              snapshot.gpu.detected ? "Live % via CUDA only" : "No discrete GPU"
            }}
          </span>
        </div>
      </article>

      <!-- Card 3: Model Storage & Disk -->
      <article id="lrd-storage-card" class="lrd-card">
        <div class="lrd-card-top">
          <span class="lrd-card-label">Local Model Storage</span>
          <span class="lrd-pct-badge font-mono">
            {{ snapshot.storage.readyModelsCount }} /
            {{ snapshot.storage.totalModelsCount }} Ready
          </span>
        </div>
        <div id="lrd-storage-value" class="lrd-card-main font-mono">
          {{ formatBytesCompact(snapshot.storage.modelsBytes) }}
        </div>
        <div
          class="lrd-bar-track"
          role="progressbar"
          :aria-valuenow="Math.round(snapshot.storage.usedPct)"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <div
            class="lrd-bar-fill fill-disk"
            :style="{ width: `${Math.min(100, snapshot.storage.usedPct)}%` }"
          ></div>
        </div>
        <div class="lrd-card-meta">
          <span>Disk Free: {{ snapshot.storage.freeGb }} GB</span>
          <span>Total: {{ snapshot.storage.totalGb }} GB</span>
        </div>
      </article>
    </div>

    <div v-else class="lrd-empty-box">
      Sign in to inspect real-time host RAM, GPU/VRAM, and local model runtime
      telemetry.
    </div>

    <!-- Real-Time Rolling Sparkline Chart -->
    <div v-if="chartPoints.length > 0" class="lrd-chart-card">
      <div class="lrd-chart-head">
        <span class="lrd-chart-title">
          Real-Time Utilization Timeline (Last {{ chartPoints.length }} samples)
        </span>
        <div class="lrd-legend">
          <span class="leg-item">
            <span class="leg-dot dot-ram"></span> Host RAM %
          </span>
          <span class="leg-item">
            <span class="leg-dot dot-gpu"></span>
            {{
              snapshot?.gpu.utilizationPct !== null
                ? "GPU Load %"
                : "Sidecar CPU %"
            }}
          </span>
        </div>
      </div>

      <div class="lrd-svg-wrap">
        <svg
          id="local-resource-sparkline"
          :viewBox="`0 0 ${CHART_W} ${CHART_H}`"
          class="lrd-svg"
          role="img"
          aria-label="Real-time local RAM and GPU utilization timeline"
        >
          <g class="lrd-grid">
            <line
              :x1="PAD.left"
              :x2="CHART_W - PAD.right"
              :y1="PAD.top"
              :y2="PAD.top"
            />
            <line
              :x1="PAD.left"
              :x2="CHART_W - PAD.right"
              :y1="PAD.top + PLOT_H / 2"
              :y2="PAD.top + PLOT_H / 2"
            />
            <line
              :x1="PAD.left"
              :x2="CHART_W - PAD.right"
              :y1="PAD.top + PLOT_H"
              :y2="PAD.top + PLOT_H"
            />
          </g>

          <text :x="PAD.left - 6" :y="PAD.top + 4" class="lrd-axis-y">
            100%
          </text>
          <text
            :x="PAD.left - 6"
            :y="PAD.top + PLOT_H / 2 + 4"
            class="lrd-axis-y"
          >
            50%
          </text>
          <text :x="PAD.left - 6" :y="PAD.top + PLOT_H + 4" class="lrd-axis-y">
            0%
          </text>

          <path :d="ramAreaPath" class="lrd-ram-area" />
          <polyline
            v-if="chartPoints.length > 1"
            :points="ramPolyline"
            class="lrd-ram-line"
          />
          <polyline
            v-if="chartPoints.length > 1"
            :points="gpuPolyline"
            class="lrd-gpu-line"
          />

          <g v-for="pt in chartPoints" :key="pt.idx">
            <circle
              :cx="pt.x"
              :cy="pt.yRam"
              r="3"
              class="lrd-dot-ram"
              @mouseenter="hoveredSampleIdx = pt.idx"
              @mouseleave="hoveredSampleIdx = null"
            />
            <circle
              :cx="pt.x"
              :cy="pt.yGpu"
              r="3"
              class="lrd-dot-gpu"
              @mouseenter="hoveredSampleIdx = pt.idx"
              @mouseleave="hoveredSampleIdx = null"
            />
            <text
              v-if="pt.showLabel"
              :x="pt.x"
              :y="CHART_H - 6"
              class="lrd-axis-x"
            >
              {{ pt.label }}
            </text>
          </g>
        </svg>

        <div v-if="hoveredSample" class="lrd-tooltip font-mono">
          {{ hoveredSample.label }} · RAM {{ hoveredSample.ramPct }}% · GPU/CPU
          {{ hoveredSample.gpuPct }}% · Sidecar {{ hoveredSample.sidecarRssMb }}
          MB
        </div>
      </div>
    </div>

    <!-- Resident Local Models in Sidecar RAM -->
    <div v-if="snapshot" id="lrd-resident-strip" class="lrd-resident-box">
      <div class="lrd-resident-head">
        <span>Resident GGUF Models in Sidecar RAM</span>
        <span class="lrd-gateway-tag font-mono">
          {{ snapshot.runtime.gateway }} · {{ snapshot.runtime.sidecarStatus }}
        </span>
      </div>

      <div v-if="residentModels.length > 0" class="lrd-resident-list">
        <div
          v-for="rm in residentModels"
          :key="rm.key"
          class="lrd-resident-item"
        >
          <div class="lrd-resident-info">
            <strong class="font-mono">{{ fileBaseName(rm.modelPath) }}</strong>
            <span class="rm-meta">
              Context: {{ rm.contextLength }} tokens · Idle:
              {{ rm.idleSeconds }}s
            </span>
          </div>
          <span class="rm-badge">LOADED IN RAM</span>
        </div>
      </div>
      <div v-else class="lrd-resident-empty">
        No local GGUF model currently resident in RAM (0 MB active model
        footprint).
      </div>
    </div>
  </section>
</template>

<style scoped>
.local-res-dashboard {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-bottom: 14px;
}

.lrd-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.lrd-title-group {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--text-primary);
}

.lrd-title-group h4 {
  font-size: 0.98rem;
  font-weight: 600;
  margin: 0 0 2px;
}

.lrd-sub {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin: 0;
}

.lrd-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.live-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  border: none;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
}

.live-pill.active {
  background: rgba(16, 185, 129, 0.16);
  color: #34d399;
}

.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.lrd-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}

.lrd-card {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lrd-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.lrd-card-label {
  font-size: 0.76rem;
  color: var(--text-secondary);
  font-weight: 500;
}

.lrd-pct-badge {
  font-size: 0.72rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-primary);
}

.lrd-card-main {
  font-size: 1.05rem;
  font-weight: 700;
  color: var(--text-primary);
}

.lrd-bar-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.22);
  overflow: hidden;
}

.lrd-bar-fill {
  height: 100%;
  transition: width 0.25s ease;
}

.fill-ram {
  background: #38bdf8;
}

.fill-gpu {
  background: #a78bfa;
}

.fill-disk {
  background: #10b981;
}

.lrd-card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.73rem;
  color: var(--text-secondary);
}

.truncate-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 155px;
}

.lrd-chart-card {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lrd-chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.lrd-chart-title {
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-primary);
}

.lrd-legend {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 0.73rem;
  color: var(--text-secondary);
}

.leg-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.leg-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dot-ram {
  background: #38bdf8;
}

.dot-gpu {
  background: #a78bfa;
}

.lrd-svg-wrap {
  position: relative;
}

.lrd-svg {
  width: 100%;
  height: auto;
  display: block;
}

.lrd-grid line {
  stroke: rgba(255, 255, 255, 0.08);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.lrd-axis-y {
  font-size: 10px;
  fill: var(--text-muted, #9ca3af);
  text-anchor: end;
}

.lrd-axis-x {
  font-size: 9px;
  fill: var(--text-muted, #9ca3af);
  text-anchor: middle;
}

.lrd-ram-area {
  fill: rgba(56, 189, 248, 0.12);
}

.lrd-ram-line {
  fill: none;
  stroke: #38bdf8;
  stroke-width: 2;
}

.lrd-gpu-line {
  fill: none;
  stroke: #a78bfa;
  stroke-width: 2;
}

.lrd-dot-ram {
  fill: #38bdf8;
  cursor: pointer;
}

.lrd-dot-gpu {
  fill: #a78bfa;
  cursor: pointer;
}

.lrd-tooltip {
  margin-top: 6px;
  font-size: 0.74rem;
  color: var(--text-primary);
  background: var(--bg-primary);
  padding: 5px 10px;
  border-radius: var(--radius-sm);
}

.lrd-resident-box {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.lrd-resident-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-primary);
}

.lrd-gateway-tag {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.lrd-resident-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lrd-resident-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-primary);
}

.lrd-resident-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.8rem;
}

.rm-meta {
  font-size: 0.73rem;
  color: var(--text-secondary);
}

.rm-badge {
  font-size: 0.68rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.18);
  color: #38bdf8;
}

.lrd-resident-empty,
.lrd-empty-box {
  font-size: 0.78rem;
  color: var(--text-secondary);
}
</style>
