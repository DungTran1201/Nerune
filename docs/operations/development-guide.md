---
id: OPS-DEV-GUIDE
title: Local Development Guide
domain: operations
status: verified
owner: devops-sre
last_verified: 2026-11-29
---

# Local Development Guide

## Prerequisites
- **Node.js**: `v22+` / `v24.18.0` and **pnpm** `12.x`
- **Python (for AI Sidecar)**: `>= 3.11` with `pydantic>=2.8` and `httpx>=0.27` (on Windows `py -3.12`, or `.venv` under `services/ai-runtime/.venv`, or set `YCW_PYTHON_BIN`).

## Commands
```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
pnpm install
pnpm dev         # Starts Electron Workspace + Avatar Stage + Control Plane + Python AI Sidecar
pnpm dev:guest   # Guest Preview without authentication setup
```
