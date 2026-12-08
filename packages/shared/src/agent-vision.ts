import type {
  VisionInputSize,
  VisionModelParameters,
  VisionTaskType,
} from "@vrm/platform-contracts";

export const DEFAULT_VISION_MODEL_PARAMETERS: VisionModelParameters = {
  confidenceThreshold: 0.35,
  iouThreshold: 0.45,
  maxDetections: 50,
  inputSize: 640,
  targetFps: 15,
  keypointThreshold: 0.3,
  maskAlpha: 0.45,
  showBoxes: true,
  showLabels: true,
  showSkeleton: true,
  classFilter: [],
  executionProvider: "auto",
};

export interface CuratedVisionModelSpec {
  id: string;
  displayName: string;
  family: "yolo11" | "yolov8";
  task: VisionTaskType;
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  requirements: {
    minRamGb: number;
    recommendedRamGb: number;
    minFreeRamGb: number;
    minDiskGb: number;
    minCpuCores: number;
    estimatedSessionRamMb: number;
  };
  defaultParameters: VisionModelParameters;
}

export const CURATED_YOLO_VISION_MODELS: readonly CuratedVisionModelSpec[] = [
  {
    id: "yolo11n-detect",
    displayName: "YOLO11n Detection (Fast Nano)",
    family: "yolo11",
    task: "detection",
    fileName: "yolo11n.onnx",
    downloadUrl:
      "https://huggingface.co/MikeLud/ObjectDetectionYOLO11-ONNX/resolve/main/yolo11n.onnx",
    sizeBytes: 10_720_346,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.5,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 95,
    },
    defaultParameters: { ...DEFAULT_VISION_MODEL_PARAMETERS },
  },
  {
    id: "yolo11n-seg",
    displayName: "YOLO11n Segmentation (Instance Masks)",
    family: "yolo11",
    task: "segmentation",
    fileName: "yolo11n-seg.onnx",
    downloadUrl:
      "https://huggingface.co/MikeLud/ObjectDetectionYOLO11-ONNX/resolve/main/yolo11n-seg.onnx",
    sizeBytes: 11_740_440,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.6,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 120,
    },
    defaultParameters: {
      ...DEFAULT_VISION_MODEL_PARAMETERS,
      maxDetections: 30,
      maskAlpha: 0.45,
    },
  },
  {
    id: "yolo11n-pose",
    displayName: "YOLO11n Pose Estimation (17 Keypoints)",
    family: "yolo11",
    task: "pose",
    fileName: "yolo11n-pose.onnx",
    downloadUrl:
      "https://huggingface.co/MikeLud/ObjectDetectionYOLO11-ONNX/resolve/main/yolo11n-pose.onnx",
    sizeBytes: 11_830_306,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.5,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 105,
    },
    defaultParameters: {
      ...DEFAULT_VISION_MODEL_PARAMETERS,
      maxDetections: 20,
      keypointThreshold: 0.3,
      showSkeleton: true,
    },
  },
  {
    id: "yolov8n-detect",
    displayName: "YOLOv8n Detection (Classic Nano)",
    family: "yolov8",
    task: "detection",
    fileName: "yolov8n.onnx",
    downloadUrl:
      "https://huggingface.co/unileon-robotics/YOLO8-ONNX/resolve/main/yolov8n.onnx",
    sizeBytes: 12_809_106,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.5,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 100,
    },
    defaultParameters: { ...DEFAULT_VISION_MODEL_PARAMETERS },
  },
  {
    id: "yolov8n-seg",
    displayName: "YOLOv8n Segmentation (Classic Masks)",
    family: "yolov8",
    task: "segmentation",
    fileName: "yolov8n-seg.onnx",
    downloadUrl:
      "https://huggingface.co/unileon-robotics/YOLO8-ONNX/resolve/main/yolov8n-seg.onnx",
    sizeBytes: 13_831_424,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.6,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 125,
    },
    defaultParameters: {
      ...DEFAULT_VISION_MODEL_PARAMETERS,
      maxDetections: 30,
      maskAlpha: 0.45,
    },
  },
  {
    id: "yolov8n-pose",
    displayName: "YOLOv8n Pose Estimation (17 Keypoints)",
    family: "yolov8",
    task: "pose",
    fileName: "yolov8n-pose.onnx",
    downloadUrl:
      "https://huggingface.co/Xenova/yolov8-pose-onnx/resolve/main/yolov8n-pose.onnx",
    sizeBytes: 13_484_153,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 0.5,
      minDiskGb: 0.2,
      minCpuCores: 2,
      estimatedSessionRamMb: 110,
    },
    defaultParameters: {
      ...DEFAULT_VISION_MODEL_PARAMETERS,
      maxDetections: 20,
      keypointThreshold: 0.3,
      showSkeleton: true,
    },
  },
] as const;

