import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  VisionClassDistributionItem,
  VisionDashboardSnapshot,
  VisionEvalRunRecord,
  VisionEvalTimePoint,
  VisionInferenceResult,
  VisionTaskType,
} from "@vrm/platform-contracts";

const MAX_RING_SAMPLES = 60;

interface UserEvalSessionState {
  activeModelId: string | null;
  activeTask: VisionTaskType | null;
  isModelLoaded: boolean;
  executionProvider: string | null;
  startedAt: string;
  totalFrames: number;
  droppedFrames: number;
  totalDetections: number;
  lastDetections: number;
  confidenceSum: number;
  confidenceSamples: number;
  peakRssMb: number;
  currentRssMb: number;
  modelRamMb: number;
  latencies: number[];
  preLatencies: number[];
  infLatencies: number[];
  postLatencies: number[];
  frameTimestamps: number[];
  classCounts: Map<string, { count: number; confSum: number }>;
  timeSeries: VisionEvalTimePoint[];
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function percentile95(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return round2(sorted[idx] || 0);
}

/**
 * Tracks bounded in-memory real-time Vision evaluation metrics (zero unbounded frame queues)
 * and persists completed evaluation session summaries in SQLite `vision_eval_runs`.
 */
export class VisionEvaluationService {
  private readonly sessions = new Map<string, UserEvalSessionState>();
  private loadedModelId: string | null = null;
  private loadedTask: VisionTaskType | null = null;
  private loadedProvider: string | null = null;
  private loadedModelRamMb = 0;

  constructor(private readonly db: DatabaseSync) {}

  private hasRunTable(): boolean {
    const row = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vision_eval_runs'",
      )
      .get();
    return Boolean(row);
  }

  private getOrCreateState(userId: string): UserEvalSessionState {
    let state = this.sessions.get(userId);
    if (!state) {
      state = {
        activeModelId: this.loadedModelId,
        activeTask: this.loadedTask,
        isModelLoaded: Boolean(this.loadedModelId),
        executionProvider: this.loadedProvider,
        startedAt: new Date().toISOString(),
        totalFrames: 0,
        droppedFrames: 0,
        totalDetections: 0,
        lastDetections: 0,
        confidenceSum: 0,
        confidenceSamples: 0,
        peakRssMb: 0,
        currentRssMb: 0,
        modelRamMb: this.loadedModelRamMb,
        latencies: [],
        preLatencies: [],
        infLatencies: [],
        postLatencies: [],
        frameTimestamps: [],
        classCounts: new Map(),
        timeSeries: [],
      };
      this.sessions.set(userId, state);
    }
    return state;
  }

  public getLoadedModelId(): string | null {
    return this.loadedModelId;
  }

  public markModelLoaded(
    userId: string,
    modelId: string,
    task: VisionTaskType,
    executionProvider: string,
    rssMb: number,
    modelRamMb: number,
  ): void {
    const state = this.getOrCreateState(userId);
    if (
      state.totalFrames > 0 &&
      state.activeModelId &&
      state.activeModelId !== modelId
    ) {
      this.commitSessionRun(userId);
      this.resetSessionState(userId);
    }
    this.loadedModelId = modelId;
    this.loadedTask = task;
    this.loadedProvider = executionProvider;
    this.loadedModelRamMb = modelRamMb;

    const updated = this.getOrCreateState(userId);
    updated.activeModelId = modelId;
    updated.activeTask = task;
    updated.isModelLoaded = true;
    updated.executionProvider = executionProvider;
    updated.currentRssMb = rssMb;
    updated.peakRssMb = Math.max(updated.peakRssMb, rssMb);
    updated.modelRamMb = modelRamMb;
  }

  public markModelUnloaded(userId: string, rssMb: number): void {
    const state = this.getOrCreateState(userId);
    if (state.totalFrames > 0 && state.activeModelId) {
      this.commitSessionRun(userId);
    }
    this.loadedModelId = null;
    this.loadedTask = null;
    this.loadedProvider = null;
    this.loadedModelRamMb = 0;

    state.isModelLoaded = false;
    state.modelRamMb = 0;
    state.currentRssMb = rssMb;
  }

  public recordDroppedFrame(userId: string): void {
    const state = this.getOrCreateState(userId);
    state.droppedFrames += 1;
  }

