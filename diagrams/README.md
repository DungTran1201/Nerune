# System Diagrams Index

This directory contains visual architectural and procedural projections derived from canonical ADRs, schemas, and specifications.

---

## Diagram Catalog

| Category | Diagram File | Source Documentation | Description |
| :--- | :--- | :--- | :--- |
| **Architecture** | [`architecture/web-desktop-monorepo.mmd`](architecture/web-desktop-monorepo.mmd) | [`docs/01-planning/target-architecture.md`](../docs/01-planning/target-architecture.md) | Component boundaries and dependency flow between apps and shared packages. |
| **Architecture** | [`architecture/hybrid-ai-runtime.mmd`](architecture/hybrid-ai-runtime.mmd) | [`docs/architecture/AI-RUNTIME-ARCHITECTURE.md`](../docs/architecture/AI-RUNTIME-ARCHITECTURE.md) | Dual-plane TypeScript Control Plane + Python AI Sidecar over NDJSON `v1.0`. |
| **Sequence** | [`sequence/electron-startup.mmd`](sequence/electron-startup.mmd) | [`docs/04-security/electron-security-baseline.md`](../docs/04-security/electron-security-baseline.md) | Electron startup, security isolation, and IPC contextBridge handshake. |
| **Sequence** | [`sequence/chat-streaming-python-sidecar.mmd`](sequence/chat-streaming-python-sidecar.mmd) | [`docs/sequence/CHAT-STREAMING-TOOL-LIFECYCLE.md`](../docs/sequence/CHAT-STREAMING-TOOL-LIFECYCLE.md) | SSE streaming, bidirectional tool confirmation loop, and request cancellation. |
| **Deployment** | [`deployment/web-and-desktop-build.mmd`](deployment/web-and-desktop-build.mmd) | [`docs/06-operations/development-and-release.md`](../docs/06-operations/development-and-release.md) | Monorepo CI quality gates, compilation, and distribution packaging. |
