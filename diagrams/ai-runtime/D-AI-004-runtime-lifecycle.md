---
id: D-AI-004
title: Python Sidecar Process Lifecycle & Crash Recovery
domain: ai-runtime
type: state
status: verified
owner: performance-engineer
related_docs:
  - docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md
  - docs/operations/runtime-management.md
related_features:
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Python Sidecar Process Lifecycle & Crash Recovery

## Purpose
Lifecycle states of `PythonSidecarGateway` from interpreter discovery (`python >= 3.11`) through crash recovery and graceful shutdown.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> Idle: createManagedServer()
    Idle --> Probing: First request or startup warmup
    Probing --> Handshaking: Found Python >=3.11 (YCW_PYTHON_BIN / .venv / py -3.12)
    Probing --> LocalTSFallback: Python >=3.11 unavailable (LocalTSRuntimeGateway)
    Handshaking --> Ready: handshake_ack received
    Ready --> Ready: Concurrent NDJSON requests & health_check
    Ready --> Crashed: Unexpected child exit (rejects in-flight with 503 runtime_crashed)
    Crashed --> Handshaking: Next request triggers backoff-guarded respawn
    Ready --> Draining: Electron will-quit / server dispose -> shutdown frame
    Draining --> Stopped: shutdown_ack + close stdin (exit code 0)
    LocalTSFallback --> Stopped: dispose()
```

## Components
- `python-interpreter.ts`: Caches interpreter probe (`>= 3.11`) and skips legacy Python 3.8.
- `PythonSidecarGateway`: Isolates crashes cleanly without taking down Electron.

## Related Documents
- [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md)
- [`docs/operations/runtime-management.md`](../../docs/operations/runtime-management.md)
