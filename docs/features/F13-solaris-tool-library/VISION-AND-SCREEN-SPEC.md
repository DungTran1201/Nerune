# SOLARIS Computer Vision & Screen Understanding Specification (F13 + F12 Bridge)

## Overview

Extends the SOLARIS Tool Library (`packages/shared/src/solaris-vision-catalog.ts`, `solaris-screen-catalog.ts`) with two dedicated Agent Galaxy tool categories (Planets) and 10 server-executed tools (Satellites), backed by F12 Vision ONNX inference (`ADR-0018`), real host OCR (`WinRtOcrBackend` / `TesseractCliOcrBackend`), and one-shot grant-gated `desktopCapturer` capture.

## Galaxy Spatial Mapping

- Planet **`Computer Vision`** (`categoryId: "vision"`):
  1. `vision_detect_objects` (`read-only`) — F12 YOLO object detection (`label`, `confidence`, `bbox`).
  2. `vision_segment_image` (`read-only`) — F12 YOLO instance segmentation (`polygon` + `bbox`).
  3. `vision_estimate_pose` (`read-only`) — F12 YOLO human pose keypoints (17 COCO joints).
  4. `vision_analyze_image` (`read-only`) — Combined image metadata + ready YOLO detection + real OCR status.
  5. `vision_read_text` (`read-only`) — Real OCR line/word extraction with bounding coordinates.
- Planet **`Screen Understanding`** (`categoryId: "screen"`):
  1. `screen_capture` (`scoped-action`) — Explicit one-shot capture using an authenticated `screenGrantId` (`retainedOnDisk: false`).
  2. `screen_read_text` (`read-only`) — Real OCR across an owned `captureId` or explicit `screenGrantId`.
  3. `screen_detect_elements` (`read-only`) — Locates OCR text regions & optional F12 visual objects with screen coordinates.
  4. `screen_understand` (`read-only`) — Structures layout zones (`top_bar`, `middle_workspace`, `bottom_bar`), extracted text, visual detections, and capability readiness.
  5. `screen_compare` (`read-only`) — Deterministic spatial diff grid (`changedRegions`, `similarityScore`) + OCR line diff between two frames/captures.

## Execution & Security Flow

```mermaid
sequenceDiagram
  participant User as User (Electron Workspace)
  participant IPC as IPC: TOOL_LIBRARY_PICK_SCREEN_SOURCE
  participant HTTP as /api/v1/tool-library/screen-grants
  participant Bridge as AgentSolarisBridgeService
  participant Handler as Screen/Vision Handler
  participant F12 as F12VisionAdapter / OcrService / ScreenCapture

  User->>IPC: Authorize screen or window
  IPC-->>User: Selected source metadata
  User->>HTTP: POST /screen-grants (Session + CSRF)
  HTTP-->>User: screenGrantId bound to userId

  User->>Bridge: executeForAgent(userId, agentId, "screen_understand", { screenGrantId })
  Bridge->>Bridge: Verify Agent ownership, Binding enabled, Schema
  Bridge->>Handler: Invoke with (userId, agentId, services)
  Handler->>F12: One-shot capture -> In-memory buffer (TTL 90s, never saved to disk)
  F12-->>Handler: OCR lines + F12 detections + readiness
  Handler-->>Bridge: Structured response (retainedOnDisk: false)
  Bridge-->>User: Validated output (raw image & screen text redacted from SQLite run history)
```

## Security Controls

1. **No Auto-Downloads or Model Mutations:** Vision tools inspect existing ready/hardware-eligible models in `VisionModelManagerService` only.
2. **Real OCR Only:** `vision_read_text` and `screen_read_text` never fall back to fake YOLO object labels; missing OCR runtime throws `ocr_backend_unavailable` (`needs-config`).
3. **Ephemeral Screen Buffer Ownership:** Each `captureId` is keyed in memory with `(userId, agentId, expiresAt)` and evicted after `30s–180s` or `>5` captures per agent. Cross-agent or cross-user access fails with `permission_denied`.
4. **No Surveillance / Remote Control:** Continuous screen polling, silent webcam activation, and OS mouse/keyboard automation are strictly absent.
5. **Log & History Redaction:** `ToolTestService.summarizeInput` / `summarizeOutput` replace `imageBase64*` with byte counts and `text` / `ocrText` / `textSummary` with character counts so sensitive screen content is not persisted to SQLite.

## HTTP & IPC Endpoints

- `IPC_CHANNELS.TOOL_LIBRARY_PICK_SCREEN_SOURCE`: Native picker dialog returning authorized screen/window metadata.
- `GET /api/v1/tool-library/screen-grants`: Lists active `SolarisScreenGrantDTO` items owned by `sessionUser.user.id`.
- `POST /api/v1/tool-library/screen-grants`: Registers a user-owned screen grant (`sourceId`, `sourceName`, `sourceKind`).
- `DELETE /api/v1/tool-library/screen-grants/:grantId`: Revokes a user-owned screen grant.
- `GET /api/v1/tool-library/vision-ocr-status`: Reports real-time readiness of host OCR and F12 Vision tasks (`ready` vs `needs-config`).
