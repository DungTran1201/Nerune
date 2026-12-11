---
id: FEAT-AGX-TOOL-AUTHZ
title: "SOLARIS Agent Galaxy — Tool Execution Security & Governance"
domain: features
status: implemented
last_updated: 2026-12-11
---

# Tool Execution Security & Governance

Implemented in `apps/desktop/electron/server/security/agent-tool-authorization.service.ts` and enforced on every invocation of `ToolExecutor.execute()`.

## 13-Point Authorization Gate
Before any F08 tool handler runs under an agent or chat request (`requireAgentBinding: true` or supplied `agentId`/`conversationId`):
1. Conversation ownership verified for `userId`.
2. If both `conversationId` and `agentId` are supplied, backend verifies `conversation.agentId === agentId` (prevents client-side spoofing).
3. Agent exists under `userId` and `agent.status === "active"`.
4. Tool record resolved cleanly under `userId`.
5. `AgentToolBinding` exists for `(agent.id, tool.id)` (`tool_not_bound` if absent).
6. Binding is active (`binding.enabled === true`) (`tool_disabled` if false).
7. Global `tool.enabled === true` (`tool_disabled`).
8. Handler registration verified (`handlerAvailable && executionSource === "f08-companion"` -> `not_executable` otherwise).
9. Tool runtime status check (`not_executable` / `restricted` / `needs-config` rejected).
10. Permission rank checked (`read-only` < `user-action` < `system`). User Rules or system instructions cannot escalate permission ranks.
11. Confirmation gate enforced when `tool.requiresConfirmation`, `binding.confirmationPolicy === "always"`, or agent-bound `system` permission applies (`confirmation_required`).
12. Parameter schema type/required validation enforced in `ToolExecutor`.
13. Execution timeout (`DEFAULT_TIMEOUT_MS`) and output size cap (`MAX_RESULT_BYTES`) enforced; structured `AgentAuditEvent` logged without secrets or tokens.

## ADR-0020 Preservation
F13 `services/tool-library` (`tool-library.routes.ts`) remains strictly isolated from `ToolExecutor` and never exposes unapproved filesystem handlers to LLM tool definitions.
