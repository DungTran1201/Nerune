# AI Runtime Protocol Schemas (`v1.0`)

Machine-readable JSON Schemas (`draft/2020-12`) governing all communication between the **TypeScript Control Plane** (`apps/desktop/electron/server/`) and the **Python AI Sidecar Runtime** (`services/ai-runtime/`).

## Files

- `protocol-envelope.schema.json`: Versioned NDJSON framing envelope (`protocolVersion`, `type`, `requestId`, `correlationId`, `timestamp`, `payload`).
- `chat-turn.schema.json`: Chat execution request (`chat_request`), streaming deltas (`chat_delta`), completion payload (`chat_complete`), and normalized error payload (`error`).
- `tool-execution.schema.json`: Native structured tool definitions, `tool_call_request` (Python -> TypeScript), and `tool_call_result` (TypeScript -> Python).
- `memory-retrieval.schema.json`: Query + candidate memory items passed from TypeScript SQLite to Python for ranking, semantic scoring, and context compression.
- `agent-vision.schema.json`: Real-time YOLO Detection, Segmentation, and Pose Estimation ONNX model load, unload, and frame inference contracts (`vision_load_model`, `vision_unload_model`, `vision_infer_frame`).
- `runtime-lifecycle.schema.json`: Handshake, health check metrics, provider verification (`provider_test_request` / `provider_test_result`), request cancellation, and graceful shutdown frames.
