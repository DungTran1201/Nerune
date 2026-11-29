---
id: OPS-RUNTIME
title: Runtime Lifecycle & Sidecar Management
domain: operations
status: verified
owner: devops-sre
last_verified: 2026-11-29
---

# Runtime Management

- Embedded Control Plane binds `127.0.0.1:3000` (falling back to dynamic port `0` if port `3000` is occupied by an unrelated process).
- `AutoSelectAIRuntimeGateway` spawns `PythonSidecarGateway` whenever Python `>= 3.11` is resolved; otherwise uses `LocalTSRuntimeGateway` cleanly.
- `GET /api/v1/runtime/health` (authenticated) reports active gateway, concurrency counters, and Python RSS/CPU metrics without exposing credentials.
