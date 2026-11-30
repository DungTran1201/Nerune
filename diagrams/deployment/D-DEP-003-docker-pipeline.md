---
id: D-DEP-003
title: Docker Multi-Stage Build & Container Deployment Pipeline
domain: deployment
type: deployment
status: verified
owner: devops-sre
related_docs:
  - docs/operations/docker-build-and-deploy.md
  - docs/operations/runtime-management.md
related_features:
  - F01-ACCOUNT
  - F06-CHAT
  - F11-SETTINGS
last_verified: 2026-11-30
---

# Docker Multi-Stage Build & Container Deployment Pipeline

## Purpose
Illustrates the multi-stage Docker build graph, isolated CI verification target, and Docker Compose runtime container topology with persistent SQLite volume and Python AI sidecar execution.

## Diagram

```mermaid
flowchart LR
    subgraph Build["Multi-Stage Dockerfile"]
        NodeBase["node:24-bookworm-slim + pnpm@12.23.0"] --> NodeDeps["node-deps (frozen-lockfile)"]
        NodeDeps --> NodeBuild["node-build (packages/* + dist-electron + dist)"]
        PyBase["python:3.12-slim-bookworm"] --> PyBuild["python-builder (/opt/ycw-venv)"]
        NodeBuild --> CIRunner["Target: ci-runner (Node 24 + Python 3.12)"]
        PyBuild --> AIRuntime["Target: ai-runtime (ycw_runtime.main)"]
        NodeBuild --> ControlPlane["Target: control-plane (Node 24 + Python 3.12)"]
        PyBuild --> ControlPlane
        NodeBuild --> WorkspacePreview["Target: workspace-preview (nginx:1.27-alpine)"]
    end

    subgraph Runtime["Docker Compose Runtime Stack"]
        CP["ycw-control-plane (:3000)\nNon-root ycw user\nHealth: /api/v1/health"] <-->|"NDJSON v1.0 stdin/stdout"| Sidecar["ycw_runtime.main\n(/opt/ycw-venv/bin/python)"]
        CP <-->|"WAL Read/Write"| Vol[("Volume: ycw_sqlite_data\n/data/vrm.db")]
        WP["ycw-workspace-preview (:4173)"] -->|"/api/* proxy & CORS"| CP
    end

    ControlPlane --> CP
    WorkspacePreview --> WP
```

## Components
- **`ci-runner`**: Reproducible Linux CI container running Prettier, TypeScript/Vue typecheck, Vitest (including real Python sidecar integration), Pytest, and desktop bundle build.
- **`control-plane`**: Hardened non-root runtime container executing `apps/desktop/dist-electron/server/index.js` paired with `/opt/ycw-venv` for `PythonSidecarGateway` NDJSON v1.0 execution.
- **`workspace-preview`**: Nginx container serving built `apps/desktop/dist/` (`index.html`, `stage.html`) with `/api/` reverse proxy and security headers.
- **`ai-runtime`**: Standalone Python 3.12 sidecar image with `--health-check` verification.

## Traceability & Cross-References

### Related Documents
- **`OPS-DOCKER`** (Docker Build & Deploy Workflow) — [`docs/operations/docker-build-and-deploy.md`](../../docs/operations/docker-build-and-deploy.md)
- **`OPS-RUNTIME`** (Runtime Management) — [`docs/operations/runtime-management.md`](../../docs/operations/runtime-management.md)

### Source Code & Infrastructure
- **Code**: [`Dockerfile`](../../Dockerfile)
- **Code**: [`docker-compose.yml`](../../docker-compose.yml)
- **Code**: [`docker/nginx.workspace.conf`](../../docker/nginx.workspace.conf)
- **Code**: [`scripts/docker/ycw-docker.ps1`](../../scripts/docker/ycw-docker.ps1)
