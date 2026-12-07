---
id: GUIDE-ONBOARDING
title: Developer Onboarding Tour & System Mental Model
domain: operations
owner: technical-writer
status: active
last_verified: 2026-12-07
---

# Developer Onboarding Tour

## Purpose
Gives a new developer a fast, accurate mental model of how **YourCustomWaifu** works across its four runtime boundaries and the exact order to read project documentation without wading through historical archives.

## 1. System Mental Model (4 Boundaries)

1. **Sandboxed Renderers (`apps/desktop/src/`)**: Vue 3 UI (`workspace/`) and Three.js VRM renderer (`avatar-stage/`) run with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`. They never import Node APIs or touch SQLite directly.
2. **Electron Main Process (`apps/desktop/electron/main/`)**: Owns OS integration only — independent `Workspace` and `Avatar Stage` windows, Tray, Global Shortcuts, `safeStorage`, file/directory pickers (`IngestGrantRegistry`), and bootstrapping the embedded server with a unique `instanceId`.
3. **TypeScript Control Plane (`apps/desktop/electron/server/`)**: Sole authority over SQLite (`vrm.db`), authentication, AES-256-GCM secret vault, `ToolExecutor`, `ChangeSetValidator`, `CodeSandboxService`, and HTTP/SSE routes on `127.0.0.1`.
4. **Python AI Sidecar (`services/ai-runtime/`)**: Stateless `asyncio` process speaking NDJSON v1.0 over `stdin`/`stdout`. Runs LangGraph/LangChain provider adapters, memory routing, and document ingestion using ephemeral credentials per request; falls back to `LocalTSRuntimeGateway` when Python is absent.

## 2. Recommended Reading Order

1. **Setup & Run:** [`README.md`](../../README.md) -> [`docs/operations/development-guide.md`](../operations/development-guide.md)
2. **Architecture & Contracts:** [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../architecture/system/COMPONENT-AND-DEPLOYMENT.md) -> [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md) -> [`docs/data/migrations.md`](../data/migrations.md)
3. **Domain Mechanism Guides:**
   - Memory System: [`docs/domains/memory-system.md`](../domains/memory-system.md)
   - Desktop Windows & VRM Stage: [`docs/features/F10-avatar-stage/SPEC.md`](../features/F10-avatar-stage/SPEC.md)
   - Security & Sandbox Controls: [`docs/security/security-controls.md`](../security/security-controls.md)
4. **Before Coding:** [`AGENTS.md`](../../AGENTS.md) -> [`docs/engineering/CODE-STANDARDS.md`](../engineering/CODE-STANDARDS.md) -> [`docs/development/adding-a-feature.md`](../development/adding-a-feature.md) -> [`docs/development/debugging-guide.md`](../development/debugging-guide.md)
5. **Machine-Readable Contracts (Single Source of Truth):**
   - IPC & DTOs: [`packages/platform-contracts/src/index.ts`](../../packages/platform-contracts/src/index.ts)
   - HTTP APIs: [`schemas/openapi/auth-api.yaml`](../../schemas/openapi/auth-api.yaml) & [`schemas/openapi/memory-observatory-api.yaml`](../../schemas/openapi/memory-observatory-api.yaml)
   - Sidecar NDJSON: [`schemas/ai-runtime/`](../../schemas/ai-runtime/README.md)
