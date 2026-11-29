# Canonical System Schemas

This directory contains versioned, machine-readable schema contracts organized across five domains:

| Directory | Scope | Files |
|---|---|---|
| [`common/`](common/error-envelope.schema.json) | Shared error & identifier contracts | `error-envelope.schema.json` |
| [`desktop/`](desktop/app-settings.schema.json) | Desktop preferences & Electron IPC | `app-settings.schema.json`, `desktop-ipc.schema.json` |
| [`backend/`](backend/system-diagnostics.schema.json) | Node Control Plane diagnostics | `system-diagnostics.schema.json` |
| [`ai-runtime/`](ai-runtime/README.md) | Bidirectional TS <-> Python NDJSON `v1.0` protocol | `protocol-envelope.schema.json`, `chat-turn.schema.json`, `tool-execution.schema.json`, `memory-retrieval.schema.json`, `runtime-lifecycle.schema.json` |
| [`openapi/`](openapi/auth-api.yaml) | HTTP REST contract specifications | `auth-api.yaml` |

> All JSON Schemas under `schemas/` are checked by Prettier (`pnpm lint`) and validated automatically in CI (`validate:governance`).