export const COCO_POSE_KEYPOINT_NAMES = [
  "nose",
  "left_eye",
  "right_eye",
  "left_ear",
  "right_ear",
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_wrist",
  "right_wrist",
  "left_hip",
  "right_hip",
  "left_knee",
  "right_knee",
  "left_ankle",
  "right_ankle",
] as const;

export const COCO_POSE_SKELETON_EDGES: ReadonlyArray<
  readonly [number, number]
> = [
  [0, 1],
  [0, 2],
  [1, 3],
  [2, 4],
  [5, 6],
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
  [5, 11],
  [6, 12],
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
];

export function sanitizeVisionModelParameters(
  raw: Partial<VisionModelParameters> | null | undefined,
  base: VisionModelParameters = DEFAULT_VISION_MODEL_PARAMETERS,
): VisionModelParameters {
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  };
  const clampInt = (val: unknown, min: number, max: number, fallback: number) =>
    Math.round(clamp(val, min, max, fallback));

  const validInputSize = (val: unknown): VisionInputSize => {
    if (val === 320 || val === 416 || val === 640) return val;
    return base.inputSize;
  };

  const validProvider = (
    val: unknown,
  ): VisionModelParameters["executionProvider"] => {
    if (val === "auto" || val === "cpu" || val === "dml" || val === "cuda") {
      return val;
    }
    return base.executionProvider;
  };

  const classFilter = Array.isArray(raw?.classFilter)
    ? raw.classFilter
        .filter(
          (x): x is string => typeof x === "string" && x.trim().length > 0,
        )
        .map((x) => x.trim().toLowerCase())
        .slice(0, 80)
    : [...base.classFilter];

  return {
    confidenceThreshold: Number(
      clamp(
        raw?.confidenceThreshold,
        0.05,
        0.95,
        base.confidenceThreshold,
      ).toFixed(2),
    ),
    iouThreshold: Number(
      clamp(raw?.iouThreshold, 0.1, 0.95, base.iouThreshold).toFixed(2),
    ),
    maxDetections: clampInt(raw?.maxDetections, 1, 300, base.maxDetections),
    inputSize: validInputSize(raw?.inputSize),
    targetFps: clampInt(raw?.targetFps, 1, 30, base.targetFps),
    keypointThreshold: Number(
      clamp(raw?.keypointThreshold, 0.05, 0.95, base.keypointThreshold).toFixed(
        2,
      ),
    ),
    maskAlpha: Number(
      clamp(raw?.maskAlpha, 0.1, 0.9, base.maskAlpha).toFixed(2),
    ),
    showBoxes:
      typeof raw?.showBoxes === "boolean" ? raw.showBoxes : base.showBoxes,
    showLabels:
      typeof raw?.showLabels === "boolean" ? raw.showLabels : base.showLabels,
    showSkeleton:
      typeof raw?.showSkeleton === "boolean"
        ? raw.showSkeleton
        : base.showSkeleton,
    classFilter,
    executionProvider: validProvider(raw?.executionProvider),
  };
}
