# ADR-0023: Computer Vision and Screen Understanding Tools Integration

- **Status:** Accepted
- **Date:** 2026-12-12
- **Extends / Amends:** ADR-0018 (Agent Vision YOLO ONNX Memory Budget), ADR-0020 (Solaris Domain Separation), ADR-0021 (Agent Solaris Tool Bridge)

## Context

Previously, **F12 Agent Vision** (`ADR-0018`) isolated YOLO ONNX model management, RAM governance, and local frame inference from Chat Runtime so heavy vision models could never load unexpectedly during text conversations or violate single-model residency (`yolo11n` detect/seg/pose).

To allow configured Agents inside **SOLARIS Agent Galaxy** and Chat Runtime to analyze images (`Computer Vision` planet) and inspect explicit user-authorized screens/windows (`Screen Understanding` planet), the platform requires agent-callable tools without:
1. Duplicating YOLO / ONNX inference runtimes (`services/ai-runtime/.../vision/yolo_engine.py`).
2. Letting agents silently download or import ONNX models through tool calls.
3. Mixing F13 Solaris tools directly into F08 `ToolExecutor` (`ADR-0020`).
4. Faking OCR output from YOLO object class labels or retaining background screenshots on disk.

## Architecture Decision

1. **Dedicated F12 Adapter (`F12VisionAdapterService`) inside F13 Tool Library:**
   - Reuses `VisionModelManagerService`, `VisionEvaluationService`, and `AIRuntimeGateway` (`visionLoadModel`, `visionInferFrame`) cleanly under ADR-0018.
   - Enforces read-only readiness checks: tools never call `startDownload()` or import ONNX binaries. If no eligible ONNX model is ready for the requested task (`detection`, `segmentation`, `pose`), `F12VisionAdapterService` fails explicitly with `vision_model_not_ready` (`needs-config` in analysis summaries).
   - Preserves single-model residency and single-flight RAM gating (`inFlightByUser` / `vision_busy` + `recordDroppedFrame`).

2. **Real OCR Service (`OcrService`) with Honest `needs-config` Degradation:**
   - Uses `WinRtOcrBackend` (`Windows.Media.Ocr.OcrEngine`) or `TesseractCliOcrBackend` to extract line and word bounding boxes from image buffers via ephemeral temp files deleted in `finally`.
   - Never simulates OCR using YOLO class names; when no host OCR engine is available, throws `ocr_backend_unavailable` (`needs-config`, HTTP 503) or marks `ocr.status = "needs-config"`.

3. **One-Shot Permissioned Screen Understanding (`ScreenCaptureService` + `ElectronScreenCaptureDriver`):**
   - `desktopCapturer.getSources` is exposed strictly via explicit user selection (`IPC_CHANNELS.TOOL_LIBRARY_PICK_SCREEN_SOURCE`) + authenticated `ScreenCaptureGrant` registration bound to `userId`.
   - Captures are **one-shot** in memory (`retainedOnDisk: false`), TTL-bounded (`30s–180s`), capped per agent (`5` entries max), and isolated by `(userId, agentId)` so Agent B cannot read Agent A's `captureId`.
   - Raw `imageBase64` / OCR text / screen text payloads are redacted from SQLite `solaris_tool_test_runs` summaries and audit logs.
   - Zero continuous polling, zero auto-camera activation, and zero mouse/keyboard remote control.

4. **Server-Side Agent Governance (`AgentSolarisBridgeService`):**
   - All 10 tools (`vision` & `screen` categories) execute strictly through `AgentSolarisBridgeService.executeForAgent(...)` with server-side `userId`, `agentId`, `conversationId`, `agent_solaris_tool_bindings`, and schema checks.

## Architecture Diagram

```mermaid
flowchart LR
  AgentChat["Chat Runtime / Galaxy Inspector"] --> Bridge["AgentSolarisBridgeService (ADR-0021)"]
  Bridge --> Registry["ToolDefinitionRegistry (vision + screen)"]
  Registry --> VisionTools["SOLARIS_VISION_TOOLS (5)"]
  Registry --> ScreenTools["SOLARIS_SCREEN_TOOLS (5)"]

  VisionTools --> F12Adapter["F12VisionAdapterService"]
  VisionTools --> OcrSvc["OcrService (WinRT / Tesseract)"]
  F12Adapter --> VMM["VisionModelManager + VisionEval (ADR-0018)"]
  F12Adapter --> Gateway["AIRuntimeGateway -> yolo_engine.py (ONNX)"]

  ScreenTools --> CapSvc["ScreenCaptureService (userId + agentId TTL cache)"]
  ScreenTools --> OcrSvc
  ScreenTools --> F12Adapter
  CapSvc --> IPC["ElectronScreenCaptureDriver (One-Shot Grant)"]
```

## Consequences

- **Positive:** Agents gain structured object detection, segmentation, pose estimation, real OCR, and one-shot screen understanding while strictly honoring ADR-0018 memory limits and ADR-0020 domain isolation.
- **Trade-off / Limitation:** Hosts without a downloaded YOLO ONNX model or host OCR language pack surface honest `needs-config` status until configured in Agent Vision or OS settings. Remote UI automation (click/type on OS desktop) remains explicitly out of scope.
