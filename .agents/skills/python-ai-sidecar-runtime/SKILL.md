---
name: python-ai-sidecar-runtime
description: Build, maintain, and debug the independent asyncio Python AI Sidecar Runtime (`services/ai-runtime`) and its NDJSON v1.0 integration with the TypeScript Control Plane.
---

# Python AI Sidecar Runtime Skill

## When to use
Use when modifying `services/ai-runtime/`, `schemas/ai-runtime/`, `apps/desktop/electron/server/runtime/`, or Node <-> Python streaming, structured tool calling, and memory retrieval contracts.

## Invariants
1. **Strict Authority Split**: TypeScript owns SQLite (`vrm.db`), `AuthService`, OS `safeStorage` / `kms-master.enc`, `ToolExecutor` authorization/confirmation, and Electron/Avatar Stage APIs. Python is stateless and receives ephemeral keys & candidate data per request.
2. **Zero-Port NDJSON Protocol (`v1.0`)**: Communicate strictly over `stdin`/`stdout` NDJSON (`schemas/ai-runtime/protocol-envelope.schema.json`). Never print debug logs to `stdout`; all structured logs go to `stderr` after secret scrubbing.
3. **Windows Pipe Safety**: Read `stdin` via `os.read(fd, ...)` instead of `sys.stdin.buffer.readline()` in background threads so CPython on Windows shuts down cleanly with exit code `0` without `BufferedReader` finalization crashes.
4. **Python Interpreter Resolution**: Always resolve Python `>= 3.11` (`YCW_PYTHON_BIN`, `.venv`, or `py -3.12`) rather than assuming bare `python` on `PATH` is modern.
5. **Tool Confirmation Gate**: Python only emits `tool_call_request`; never bypass `ToolExecutor` confirmation or permission checks.

## Verification Commands
```powershell
py -3.12 -m pytest services/ai-runtime/tests -v
py -3.12 services/ai-runtime/scripts/benchmark_sidecar.py
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
pnpm test apps/desktop/tests/python-sidecar-integration.spec.ts
```
