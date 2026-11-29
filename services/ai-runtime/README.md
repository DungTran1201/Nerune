# YourCustomWaifu Python AI Runtime (`services/ai-runtime`)

Stateless, long-lived `asyncio` AI engine managed by the TypeScript/Electron Control Plane over versioned **NDJSON (`v1.0`)** on `stdin`/`stdout`.

## Responsibilities & Boundaries
- **Allowed**: Multi-provider LLM streaming & structured tool calling (Gemini, OpenAI, Anthropic), agent prompt/context orchestration, memory ranking/compression over TypeScript-supplied candidates, and local/multimodal/ONNX inference.
- **Forbidden**: Direct SQLite database access, Electron API access, OS credential storage, or autonomous tool execution (all tool invocations go back to TypeScript `ToolExecutor` via `tool_call_request`).
- **Logs & Secrets**: `stdout` is strictly reserved for NDJSON protocol frames. Structured logs go to `stderr` with secret redaction. API keys exist ephemerally per-request in memory only.

## Running Standalone

Using Python 3.12+ (recommended on this workstation via `py -3.12`):

```powershell
$env:PYTHONPATH = "services/ai-runtime/src"
py -3.12 -m ycw_runtime.main --health-check
py -3.12 -m pytest services/ai-runtime/tests -v
```

## PyO3 / Maturin Future Seam
Compute-intensive vector similarity (`cosine_similarity_batch`) and lexical tokenization live behind `ycw_runtime.compute.backend.ComputeBackend`. If profiling identifies CPU bottlenecks, a compiled Rust `ycw_native` wheel built via Maturin can be dropped in without changing orchestration or protocol code.
