---
id: OPS-DOCKER
title: Docker Build, Image & Container Deployment Workflow
domain: operations
owner: devops-sre
status: verified
last_verified: 2026-11-30
---

# Docker Build, Image & Container Deployment Workflow

This guide documents the reproducible Docker multi-stage build, image lifecycle, and container deployment workflow for **YourCustomWaifu** (Control Plane, Python AI Sidecar, CI Runner, and built Workspace Static Preview).

> **Desktop-First Scope Reminder**
> Native Electron windowing (`BrowserWindow`, transparent `Avatar Stage`, Windows DPAPI `safeStorage`, System Tray, and global shortcuts) runs on the host desktop OS. Docker packages and verifies the **TypeScript Control Plane**, **Python 3.12 AI Sidecar (`services/ai-runtime`)**, **CI Quality Gates**, and **built Vite renderer preview (`apps/desktop/dist`)**.

---

## 1. Multi-Stage Images & Targets ([`Dockerfile`](../../Dockerfile))

| Target / Image | Base | Purpose | Port / Transport | User |
|---|---|---|---|---|
| `yourcustomwaifu/control-plane` | `python:3.12-slim-bookworm` + Node `24` | Compiled TS Control Plane (`node:sqlite` WAL) + Python `ycw-ai-runtime` NDJSON sidecar | `3000/tcp` HTTP + `stdin`/`stdout` NDJSON | `ycw` (`1001`) |
| `yourcustomwaifu/ai-runtime` | `python:3.12-slim-bookworm` | Standalone Python `asyncio` AI sidecar (`ycw_runtime.main`) | `stdin`/`stdout` NDJSON v1.0 | `ycw` (`1001`) |
| `yourcustomwaifu/workspace-preview` | `nginx:1.27-alpine` | Static preview of built Vue 3 Workspace + Three.js Stage + `/api/` proxy | `80/tcp` (host `4173`) | `nginx` |
| `yourcustomwaifu/ci-runner` | `python:3.12-slim-bookworm` + Node `24` | Clean-room CI execution (`lint`, `typecheck`, `vitest`, `pytest`, `build`) | Ephemeral job | `root` |

---

## 2. Environment & Secret Configuration

1. Copy `.env.example` to `.env` (never commit `.env` to Git):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Set a strong `KMS_MASTER_KEY` (required when Electron OS `safeStorage` is not present):
   ```powershell
   # Generate a 256-bit hex secret
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```
3. Persistent SQLite data (`vrm.db`, WAL/SHM) is stored in the named Docker volume `ycw_sqlite_data` mounted at `/data`.

---

## 3. Image & Container Lifecycle Commands

### Using Helper Script (PowerShell)

```powershell
# Build all images (control-plane, workspace-preview, ai-runtime, ci-gate)
.\scripts\docker\ycw-docker.ps1 -Action build

# Run full CI quality gate inside clean Docker container
.\scripts\docker\ycw-docker.ps1 -Action test

# Deploy runtime stack (control-plane + workspace-preview) and wait for healthchecks
.\scripts\docker\ycw-docker.ps1 -Action up

# Execute live API + sidecar + preview smoke acceptance checks
.\scripts\docker\ycw-docker.ps1 -Action smoke

# Inspect images, containers, and persistent volumes
.\scripts\docker\ycw-docker.ps1 -Action status

# View logs or stop stack
.\scripts\docker\ycw-docker.ps1 -Action logs -Service control-plane
.\scripts\docker\ycw-docker.ps1 -Action down
```

### Using Docker / Docker Compose Directly

```bash
# Build individual targets
docker build --target control-plane -t yourcustomwaifu/control-plane:dev .
docker build --target ai-runtime -t yourcustomwaifu/ai-runtime:dev .
docker build --target workspace-preview -t yourcustomwaifu/workspace-preview:dev .
docker build --target ci-runner -t yourcustomwaifu/ci-runner:dev .

# Run CI verification gate
docker compose --profile ci run --rm ci-gate

# Start production-like Control Plane + Workspace Preview
docker compose up -d --wait

# Verify standalone Python sidecar readiness
docker compose --profile sidecar run --rm ai-runtime python -m ycw_runtime.main --health-check

# Stop containers (preserves ycw_sqlite_data) or full clean (-v)
docker compose down
docker compose --profile sidecar --profile ci down -v
```

---

## 4. Traceability & Cross-References

- **Diagram**: [`D-DEP-003` (Docker Build & Container Deployment Pipeline)](../../diagrams/deployment/D-DEP-003-docker-pipeline.md)
- **Runtime Management**: [`OPS-RUNTIME`](runtime-management.md)
- **Local Development**: [`OPS-DEV-GUIDE`](development-guide.md)
