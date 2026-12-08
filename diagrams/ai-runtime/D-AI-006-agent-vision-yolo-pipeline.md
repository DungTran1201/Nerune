---
id: D-AI-006
title: "Agent Vision Real-Time YOLO ONNX Pipeline & Single-Residency Memory Control"
domain: ai-runtime
type: sequence
status: approved
last_updated: 2026-12-07
---

# D-AI-006: Agent Vision Real-Time YOLO ONNX Pipeline

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as "AgentVisionView (Vue + Canvas)"
    participant API as "TS Control Plane (vision.routes.ts)"
    participant DB as "SQLite (vrm.db)"
    participant GW as "PythonSidecarGateway (NDJSON)"
    participant PY as "Python VisionEngine (ONNX Runtime)"

    User->>UI: Select YOLO model (Detect / Seg / Pose) & tune params
    UI->>API: PUT /api/v1/vision/models/config
    API->>DB: Upsert vision_model_configs
    UI->>API: POST /api/v1/vision/runtime/load
    API->>GW: vision_load_model (modelPath, task, executionProvider)
    GW->>PY: stdin NDJSON vision_load_model
    PY->>PY: Unload prior InferenceSession + gc.collect()
    PY->>PY: Load single ort.InferenceSession (arena=False)
    PY-->>API: vision_load_result (ramDeltaMb, rssMb, providers)

    loop Live Camera Tick (Single-Flight Latest-Frame-Wins)
        UI->>UI: Capture video -> single reused offscreen canvas (inputSize)
        UI->>API: POST /api/v1/vision/infer (JPEG base64 + params)
        API->>GW: vision_infer_frame
        GW->>PY: stdin NDJSON vision_infer_frame
        PY->>PY: Preprocess -> ORT run -> NMS / Poly Masks / 17 Keypoints
        PY-->>API: vision_infer_result (detections, timings, rssMb)
        API->>API: Update rolling VisionEvaluationService metrics
        API-->>UI: JSON result + live evaluation snapshot
        UI->>UI: Render bboxes / polygons / skeleton on overlay canvas
    end

    User->>UI: Stop Camera / Leave Tab / Unload
    UI->>UI: Stop MediaStream tracks & clear canvas
    UI->>API: POST /api/v1/vision/runtime/unload
    API->>GW: vision_unload_model
    GW->>PY: session = None + gc.collect() (0 MB idle model RAM)
```
