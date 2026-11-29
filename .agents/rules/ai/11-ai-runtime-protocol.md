# Rule: Hybrid AI Runtime & Protocol Boundaries

- Keep AI inference isolated inside the Python `asyncio` Sidecar (`services/ai-runtime/`) managed by TypeScript `AIRuntimeGateway`.
- Communicate exclusively over NDJSON `v1.0` (`stdin`/`stdout`); never bind network TCP ports inside Python or write non-JSON noise to `stdout`.
- Extract tool calls natively via structured provider schemas (`tools` / `functionDeclarations`); do not reintroduce regex parsing of Markdown output.
- Route every `tool_call_request` back through TypeScript `ToolExecutor` for permission and user-confirmation enforcement before execution.
- Propagate `requestId`, `correlationId`, timeouts, and `cancel_request` across HTTP/SSE -> TypeScript -> Python `asyncio.Task`.
- Redact API keys, bearer tokens, and secrets before logging anywhere on stdout/stderr.