  public recordInference(userId: string, result: VisionInferenceResult): void {
    const state = this.getOrCreateState(userId);
    state.activeModelId = result.modelId;
    state.activeTask = result.task;
    state.isModelLoaded = true;
    state.executionProvider = result.executionProvider;
    state.totalFrames += 1;
    state.lastDetections = result.detections.length;
    state.totalDetections += result.detections.length;
    state.currentRssMb = result.rssMb;
    state.modelRamMb = result.modelRamMb;
    state.peakRssMb = Math.max(state.peakRssMb, result.rssMb);

    this.loadedModelId = result.modelId;
    this.loadedTask = result.task;
    this.loadedProvider = result.executionProvider;
    this.loadedModelRamMb = result.modelRamMb;

    const nowMs = Date.now();
    state.frameTimestamps.push(nowMs);
    if (state.frameTimestamps.length > MAX_RING_SAMPLES) {
      state.frameTimestamps.shift();
    }

    state.latencies.push(result.timings.totalMs);
    state.preLatencies.push(result.timings.preprocessMs);
    state.infLatencies.push(result.timings.inferenceMs);
    state.postLatencies.push(result.timings.postprocessMs);
    for (const arr of [
      state.latencies,
      state.preLatencies,
      state.infLatencies,
      state.postLatencies,
    ]) {
      if (arr.length > MAX_RING_SAMPLES) arr.shift();
    }

    let frameConfSum = 0;
    for (const det of result.detections) {
      frameConfSum += det.confidence;
      state.confidenceSum += det.confidence;
      state.confidenceSamples += 1;
      const entry = state.classCounts.get(det.label) || {
        count: 0,
        confSum: 0,
      };
      entry.count += 1;
      entry.confSum += det.confidence;
      state.classCounts.set(det.label, entry);
    }

    const frameAvgConf =
      result.detections.length > 0
        ? round2(frameConfSum / result.detections.length)
        : 0;

    const fps = this.computeRollingFps(state);
    const d = new Date(nowMs);
    const label = `${String(d.getMinutes()).padStart(2, "0")}:${String(
      d.getSeconds(),
    ).padStart(2, "0")}`;

    state.timeSeries.push({
      timestamp: result.timestamp,
      label,
      fps,
      totalMs: result.timings.totalMs,
      preprocessMs: result.timings.preprocessMs,
      inferenceMs: result.timings.inferenceMs,
      postprocessMs: result.timings.postprocessMs,
      detections: result.detections.length,
      avgConfidence: frameAvgConf,
      rssMb: result.rssMb,
    });
    if (state.timeSeries.length > MAX_RING_SAMPLES) {
      state.timeSeries.shift();
    }
  }

  private computeRollingFps(state: UserEvalSessionState): number {
    const ts = state.frameTimestamps;
    if (ts.length >= 2) {
      const spanSec = Math.max(0.05, (ts[ts.length - 1]! - ts[0]!) / 1000);
      return round2((ts.length - 1) / spanSec);
    }
    const lastMs = state.latencies[state.latencies.length - 1] || 0;
    return lastMs > 0 ? round2(1000 / lastMs) : 0;
  }

