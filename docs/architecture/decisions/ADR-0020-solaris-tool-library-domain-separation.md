---
id: ADR-0020
title: "ADR-0020: Solaris Standalone Tool Library Domain Separation"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-12-10
---

# ADR-0020: Solaris Standalone Tool Library Domain Separation

- **Status**: Accepted
- **Date**: 2026-12-10
- **Owners**: System Architect, Security Engineer, Vue UI Engineer, Electron Runtime Engineer

## Context

YourCustomWaifu already contains an Agent-centric tool system (`F08`): `ToolExecutor` (`apps/desktop/electron/server/tool-executor.ts`), `/api/v1/tools*` (`tools.routes.ts`), SQLite `tools` and `agent_tools` tables, `ContextComposerService` prompt injection, and the Python AI sidecar `ToolBridge`. That system couples tool definitions to per-user SQLite rows (`enabled` toggles, `agent_tools` bindings, and LLM chat execution).

Feature `F13` (**Solaris**) introduces a standalone, system-managed Tool Library & Management System organized as an interactive 3D Solar System. Solaris requires immutable system-defined categories and tool schemas, user-level tool configurations, native directory grants, schema-driven manual test execution, and strict isolation from the LLM/Agent execution loop.

## Decision

1. **Separate Domain & Catalog**: Build `apps/desktop/electron/server/tool-library/` as an independent bounded domain (`ToolDefinitionRegistry`, `ToolCatalogService`, `ToolConfigurationService`, `ToolTestService`, `DirectoryGrantService`, `FileAccessPolicy`) completely decoupled from `ToolExecutor` and `agent_tools`.
2. **Preserve Legacy Agent Tools (`F08`) Unchanged**: Keep `ToolExecutor`, `tools.routes.ts`, `tools`, `agent_tools`, `ContextComposerService`, and Python `tool_bridge.py` intact with zero behavioral changes or data migrations against legacy tables.
3. **Exclude Agent & Python Runtime**: Solaris executes natively in the TypeScript Control Plane (`/api/v1/tool-library/*`) paired with narrow Electron preload file/directory grant IPC (`tool-library:*`). Python AI sidecar (`services/ai-runtime`) is neither modified nor invoked.
4. **Independent Test Runner & Additive Persistence**: `ToolTestService` validates inputs against each `ToolCatalogDefinition`, checks `DirectoryGrantService` authorization for filesystem tools, executes read-only handlers with explicit timeouts and output caps, and stores sanitized configuration/history in additive SQLite Migration `013` (`solaris_tool_configs`, `solaris_tool_test_runs`).
5. **Repurpose Workspace Entry Safely**: Repurpose `ToolsView.vue` to render Solaris while preserving legacy F08 UI in `AgentToolsLegacyView.vue` so F08 UI regression tests remain verifiable.

## Options Considered

- **Option A — Extend `ToolExecutor` & `tools` SQLite table**: Rejected because `ToolExecutor` mixes user-mutable `enabled` flags, `agent_tools` bindings, and LLM tool-calling semantics, risking accidental exposure of host filesystem tools to LLM chat loops and violating immutability rules.
- **Option B — Isolated `tool-library` domain + additive Migration `013` (Selected)**: Preserves all F08 behavior and Agent associations, enforces clean security boundaries for filesystem grants, and provides a clean future extension seam if Agent binding is explicitly requested in a later phase.

## Consequences

- Zero regressions to existing Chat, Agent Persona, or Python sidecar tool calling.
- Clear trust boundary: renderer cannot supply arbitrary ungranted OS paths; Python sidecar cannot invoke Solaris filesystem tools.
- Future Agent integration can read `ToolCatalogService` via an explicit opt-in adapter without rewriting Solaris.

## Verification

- Existing F08 suites (`tool-executor.spec.ts`, `tools-ui.spec.ts`, `provider-security-tool-loop.spec.ts`, `python-sidecar-integration.spec.ts`) continue to pass.
- New Solaris domain, filesystem security, API, and Vue component tests pass with `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`.
