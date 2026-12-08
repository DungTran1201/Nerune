<script setup lang="ts">
import { computed, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { VisionDashboardSnapshot } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

withDefaults(
  defineProps<{
    liveCameraActive?: boolean;
  }>(),
  {
    liveCameraActive: false,
  },
);

const store = useAppStore();
const hoveredIndex = ref<number | null>(null);
const resetting = ref(false);

const emptySnapshot: VisionDashboardSnapshot = {
  generatedAt: new Date().toISOString(),
  summary: {
    activeModelId: null,
    activeTask: null,
    isModelLoaded: false,
    executionProvider: null,
    totalFrames: 0,
    droppedFrames: 0,
    dropRatePct: 0,
    currentFps: 0,
    avgFps: 0,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    avgPreprocessMs: 0,
    avgInferenceMs: 0,
    avgPostprocessMs: 0,
    avgDetections: 0,
    lastDetections: 0,
    avgConfidence: 0,
    stabilityScore: 0,
    currentRssMb: 0,
    peakRssMb: 0,
    modelRamMb: 0,
  },
  timeSeries: [],
  classDistribution: [],
  runHistory: [],
};

const dashboard = computed<VisionDashboardSnapshot>(
  () => store.state.visionDashboard || emptySnapshot,
);
const s = computed(() => dashboard.value.summary);

const stageTotalMs = computed(() =>
  Math.max(
    0.01,
    s.value.avgPreprocessMs + s.value.avgInferenceMs + s.value.avgPostprocessMs,
  ),
);

const stagePercentages = computed(() => ({
  pre: Math.round((s.value.avgPreprocessMs / stageTotalMs.value) * 100),
  inf: Math.round((s.value.avgInferenceMs / stageTotalMs.value) * 100),
  post: Math.round((s.value.avgPostprocessMs / stageTotalMs.value) * 100),
}));

// SVG Dual-Series Chart geometry (640 x 190)
const CHART_W = 640;
const CHART_H = 190;
const PAD_L = 40;
const PAD_R = 40;
const PAD_T = 18;
const PAD_B = 28;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

const seriesPoints = computed(() => {
  const pts = dashboard.value.timeSeries;
  if (pts.length === 0) return [];
  const maxLat = Math.max(25, ...pts.map((p) => p.totalMs));
  const maxFps = Math.max(15, ...pts.map((p) => p.fps));
  return pts.map((p, idx) => {
    const x =
      pts.length === 1
        ? PAD_L + PLOT_W / 2
        : PAD_L + (idx / (pts.length - 1)) * PLOT_W;
    const yLat = PAD_T + PLOT_H - (p.totalMs / maxLat) * PLOT_H;
    const yFps = PAD_T + PLOT_H - (p.fps / maxFps) * PLOT_H;
    return {
      ...p,
      idx,
      x,
      yLat,
      yFps,
      showLabel:
        pts.length <= 8 ||
        idx % Math.ceil(pts.length / 6) === 0 ||
        idx === pts.length - 1,
    };
  });
});

const latencyPolyline = computed(() =>
  seriesPoints.value
    .map((p) => `${p.x.toFixed(1)},${p.yLat.toFixed(1)}`)
    .join(" "),
);

const fpsPolyline = computed(() =>
  seriesPoints.value
    .map((p) => `${p.x.toFixed(1)},${p.yFps.toFixed(1)}`)
    .join(" "),
);

const hoveredPoint = computed(() =>
  hoveredIndex.value !== null
    ? seriesPoints.value[hoveredIndex.value] || null
    : null,
);

async function handleCommitAndReset() {
  resetting.value = true;
  try {
    await store.resetVisionEvaluation(true);
  } finally {
    resetting.value = false;
  }
}

function handleExportJson() {
  const blob = new Blob([JSON.stringify(dashboard.value, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `agent-vision-eval-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <section
    id="vision-eval-dashboard"
    class="vision-eval-dashboard"
    aria-label="Real-Time Vision Evaluation Dashboard"
  >
    <div class="eval-header">
      <div class="eval-title-wrap">
        <AppIcon name="diagnostics" size="16" class="eval-icon" />
        <div>
          <h3 class="eval-title">Real-Time Evaluation Dashboard</h3>
          <p class="eval-subtitle">
            Live throughput, latency percentiles, detection confidence &amp; RAM
            telemetry
          </p>
        </div>
        <span
          :class="[
            'eval-live-badge',
            { active: liveCameraActive || s.isModelLoaded },
          ]"
        >
          <span class="eval-dot"></span>
          {{
            liveCameraActive
              ? "LIVE STREAM"
              : s.isModelLoaded
                ? "MODEL READY"
                : "IDLE (0 MB)"
          }}
        </span>
      </div>

      <div class="eval-actions">
        <button
          id="vision-eval-export-btn"
          type="button"
          class="btn-secondary btn-sm"
          :disabled="s.totalFrames === 0 && dashboard.runHistory.length === 0"
          @click="handleExportJson"
        >
          Export JSON
        </button>
        <button
          id="vision-eval-reset-btn"
          type="button"
          class="btn-secondary btn-sm"
          :disabled="resetting || s.totalFrames === 0"
          @click="handleCommitAndReset"
        >
          {{ resetting ? "Saving..." : "Commit Run & Reset" }}
        </button>
      </div>
    </div>

    <!-- KPI Strip -->
    <div class="eval-kpi-grid">
      <article class="kpi-card">
        <span class="kpi-label">Inference FPS</span>
        <strong id="vision-kpi-fps" class="kpi-value">
          {{ s.currentFps.toFixed(1) }}
          <small class="kpi-unit">fps</small>
        </strong>
        <span class="kpi-meta">
          Avg {{ s.avgFps.toFixed(1) }} fps · {{ s.totalFrames }} frames
        </span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Latency (Avg / P95)</span>
        <strong id="vision-kpi-latency" class="kpi-value">
          {{ s.avgLatencyMs.toFixed(1) }}
          <small class="kpi-unit">ms</small>
        </strong>
        <span class="kpi-meta">P95: {{ s.p95LatencyMs.toFixed(1) }} ms</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Detections &amp; Confidence</span>
        <strong id="vision-kpi-detections" class="kpi-value">
          {{ s.lastDetections }}
          <small class="kpi-unit">objs</small>
        </strong>
        <span class="kpi-meta">
          Avg {{ s.avgDetections.toFixed(1) }} · Conf
          {{ Math.round(s.avgConfidence * 100) }}%
        </span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Memory Footprint (RSS)</span>
        <strong id="vision-kpi-ram" class="kpi-value">
          {{ s.currentRssMb.toFixed(1) }}
          <small class="kpi-unit">MB</small>
        </strong>
        <span class="kpi-meta">
          Model +{{ s.modelRamMb.toFixed(1) }} MB · Peak
          {{ s.peakRssMb.toFixed(1) }} MB
        </span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Stability &amp; Drops</span>
        <strong id="vision-kpi-stability" class="kpi-value">
          {{ Math.round(s.stabilityScore) }}
          <small class="kpi-unit">/100</small>
        </strong>
        <span class="kpi-meta">
          Dropped {{ s.droppedFrames }} ({{ s.dropRatePct.toFixed(1) }}%)
        </span>
      </article>
    </div>

    <!-- Pipeline Stage Breakdown -->
    <div class="eval-stage-card">
      <div class="stage-bar-header">
        <span class="card-heading">Pipeline Stage Latency Breakdown</span>
        <span class="stage-legend">
          <span class="leg-item"
            ><i class="dot-pre"></i>Pre
            {{ s.avgPreprocessMs.toFixed(1) }}ms</span
          >
          <span class="leg-item"
            ><i class="dot-inf"></i>ONNX
            {{ s.avgInferenceMs.toFixed(1) }}ms</span
          >
          <span class="leg-item"
            ><i class="dot-post"></i>Post
            {{ s.avgPostprocessMs.toFixed(1) }}ms</span
          >
        </span>
      </div>
      <div
        class="stage-bar-track"
        role="img"
        aria-label="Pipeline stage latency ratio"
      >
        <div
          class="stage-seg seg-pre"
          :style="{ width: `${stagePercentages.pre}%` }"
        ></div>
        <div
          class="stage-seg seg-inf"
          :style="{ width: `${stagePercentages.inf}%` }"
        ></div>
        <div
          class="stage-seg seg-post"
          :style="{ width: `${stagePercentages.post}%` }"
        ></div>
      </div>
    </div>

    <!-- Charts Row -->
    <div class="eval-charts-grid">
      <!-- Real-Time FPS & Latency Time Series -->
      <div class="eval-chart-panel">
        <div class="panel-top">
          <h4 class="card-heading">FPS &amp; Inference Latency Stream</h4>
          <div class="chart-legend-pills">
            <span class="pill-fps">FPS</span>
            <span class="pill-lat">Latency (ms)</span>
          </div>
        </div>

        <div v-if="seriesPoints.length === 0" class="chart-empty">
          Start camera or run a test frame to record real-time inference
          metrics.
        </div>
        <div v-else class="svg-chart-wrap">
          <svg
            :viewBox="`0 0 ${CHART_W} ${CHART_H}`"
            class="eval-svg-chart"
            role="img"
            aria-label="Real-time FPS and latency line chart"
          >
            <line
              v-for="row in 4"
              :key="row"
              :x1="PAD_L"
              :x2="CHART_W - PAD_R"
              :y1="PAD_T + ((row - 1) / 3) * PLOT_H"
              :y2="PAD_T + ((row - 1) / 3) * PLOT_H"
              class="grid-line"
            />
            <polyline
              v-if="seriesPoints.length > 1"
              :points="latencyPolyline"
              class="line-latency"
              fill="none"
            />
            <polyline
              v-if="seriesPoints.length > 1"
              :points="fpsPolyline"
              class="line-fps"
              fill="none"
            />
            <g v-for="pt in seriesPoints" :key="pt.idx">
              <circle
                :cx="pt.x"
                :cy="pt.yLat"
                r="3.2"
                class="pt-latency"
                @mouseenter="hoveredIndex = pt.idx"
                @mouseleave="hoveredIndex = null"
              />
              <circle
                :cx="pt.x"
                :cy="pt.yFps"
                r="3.2"
                class="pt-fps"
                @mouseenter="hoveredIndex = pt.idx"
                @mouseleave="hoveredIndex = null"
              />
              <text
                v-if="pt.showLabel"
                :x="pt.x"
                :y="CHART_H - 6"
                text-anchor="middle"
                class="axis-label"
              >
                {{ pt.label }}
              </text>
            </g>
          </svg>
          <div v-if="hoveredPoint" class="chart-tooltip">
            <span>{{ hoveredPoint.label }}</span>
            <strong>{{ hoveredPoint.fps.toFixed(1) }} fps</strong>
            <span>{{ hoveredPoint.totalMs.toFixed(1) }} ms</span>
            <span>{{ hoveredPoint.detections }} objs</span>
          </div>
        </div>
      </div>

      <!-- Class Distribution -->
      <div class="eval-chart-panel">
        <div class="panel-top">
          <h4 class="card-heading">Detected Class Distribution</h4>
          <span class="meta-muted"
            >{{ dashboard.classDistribution.length }} classes</span
          >
        </div>

        <div
          v-if="dashboard.classDistribution.length === 0"
          class="chart-empty"
        >
          No objects or poses detected yet in the active session.
        </div>
        <div v-else class="class-bars-list">
          <div
            v-for="cls in dashboard.classDistribution"
            :key="cls.label"
            class="class-bar-row"
          >
            <div class="class-bar-meta">
              <span class="class-name">{{ cls.label }}</span>
              <span class="class-stats">
                {{ cls.count }} ({{ cls.sharePct.toFixed(0) }}%) ·
                {{ Math.round(cls.avgConfidence * 100) }}% conf
              </span>
            </div>
            <div class="class-bar-track">
              <div
                class="class-bar-fill"
                :style="{ width: `${Math.max(4, cls.sharePct)}%` }"
              ></div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Run History Table -->
    <div class="eval-history-card">
      <div class="panel-top">
        <h4 class="card-heading">Saved Evaluation Run History</h4>
        <span class="meta-muted"
          >{{ dashboard.runHistory.length }} recorded runs</span
        >
      </div>
      <div v-if="dashboard.runHistory.length === 0" class="table-empty">
        Click "Commit Run &amp; Reset" or switch models after running frames to
        archive a benchmark run.
      </div>
      <div v-else class="table-scroll">
        <table class="eval-table">
          <thead>
            <tr>
              <th>Model</th>
              <th>Task</th>
              <th class="num">Frames</th>
              <th class="num">Dropped</th>
              <th class="num">Avg FPS</th>
              <th class="num">Avg / P95 (ms)</th>
              <th class="num">Avg Conf</th>
              <th class="num">Peak RSS</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in dashboard.runHistory" :key="run.id">
              <td class="font-mono">{{ run.modelId }}</td>
              <td>
                <span class="task-pill">{{ run.task }}</span>
              </td>
              <td class="num">{{ run.framesProcessed }}</td>
              <td class="num">{{ run.droppedFrames }}</td>
              <td class="num">{{ run.avgFps.toFixed(1) }}</td>
              <td class="num">
                {{ run.avgLatencyMs.toFixed(1) }} /
                {{ run.p95LatencyMs.toFixed(1) }}
              </td>
              <td class="num">{{ Math.round(run.avgConfidence * 100) }}%</td>
              <td class="num">{{ run.peakRssMb.toFixed(1) }} MB</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </section>
</template>

<style scoped>
.vision-eval-dashboard {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  background: var(--glass-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--glass-shadow-sm);
  border: 1px solid var(--liquid-glass-border);
}

.eval-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.eval-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.eval-icon {
  color: var(--accent-cyan);
}

.eval-title {
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--text-primary);
}

.eval-subtitle {
  font-size: 0.76rem;
  color: var(--text-muted);
}

.eval-live-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 9999px;
  font-size: 0.7rem;
  font-weight: 700;
  background: var(--bg-tertiary);
  color: var(--text-muted);
}

.eval-live-badge.active {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.eval-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.eval-actions {
  display: flex;
  gap: 8px;
}

.eval-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.kpi-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  border: 1px solid var(--liquid-glass-border);
}

.kpi-label {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.kpi-value {
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.kpi-unit {
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--text-muted);
}

.kpi-meta {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.eval-stage-card,
.eval-chart-panel,
.eval-history-card {
  padding: 12px 14px;
  background: var(--bg-surface);
  border-radius: var(--radius-md);
  border: 1px solid var(--liquid-glass-border);
}

.stage-bar-header,
.panel-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.card-heading {
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary);
}

.stage-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 0.73rem;
  color: var(--text-secondary);
}

.leg-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.dot-pre,
.dot-inf,
.dot-post {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
}

.dot-pre {
  background: #38bdf8;
}
.dot-inf {
  background: #818cf8;
}
.dot-post {
  background: #10b981;
}

.stage-bar-track {
  display: flex;
  width: 100%;
  height: 8px;
  border-radius: 9999px;
  overflow: hidden;
  background: var(--bg-tertiary);
}

.stage-seg {
  height: 100%;
  transition: width 180ms ease;
}

.seg-pre {
  background: #38bdf8;
}
.seg-inf {
  background: #818cf8;
}
.seg-post {
  background: #10b981;
}

.eval-charts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 12px;
}

.chart-legend-pills {
  display: flex;
  gap: 6px;
  font-size: 0.7rem;
}

.pill-fps,
.pill-lat {
  padding: 2px 7px;
  border-radius: 4px;
  font-weight: 600;
}

.pill-fps {
  background: rgba(16, 185, 129, 0.16);
  color: var(--accent-success);
}

.pill-lat {
  background: rgba(56, 189, 248, 0.16);
  color: var(--accent-cyan);
}

.svg-chart-wrap {
  position: relative;
}

.eval-svg-chart {
  width: 100%;
  height: 170px;
  display: block;
}

.grid-line {
  stroke: var(--accent-muted);
  stroke-width: 1;
}

.line-latency {
  stroke: #38bdf8;
  stroke-width: 2;
}

.line-fps {
  stroke: #10b981;
  stroke-width: 2;
}

.pt-latency {
  fill: #38bdf8;
}

.pt-fps {
  fill: #10b981;
}

.axis-label {
  font-size: 10px;
  fill: var(--text-muted);
}

.chart-tooltip {
  position: absolute;
  top: 6px;
  right: 8px;
  display: flex;
  gap: 8px;
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  font-size: 0.72rem;
  color: var(--text-primary);
  box-shadow: var(--shadow-sm);
}

.chart-empty,
.table-empty {
  padding: 24px 10px;
  text-align: center;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.class-bars-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.class-bar-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.class-bar-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.75rem;
}

.class-name {
  font-weight: 600;
  color: var(--text-primary);
  text-transform: capitalize;
}

.class-stats {
  color: var(--text-muted);
}

.class-bar-track {
  height: 7px;
  background: var(--bg-tertiary);
  border-radius: 9999px;
  overflow: hidden;
}

.class-bar-fill {
  height: 100%;
  background: var(--accent-cyan);
  border-radius: 9999px;
}

.table-scroll {
  overflow-x: auto;
}

.eval-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
}

.eval-table th {
  text-align: left;
  padding: 7px 8px;
  color: var(--text-muted);
  font-size: 0.71rem;
  text-transform: uppercase;
  border-bottom: 1px solid var(--accent-muted);
}

.eval-table td {
  padding: 7px 8px;
  color: var(--text-primary);
  border-bottom: 1px solid var(--accent-muted);
}

.eval-table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.task-pill {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 0.7rem;
  font-weight: 600;
  background: var(--accent-muted);
  text-transform: capitalize;
}

.meta-muted {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.font-mono {
  font-family: var(--font-family-mono);
}

.btn-secondary {
  padding: 5px 11px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  border-radius: var(--radius-sm);
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.btn-secondary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
