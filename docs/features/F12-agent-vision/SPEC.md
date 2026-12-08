---
id: FEAT-012
title: "F12 — Agent Vision (Real-Time YOLO Detection, Segmentation & Pose Studio)"
domain: features
owner: product-manager
status: verified
last_updated: 2026-12-07
---

# F12 — Agent Vision (Real-Time YOLO Detection, Segmentation & Pose Studio)

## 1. Functional Scope & Purpose
**Agent Vision** (`F-012`) provides a dedicated computer-vision workspace module for managing, tuning, executing, and evaluating real-time **YOLO** models against the user's device camera (or single-image test frames) using ONNX Runtime inside the Python AI Sidecar.

> **Scope Boundary**: Agent Vision is intentionally **isolated from the Chat system** (`F-006`) in this release. It operates as an independent Workspace capability (`nav-tab-vision`).

## 2. Supported Vision Tasks & Curated ONNX Models
| Task Type | Curated Models | Output Primitives |
|---|---|---|
| **Detection** (`detection`) | `yolo11n-detect`, `yolov8n-detect` | Bounding boxes `[x1,y1,x2,y2]`, COCO class ID/label, confidence |
| **Segmentation** (`segmentation`) | `yolo11n-seg`, `yolov8n-seg` | Bounding boxes, class label, confidence, normalized polygon contour |
| **Pose Estimation** (`pose`) | `yolo11n-pose`, `yolov8n-pose` | Bounding boxes, 17 COCO keypoints `[x,y,conf]`, skeleton edges |
| **Custom ONNX Import** | Any user-selected `.onnx` (`<= 512 MB`) | Auto-detected YOLOv8/YOLO11 tensor layout (`detection`, `segmentation`, or `pose`) |

## 3. Model Management & Per-Model Parameters
- **Catalog & Hardware Gate**: `VisionModelManagerService` exposes curated and custom models with host hardware eligibility checks (`HardwareEvaluatorService`).
- **Lifecycle Actions**: Download curated `.onnx` weights (`.part` streaming + progress + cancel), import local `.onnx` via native Electron dialog (`desktopAPI.vision.pickOnnxModel()`), delete model files, Load into Sidecar RAM, or Unload (`0 MB` idle RAM).
- **Per-Model Parameters** (persisted per user & model in `vision_model_configs`):
  - `confidenceThreshold` `[0.05, 0.95]` (default `0.35`)
  - `iouThreshold` `[0.10, 0.95]` (default `0.45`)
  - `maxDetections` `[1, 300]` (default `50`)
  - `inputSize`: `320 | 416 | 640` (default `640`)
  - `targetFps` `[1, 30]` (default `15`)
  - `keypointThreshold` `[0.05, 0.95]` (default `0.30`, Pose)
  - `maskAlpha` `[0.10, 0.90]` (default `0.45`, Segmentation)
  - `showBoxes`, `showLabels`, `showSkeleton` (`boolean`)
  - `classFilter` (`string[]`, empty = all COCO classes)
  - `executionProvider`: `"auto" | "cpu" | "dml" | "cuda"`

## 4. Real-Time Camera Studio & Evaluation Dashboard
- **Live Camera Studio**: Device camera selector (`enumerateDevices`), Start/Stop Camera, Pause/Resume Inference, Mirror toggle, and Image File Test fallback. Renders live video with hardware-accelerated 2D `<canvas>` overlay for bounding boxes, translucent segmentation polygons, and 17-keypoint skeletons.
- **Real-Time Evaluation Dashboard** (`VisionEvaluationDashboard.vue`):
  - KPI Cards: Inference FPS vs Target FPS, Avg & P95 Latency (`preprocessMs + inferenceMs + postprocessMs`), Active Detections & Avg Confidence, Process RSS & Active Model RAM (`MB`), Dropped Frames & Confidence Stability Score.
  - Charts: Dual FPS & Latency time-series SVG chart, Class Distribution horizontal bar chart, Pipeline Stage Latency breakdown, and persisted Evaluation Run History (`vision_eval_runs`) with JSON export & reset.

## 5. RAM & Memory Optimization Guarantees
1. **0 MB Idle Camera/UI Footprint**: `AgentVisionView` mounts lazily (`v-if`), stops all `MediaStream` tracks on Stop/Unmount/Tab Switch, and reuses one offscreen capture canvas.
2. **Single-Model Residency**: Loading model B unloads model A + runs `gc.collect()` first.
3. **Bounded Arena & Idle TTL**: `enable_cpu_mem_arena=False`, bounded threads (`<= 4`), and `120s` idle auto-unload watchdog.
4. **Latest-Frame-Wins Backpressure**: In-flight frames skip stale ticks instead of buffering queues in memory.

## 6. Acceptance Criteria
- **AC-VIS-01**: Users can switch between Detection, Segmentation, and Pose Estimation models, import custom `.onnx` files safely (path traversal & header validation), and persist/reset per-model parameters in SQLite.
- **AC-VIS-02**: Real `onnxruntime` inference runs over NDJSON `v1.0` for all 3 YOLO tasks, returning accurate bounding boxes, segmentation polygons, and 17 COCO keypoints.
- **AC-VIS-03**: Real-time camera loop enforces single-flight backpressure, cleans up `MediaStream` tracks and unloads ONNX session on unmount/stop, and preserves `0` chat integration.
- **AC-VIS-04**: Real-time Evaluation Dashboard displays live FPS, P95 latency, stage breakdown, class counts, RSS memory, and evaluation history.

## Traceability & Cross-References
- **Feature ID**: `F-012` — **Agent Vision**
- **ADR**: [`ADR-0018`](../../architecture/decisions/ADR-0018-agent-vision-yolo-onnx-memory-budget.md)
- **Diagram**: [`D-AI-006`](../../../diagrams/ai-runtime/D-AI-006-agent-vision-yolo-pipeline.md)
- **Schema**: [`agent-vision.schema.json`](../../../schemas/ai-runtime/agent-vision.schema.json)
- **Code**: `apps/desktop/electron/server/services/vision-model-manager.service.ts`, `apps/desktop/electron/server/services/vision-evaluation.service.ts`, `apps/desktop/electron/server/routes/vision.routes.ts`, `services/ai-runtime/src/ycw_runtime/vision/yolo_engine.py`, `apps/desktop/src/workspace/views/AgentVisionView.vue`, `apps/desktop/src/workspace/components/VisionEvaluationDashboard.vue`
- **Tests**: `apps/desktop/tests/agent-vision.spec.ts`, `services/ai-runtime/tests/test_vision_yolo_engine.py`
