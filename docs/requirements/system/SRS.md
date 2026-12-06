---
id: REQ-SRS-001
title: System Requirements Specification
domain: requirements
status: verified
owner: business-analyst
last_verified: 2026-11-29
---

# System Requirements (`SRS`)

| ID | Feature | Requirement | Verification Evidence |
|---|---|---|---|
| `FR-AUTH-001` | `F-001` | Register, login, refresh, logout, password reset, account deletion using `scrypt` & SHA-256 session tokens | `apps/desktop/tests/auth.spec.ts` |
| `FR-SEC-001` | `F-001`/`F-002` | Encrypt provider API keys via AES-256-GCM wrapped by OS `safeStorage` (`kms-master.enc`), returning only masked `keyHint` | `apps/desktop/tests/crypto-security.spec.ts` |
| `FR-CHAT-001` | `F-006` | Multi-turn chat completion + SSE token streaming (`POST /api/v1/chat/stream`) + explicit cancellation (`POST /api/v1/chat/cancel`) | `chat-streaming-tools.spec.ts`, `python-sidecar-integration.spec.ts` |
| `FR-CHAT-002` | `F-006` | Right-side Code Artifact & Direct Compilation Pane for assistant `html`/`svg`/`javascript`/`python` snippets (`POST /api/v1/code/preview`, `POST /api/v1/code/execute`) | `chat-code-sandbox.spec.ts` |
| `FR-TOOL-001` | `F-008` | Native structured tool declarations with server-side `ToolExecutor` schema validation and `requiresConfirmation` gating | `tool-executor.spec.ts`, `provider-security-tool-loop.spec.ts` |
| `FR-MEM-001` | `F-007` | User-isolated memory CRUD plus hybrid lexical/vector relevance ranking & `maxChars` prompt budget compression | `companion-memory.spec.ts`, `test_agent_tool_calling_and_memory.py` |
| `FR-MEM-101..107` | `F-007` (`F-MEM-01..06`) | Neural Memory Graph: Neurons, typed Synapses, 15-stage lifecycle, epistemic guards, Outbox indexing, `MemoryCapsule`, and Graph UI ([`FEAT-007-NEURAL-REQ`](../../features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md)) | `neural-memory-foundation.spec.ts`, `neural-memory-e2e.spec.ts`, `memory-graph-ui.spec.ts` |
| `FR-STG-001` | `F-010` | Independent frameless VRM Stage with LookAt, autonomic blink, click-through hotkey, and single-instance guarantee | `stage-lifecycle.spec.ts`, `vrm-blink.spec.ts`, `vrm-pose.spec.ts` |
