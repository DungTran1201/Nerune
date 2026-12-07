---
id: ADR-0018
title: "ADR-0018: Agent Vision (YOLO Detection, Segmentation, Pose) & Single-Residency ONNX Memory Budget"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-12-07
---

# ADR-0018: Agent Vision (YOLO Detection, Segmentation, Pose) & Single-Residency ONNX Memory Budget

## Status
Accepted (2026-12-07) — Extends [ADR-0004](ADR-0004-hybrid-ts-python-ai-runtime.md) and [`FEAT-012`](../../features/F12-agent-vision/SPEC.md). Explicitly decoupled from Chat (`FEAT-006`) for this phase.

## Context
The desktop companion needs an **Agent Vision** workspace capability supporting real-time device camera inference across three computer-vision tasks:
1. **YOLO Object Detection** (bounding boxes, class labels, confidence scores).
2. **YOLO Instance Segmentation** (bounding boxes + compact mask contours).
3. **YOLO Pose Estimation** (bounding boxes + 17 COCO keypoints + skeleton connections).

Users must be able to select or import models, tune per-model parameters, run live camera inference, and monitor a real-time evaluation dashboard—without inflating idle RAM or pulling multi-gigabyte PyTorch/CUDA dependencies into the desktop app.

## Decision
1. **Python Sidecar ONNX Runtime (`onnxruntime` + `numpy` + `Pillow`)**:
   - All vision tensor preprocessing, ONNX inference, NMS, segmentation mask decoding, and pose keypoint extraction execute inside `services/ai-runtime/src/ycw_runtime/vision/yolo_engine.py` over NDJSON `v1.0` (`vision_load_model`, `vision_unload_model`, `vision_infer_frame`).
   - Avoids PyTorch (`~2–4 GB`), OpenCV (`~90 MB`), and Chromium WASM linear-memory growth (`onnxruntime-web` keeps non-shrinkable WASM heaps in renderer RAM and requires loosening `script-src 'self'` CSP).
2. **Zero-Idle-RAM & Single-Active-Model Residency**:
   - **Lazy UI Mount**: `AgentVisionView.vue` mounts only when the `vision` tab is active (`v-if`). Camera `MediaStream` tracks stop immediately on Stop, tab switch, or `onBeforeUnmount`.
   - **Single Reused Capture Canvas**: Renderer reuses one offscreen `<canvas>` resized to the model's `inputSize` (`320`, `416`, or `640`) and encodes compressed JPEG frames; no per-frame ImageData buffers accumulate.
   - **Single Active ONNX Session**: At most **1** `ort.InferenceSession` resides in Python RAM. Switching models explicitly unloads the prior session and runs `gc.collect()` before loading the next `.onnx` file.
   - **Arena Suppression & Idle Watchdog**: `SessionOptions.enable_cpu_mem_arena = False` prevents unreturned allocator arena retention; `intra_op_num_threads` is capped (`<= 4`); an idle watchdog auto-unloads the session after `120s` of inactivity.
   - **Single-Flight Backpressure (Latest-Frame-Wins)**: Concurrent frame ticks drop stale frames (`droppedFrames++`) instead of queuing frame buffers in RAM.
3. **Compact Wire Payloads**:
   - Segmentation outputs project `mask_protos @ mask_coeffs` inside NumPy and return lightweight normalized polygon contours (`<= 48` vertices per instance) rather than full `640x640` dense float masks.
4. **TypeScript Control Plane Ownership (`VisionModelManagerService`, `VisionEvaluationService`)**:
   - SQLite (`vrm.db` Migration `011`) remains exclusively owned by TypeScript (`vision_models`, `vision_model_configs`, `vision_eval_runs`).
   - Curated YOLO11n / YOLOv8n `.onnx` downloads pass through `HardwareEvaluatorService` checks and `.part` atomic writes; custom `.onnx` imports validate extension, protobuf binary header, and `<= 512 MB` size limit inside managed `models/vision/` storage.
5. **Explicit Chat Isolation**:
   - Agent Vision does **not** attach to `ChatView.vue`, `chat.routes.ts`, or `AgentRunner` in this phase.

## Options Considered
- **Option A — `ultralytics` + `torch` in Python**: Rejected due to multi-GB installation footprint and ~500 MB–1.2 GB baseline RAM overhead.
- **Option B — `onnxruntime-web` (WASM/WebGPU) in Renderer**: Rejected because Chromium WASM heaps cannot shrink back to OS, bloats renderer bundle, and weakens strict `script-src 'self'` CSP.
- **Option C — Pure `onnxruntime` + `numpy` + `Pillow` in Python Sidecar with Single-Model Residency (Chosen)**: ~50 MB runtime install, 0 MB idle RAM, real hardware-evaluated ONNX inference, and full NDJSON v1.0 governance.

## Consequences
- `services/ai-runtime` `vision` optional extra requires `onnxruntime>=1.18.0`, `numpy>=1.26.0`, and `pillow>=10.0.0`.
- Electron `security.ts` grants `"media"` permission solely to trusted local Workspace origins (`localhost` / `127.0.0.1` / `file://`) while keeping `CSP_HEADER` strict.
- Evaluation metrics (`FPS`, `preprocessMs`, `inferenceMs`, `postprocessMs`, `p95LatencyMs`, `droppedFrames`, `rssMb`, `stabilityScore`) reflect real measured execution rather than simulated counters.

## Verification
- `services/ai-runtime/tests/test_vision_yolo_engine.py` (real `onnxruntime` Detection, Segmentation, Pose forward passes, NMS, mask polygons, 17 keypoints, single-model unload & memory cleanup).
- `apps/desktop/tests/agent-vision.spec.ts` (Migration `011`, download/cancel/delete/custom-import security, parameter validation & persistence, real sidecar inference roundtrip, evaluation dashboard API & Vue UI lifecycle).
