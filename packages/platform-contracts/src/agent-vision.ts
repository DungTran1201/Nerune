export type VisionTaskType = "detection" | "segmentation" | "pose";

export type VisionModelStatus =
  | "not_downloaded"
  | "downloading"
  | "verifying"
  | "ready"
  | "error"
  | "cancelled";

export type VisionExecutionProvider = "auto" | "cpu" | "dml" | "cuda";

export type VisionInputSize = 320 | 416 | 640;

export interface VisionModelParameters {
  confidenceThreshold: number;
  iouThreshold: number;
  maxDetections: number;
  inputSize: VisionInputSize;
  targetFps: number;
  keypointThreshold: number;
  maskAlpha: number;
  showBoxes: boolean;
  showLabels: boolean;
  showSkeleton: boolean;
  classFilter: string[];
  executionProvider: VisionExecutionProvider;
}

export interface VisionModelRequirements {
  minRamGb: number;
  recommendedRamGb: number;
  minFreeRamGb: number;
  minDiskGb: number;
  minCpuCores: number;
  estimatedSessionRamMb: number;
}

export interface VisionModelEligibility {
  modelId: string;
  eligible: boolean;
  tier: "recommended" | "compatible" | "incompatible";
  estimatedFps: number;
  blockingReasons: string[];
  warnings: string[];
}

export interface VisionModelCatalogItem {
  id: string;
  displayName: string;
  family: "yolo11" | "yolov8" | "custom-yolo";
  task: VisionTaskType;
  fileName: string;
  downloadUrl: string | null;
  sizeBytes: number;
  downloadedBytes: number;
  percent: number;
  speedBps?: number;
  etaSeconds?: number;
  localPath: string | null;
  status: VisionModelStatus;
  isCustom: boolean;
  isLoaded: boolean;
  errorMessage?: string;
  installedAt?: string;
  updatedAt: string;
  requirements: VisionModelRequirements;
  defaultParameters: VisionModelParameters;
  activeParameters: VisionModelParameters;
  eligibility: VisionModelEligibility;
}

export interface VisionModelConfigEntry {
  modelId: string;
  parameters: VisionModelParameters;
  isActive: boolean;
  updatedAt: string;
}

export interface VisionBBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface VisionKeypoint {
  index: number;
  name: string;
  x: number;
  y: number;
  confidence: number;
}

export interface VisionDetectionItem {
  classId: number;
  label: string;
  confidence: number;
  bbox: VisionBBox;
  polygon?: Array<[number, number]>;
  keypoints?: VisionKeypoint[];
}

export interface VisionFrameTimings {
  preprocessMs: number;
  inferenceMs: number;
  postprocessMs: number;
  totalMs: number;
}

export interface VisionInferenceRequest {
  modelId: string;
  task: VisionTaskType;
  imageBase64: string;
  parameters?: Partial<VisionModelParameters>;
  sessionRunId?: string;
}

export interface VisionInferenceResult {
  requestId: string;
  modelId: string;
  task: VisionTaskType;
  frameWidth: number;
  frameHeight: number;
  detections: VisionDetectionItem[];
  timings: VisionFrameTimings;
  rssMb: number;
  modelRamMb: number;
  executionProvider: string;
  timestamp: string;
}

export interface VisionRuntimeLoadResult {
  loaded: boolean;
  modelId: string;
  task: VisionTaskType;
  executionProvider: string;
  rssMb: number;
  modelRamMb: number;
  loadTimeMs: number;
  inputShape?: Array<number | string>;
  outputShapes?: Array<Array<number | string>>;
}

export interface VisionRuntimeUnloadResult {
  unloaded: boolean;
  previousModelId: string | null;
  rssMb: number;
  reclaimedMb: number;
}

export interface VisionEvalTimePoint {
  timestamp: string;
  label: string;
  fps: number;
  totalMs: number;
  preprocessMs: number;
  inferenceMs: number;
  postprocessMs: number;
  detections: number;
  avgConfidence: number;
  rssMb: number;
}

export interface VisionClassDistributionItem {
  label: string;
  count: number;
  avgConfidence: number;
  sharePct: number;
}

export interface VisionEvalSummary {
  activeModelId: string | null;
  activeTask: VisionTaskType | null;
  isModelLoaded: boolean;
  executionProvider: string | null;
  totalFrames: number;
  droppedFrames: number;
  dropRatePct: number;
  currentFps: number;
  avgFps: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgPreprocessMs: number;
  avgInferenceMs: number;
  avgPostprocessMs: number;
  avgDetections: number;
  lastDetections: number;
  avgConfidence: number;
  stabilityScore: number;
  currentRssMb: number;
  peakRssMb: number;
  modelRamMb: number;
}

export interface VisionEvalRunRecord {
  id: string;
  modelId: string;
  task: VisionTaskType;
  framesProcessed: number;
  droppedFrames: number;
  avgFps: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgConfidence: number;
  avgDetections: number;
  peakRssMb: number;
  startedAt: string;
  endedAt: string;
}

export interface VisionDashboardSnapshot {
  generatedAt: string;
  summary: VisionEvalSummary;
  timeSeries: VisionEvalTimePoint[];
  classDistribution: VisionClassDistributionItem[];
  runHistory: VisionEvalRunRecord[];
}

export interface VisionModelManagerSnapshot {
  models: VisionModelCatalogItem[];
  activeModelId: string | null;
  loadedModelId: string | null;
  configs: VisionModelConfigEntry[];
  dashboard: VisionDashboardSnapshot;
}

export interface DesktopVisionAPI {
  pickOnnxModel: () => Promise<{
    canceled: boolean;
    filePath?: string;
    fileName?: string;
    sizeBytes?: number;
  }>;
}
