---
id: FEAT-008
title: "F08 — Tools and Permissions"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F08 — Tools and Permissions

## 1. Functional Scope & Purpose
F08 governs tool capabilities available to the companion, schema validation, permission levels (`read-only`, `user-action`, `system`), user confirmation gates, and closed-loop model tool calling.

## 2. Current Implementation & Confirmed Defect Status
- **Builtin Registry:** In `tool-executor.ts:22`:
  - `tool_stage_expression`: Triggers facial expressions and animations on Avatar Stage.
  - `tool_memory_recall`: Queries long-term memories with limit and query parameters.
  - `tool_system_diagnostics`: Inspects OS, Node version, memory usage.
- **Validation & Limits:** `validateParameters()` checks argument types, required fields, and enums. 5-second execution timeout and 64KB maximum result size enforced.
- **Confirmation Gate:** Tools with `requiresConfirmation: true` reject unconfirmed requests with `confirmation_required`.
- **Defect P1 (Remediated):** Formerly, tools were only mentioned in text in system instructions without an execution feedback loop. Remediated by implementing a structured tool calling loop in `server.ts` that detects tool invocations, invokes `ToolExecutor`, and performs bounded conversational follow-up.

## 3. Requirements & Acceptance Criteria
- AC-01: Unknown or disabled tools must be rejected with appropriate error codes (`unknown_tool`, `tool_disabled`).
- AC-02: Arguments must match JSON parameter schema definitions.
- AC-03: Sensitive tools must enforce explicit confirmation before execution.
- AC-04: Tool execution timeouts must reject after 5000ms.
- AC-05: Model tool-call loop must be bounded to prevent runaway recursion.

## Traceability & Cross-References

- **Feature ID**: `F-008` — **Tools Registry & Authorization Gate**

### Related Diagrams
- **`D-SEC-003`** (Tool Authorization & User Confirmation Sequence) — [`diagrams/security/D-SEC-003-tool-authorization.md`](../../../diagrams/security/D-SEC-003-tool-authorization.md)
- **`D-AI-002`** (Node.js & Python NDJSON v1.0 Streaming & Tool Mediation) — [`diagrams/ai-runtime/D-AI-002-node-python-communication.md`](../../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)

### Related Documents
- **`AI-TOOLS`** (Structured Tool Calling Security Boundary) — [`docs/ai/tools/tool-calling-boundary.md`](../../ai/tools/tool-calling-boundary.md)
- **`SEC-CONTROLS`** (Implemented Security Controls) — [`docs/security/security-controls.md`](../../security/security-controls.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/tool-executor.ts`](../../../apps/desktop/electron/server/tool-executor.ts)
- **Code**: [`apps/desktop/electron/server/routes/tools.routes.ts`](../../../apps/desktop/electron/server/routes/tools.routes.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/runtime/tool_bridge.py`](../../../services/ai-runtime/src/ycw_runtime/runtime/tool_bridge.py)
- **Code**: [`apps/desktop/src/workspace/views/ToolsView.vue`](../../../apps/desktop/src/workspace/views/ToolsView.vue)
- **Test**: [`apps/desktop/tests/tool-executor.spec.ts`](../../../apps/desktop/tests/tool-executor.spec.ts)
- **Test**: [`apps/desktop/tests/provider-security-tool-loop.spec.ts`](../../../apps/desktop/tests/provider-security-tool-loop.spec.ts)
- **Test**: [`apps/desktop/tests/tools-ui.spec.ts`](../../../apps/desktop/tests/tools-ui.spec.ts)
