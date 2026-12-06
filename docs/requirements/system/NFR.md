---
id: REQ-NFR-001
title: Non-Functional Requirements
domain: requirements
status: verified
owner: system-architect
last_verified: 2026-11-29
---

# Non-Functional Requirements (`NFR`)

- **`NFR-SEC-001` (Process Isolation)**: Renderers enforce `contextIsolation: true`, `nodeIntegration: false`, strict CSP, and `validateIpcSender`.
- **`NFR-SEC-002` (Zero Port Exposure)**: Python AI sidecar communicates strictly over NDJSON `stdin`/`stdout` pipes (`stdout` reserved for protocol, `stderr` scrubbed of keys).
- **`NFR-PERF-001` (Low IPC Overhead)**: Steady-state NDJSON roundtrip `< 5 ms` (`1.85 ms` observed sequential avg in `benchmark_sidecar.py`).
- **`NFR-REL-001` (Fault & Crash Isolation)**: Single request errors or Python sidecar exit never crash Electron Main or sibling requests; automatic sidecar recovery succeeds on subsequent call.
- **`NFR-MEM-001` (Zero-Idle-RAM Code Sandbox & Bounded Buffers)**: Code Artifact side pane mounts lazily with a single shared `<iframe>`, ephemeral server preview cache (`<= 8` entries, `<= 128 KB`), bounded console/output buffers (`<= 100` logs, `<= 64 KB` stdio), and ephemeral one-shot `python -I -B` execution (`0 MB` idle RAM).
