---
id: QUAL-TEST-STRAT
title: Multi-Runtime Test Strategy
domain: quality
status: verified
owner: test-engineer
last_verified: 2026-11-29
---

# Test Strategy

- **Unit & Contract (`apps/desktop/tests/`)**: Auth/crypto, repository storage, bounds safety, notch geometry, provider adapters, schema validation, secret redaction.
- **Integration & E2E**: HTTP control plane tests (`chat-streaming-tools.spec.ts`) and live Node <-> Python child-process tests (`python-sidecar-integration.spec.ts`).
- **Python Runtime (`services/ai-runtime/tests/`)**: Async SSE parsers, ToolBridge confirmation, Semaphore concurrency, Windows pipe NDJSON subprocess lifecycle.
- **Desktop Runtime Smoke**: `electron-smoke.cjs` & `guest-smoke.cjs` running against built Electron bundles.