  public commitSessionRun(userId: string): VisionEvalRunRecord | null {
    const state = this.sessions.get(userId);
    if (
      !state ||
      state.totalFrames === 0 ||
      !state.activeModelId ||
      !state.activeTask
    ) {
      return null;
    }

    const snap = this.buildSnapshot(userId);
    const record: VisionEvalRunRecord = {
      id: `vrun_${crypto.randomUUID().slice(0, 12)}`,
      modelId: state.activeModelId,
      task: state.activeTask,
      framesProcessed: snap.summary.totalFrames,
      droppedFrames: snap.summary.droppedFrames,
      avgFps: snap.summary.avgFps,
      avgLatencyMs: snap.summary.avgLatencyMs,
      p95LatencyMs: snap.summary.p95LatencyMs,
      avgConfidence: snap.summary.avgConfidence,
      avgDetections: snap.summary.avgDetections,
      peakRssMb: snap.summary.peakRssMb,
      startedAt: state.startedAt,
      endedAt: new Date().toISOString(),
    };

    if (this.hasRunTable()) {
      this.db
        .prepare(
          `INSERT INTO vision_eval_runs (
            id, user_id, model_id, task, frames_processed, dropped_frames,
            avg_fps, avg_latency_ms, p95_latency_ms, avg_confidence,
            avg_detections, peak_rss_mb, started_at, ended_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.id,
          userId,
          record.modelId,
          record.task,
          record.framesProcessed,
          record.droppedFrames,
          record.avgFps,
          record.avgLatencyMs,
          record.p95LatencyMs,
          record.avgConfidence,
          record.avgDetections,
          record.peakRssMb,
          record.startedAt,
          record.endedAt,
        );
    }
    return record;
  }

  public resetSessionState(userId: string): void {
    const prev = this.sessions.get(userId);
    this.sessions.set(userId, {
      activeModelId: prev?.activeModelId ?? this.loadedModelId,
      activeTask: prev?.activeTask ?? this.loadedTask,
      isModelLoaded: Boolean(this.loadedModelId),
      executionProvider: prev?.executionProvider ?? this.loadedProvider,
      startedAt: new Date().toISOString(),
      totalFrames: 0,
      droppedFrames: 0,
      totalDetections: 0,
      lastDetections: 0,
      confidenceSum: 0,
      confidenceSamples: 0,
      peakRssMb: prev?.currentRssMb ?? 0,
      currentRssMb: prev?.currentRssMb ?? 0,
      modelRamMb: this.loadedModelRamMb,
      latencies: [],
      preLatencies: [],
      infLatencies: [],
      postLatencies: [],
      frameTimestamps: [],
      classCounts: new Map(),
      timeSeries: [],
    });
  }

  public listRunHistory(userId: string, limit = 20): VisionEvalRunRecord[] {
    if (!this.hasRunTable()) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM vision_eval_runs
         WHERE user_id = ?
         ORDER BY ended_at DESC
         LIMIT ?`,
      )
      .all(userId, limit) as Array<Record<string, any>>;

    return rows.map((r) => ({
      id: String(r.id),
      modelId: String(r.model_id),
      task: r.task as VisionTaskType,
      framesProcessed: Number(r.frames_processed),
      droppedFrames: Number(r.dropped_frames),
      avgFps: Number(r.avg_fps),
      avgLatencyMs: Number(r.avg_latency_ms),
      p95LatencyMs: Number(r.p95_latency_ms),
      avgConfidence: Number(r.avg_confidence),
      avgDetections: Number(r.avg_detections),
      peakRssMb: Number(r.peak_rss_mb),
      startedAt: String(r.started_at),
      endedAt: String(r.ended_at),
    }));
  }

  public buildSnapshot(userId: string): VisionDashboardSnapshot {
    const state = this.getOrCreateState(userId);
    const avg = (arr: number[]) =>
      arr.length > 0 ? round2(arr.reduce((s, n) => s + n, 0) / arr.length) : 0;

    const avgLatencyMs = avg(state.latencies);
    const currentFps =
      state.timeSeries.length > 0
        ? state.timeSeries[state.timeSeries.length - 1]!.fps
        : 0;
    const avgFps = avgLatencyMs > 0 ? round2(1000 / avgLatencyMs) : 0;
    const totalAttempts = state.totalFrames + state.droppedFrames;
    const dropRatePct =
      totalAttempts > 0
        ? round2((state.droppedFrames / totalAttempts) * 100)
        : 0;

    const avgConfidence =
      state.confidenceSamples > 0
        ? round2(state.confidenceSum / state.confidenceSamples)
        : 0;

    // Stability score blends confidence & frame-latency consistency [0..100]
    let stabilityScore = 0;
    if (state.totalFrames > 0) {
      const meanLat = avgLatencyMs || 1;
      const variance =
        state.latencies.reduce((s, l) => s + (l - meanLat) ** 2, 0) /
        Math.max(1, state.latencies.length);
      const cv = Math.sqrt(variance) / meanLat;
      const latencyStability = Math.max(0, 1 - cv);
      stabilityScore = round2(
        Math.min(100, (avgConfidence * 0.6 + latencyStability * 0.4) * 100),
      );
    }

    const totalClassHits = Array.from(state.classCounts.values()).reduce(
      (s, v) => s + v.count,
      0,
    );
    const classDistribution: VisionClassDistributionItem[] = Array.from(
      state.classCounts.entries(),
    )
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 10)
      .map(([label, stats]) => ({
        label,
        count: stats.count,
        avgConfidence: round2(stats.confSum / Math.max(1, stats.count)),
        sharePct:
          totalClassHits > 0 ? round2((stats.count / totalClassHits) * 100) : 0,
      }));

    return {
      generatedAt: new Date().toISOString(),
      summary: {
        activeModelId: state.activeModelId ?? this.loadedModelId,
        activeTask: state.activeTask ?? this.loadedTask,
        isModelLoaded: Boolean(this.loadedModelId),
        executionProvider: state.executionProvider ?? this.loadedProvider,
        totalFrames: state.totalFrames,
        droppedFrames: state.droppedFrames,
        dropRatePct,
        currentFps,
        avgFps,
        avgLatencyMs,
        p95LatencyMs: percentile95(state.latencies),
        avgPreprocessMs: avg(state.preLatencies),
        avgInferenceMs: avg(state.infLatencies),
        avgPostprocessMs: avg(state.postLatencies),
        avgDetections:
          state.totalFrames > 0
            ? round2(state.totalDetections / state.totalFrames)
            : 0,
        lastDetections: state.lastDetections,
        avgConfidence,
        stabilityScore,
        currentRssMb: state.currentRssMb,
        peakRssMb: state.peakRssMb,
        modelRamMb: this.loadedModelId ? state.modelRamMb : 0,
      },
      timeSeries: [...state.timeSeries],
      classDistribution,
      runHistory: this.listRunHistory(userId),
    };
  }
}
