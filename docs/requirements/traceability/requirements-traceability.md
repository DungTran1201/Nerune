---
id: REQ-TRACE-001
title: Cross-Functional Traceability Matrix
domain: requirements
status: verified
owner: qa-engineer
last_verified: 2026-11-29
---

# Requirements Traceability Matrix

| Req ID | Feature | ADR / Doc | Diagram ID | Source Modules | Test Cases |
|---|---|---|---|---|---|
| `FR-AUTH-001` | `F-001` | `ADR-0003`, `features/F01-account-security/SPEC.md` | `D-SEC-005`, `D-SEC-007` | `electron/server/auth-service.ts`, `routes/auth.routes.ts` | `auth.spec.ts`, `auth-ui.spec.ts` |
| `FR-SEC-001` | `F-001`, `F-002` | `security/electron-security-baseline.md` | `D-SEC-001`, `D-SEC-002` | `electron/server/crypto.ts`, `main/security.ts` | `crypto-security.spec.ts`, `security.spec.ts` |
| `FR-CHAT-001` | `F-006` | `ADR-0004`, `features/F06-chat-conversation/SPEC.md` | `D-AI-001`, `D-AI-002`, `D-AI-003` | `routes/chat.routes.ts`, `python-sidecar-gateway.ts`, `services/ai-runtime` | `chat-streaming-tools.spec.ts`, `python-sidecar-integration.spec.ts` |
| `FR-TOOL-001` | `F-008` | `features/F08-tools-permissions/SPEC.md` | `D-SEC-003`, `D-COM-003` | `tool-executor.ts`, `tool_bridge.py` | `tool-executor.spec.ts`, `provider-security-tool-loop.spec.ts` |
| `FR-MEM-001` | `F-007` | `features/F07-memory/SPEC.md`, `data/data-architecture.md` | `D-DATA-001`, `D-DATA-002` | `companion-repository.ts`, `memory/retriever.py` | `companion-memory.spec.ts`, `test_agent_tool_calling_and_memory.py` |
| `FR-STG-001` | `F-010` | `features/F10-avatar-stage/SPEC.md` | `D-DES-001`, `D-DES-002` | `electron/main/index.ts`, `src/avatar-stage/*`, `src/vrm/*` | `stage-lifecycle.spec.ts`, `vrm-blink.spec.ts`, `vrm-pose.spec.ts`, `test:smoke` |
