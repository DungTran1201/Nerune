---
id: OPS-TROUBLESHOOT
title: Troubleshooting Guide
domain: operations
status: verified
owner: devops-sre
last_verified: 2026-11-29
---

# Troubleshooting

1. **Electron exits immediately or `app` is `undefined` on Windows**: Remove `ELECTRON_RUN_AS_NODE` in PowerShell (`Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`).
2. **Sidecar falls back to `local-ts-runtime`**: Check that Python `>= 3.11` (not system `3.8`) has `pydantic` & `httpx` installed, or set `YCW_PYTHON_BIN`.
3. **Port 3000 conflict**: Verified automatically via `/api/v1/health` probe; dynamic fallback port is propagated via `app:get-api-base-url`.
