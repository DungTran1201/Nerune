---
id: ADR-0021
title: Authorized Agent-F13 Solaris Bridge and Memory & Knowledge Toolset
domain: architecture
owner: system-architect
status: Accepted
date: 2026-12-12
supersedes: null
related:
  - ADR-0020
  - ADR-0008
  - ADR-0009
  - ADR-0013
  - ADR-0014
  - ADR-0016
---

# ADR-0021: Authorized Agent-F13 Solaris Bridge and Memory & Knowledge Toolset

## Context
`ADR-0020` established strict domain separation between the `F08` Companion `ToolExecutor` (`tools` / `agent_tools`) and the `F13` SOLARIS Tool Library (`tool-library/`), protecting users from unapproved exposure of OS telemetry and filesystem readers to LLM loops.

With `Agent Galaxy` managing multi-agent capabilities visually across Planets and Satellites and the expansion of Solaris to include both **System & Filesystem** (7 read-only tools) and **Memory & Knowledge** (5 Neural Memory & Document Ingestion tools), Agents need a way to selectively bind and invoke approved `F13` tools inside `StarSystemWorkbench`, `ToolInspector`, and `Chat Runtime` **without**:
1. Merging `F13` handlers into `ToolExecutor` (`tool-executor.ts`).
2. Reusing `agent_tools` (`F08`) or auto-authorizing catalog tools across Agents.
3. Introducing standalone Neuron CRUD or direct SQLite bypasses outside `AutonomousMemoryEngine`.

## Decision

```mermaid
flowchart LR
    Chat["Chat Runtime / Galaxy UI"] --> CR["ContextComposer & AgentRuntimeResolver"]
    CR -->|F08 Bindings| TE["F08 ToolExecutor (agent_tools)"]
    CR -->|F13 Bridge Bindings| SB["AgentSolarisBridgeService (agent_solaris_tool_bindings)"]
    SB -->|Authz, Confirmation & Audit| TT["F13 ToolTestService"]
    TT -->|System & Filesystem| DG["SolarisDirectoryGrantRegistry (Read-Only)"]
    TT -->|Memory & Knowledge| AME["AutonomousMemoryEngine (ADR-0008..0016)"]
```

1. **Dedicated Migration `016_agent_solaris_tool_bindings`**:
   - Stores per-user, per-agent Solaris authorization (`user_id`, `agent_id`, `tool_id`, `enabled`, `priority`, `confirmation_policy`) separately from `F08` `agent_tools`.
2. **Explicit `AgentSolarisBridgeService` (`apps/desktop/electron/server/tool-library/application/agent-solaris-bridge.service.ts`)**:
   - Validates user ownership, agent active status, `conversation.agentId` anti-spoofing, binding existence & enablement, confirmation gate (`confirmationPolicy === "always"` or tool mutation actions), and writes non-sensitive `AgentAuditEvent` entries.
   - Integrates with `ContextComposerService`, `AgentRuntimeResolverService`, and `chat.routes.ts` (`onToolCall`), keeping `F08 ToolExecutor` untouched.
3. **5 Builtin Memory & Knowledge Tools (`catalog/memory/memory-tools.ts`)**:
   - `memory_hybrid_search`: wraps `AutonomousRetrievalService.retrieve` + sensitive redaction.
   - `memory_topic_explorer`: read-only Topic / Claim / Synapse / Evidence / Version inspection excluding `user_private` and cross-agent `agent_scoped` claims.
   - `knowledge_ingest_preview`: wraps `DocumentIngestionService.previewFromGrant` (`IngestGrantReader` boundary).
   - `knowledge_ingest_manage`: read-only batch inspection (`list_batches`, `get_batch`) and confirmation-gated `start_batch`, `pause_batch`, `resume_batch`, `cancel_batch`.
   - `knowledge_sources_governance`: read-only `list_sources`, `get_source`, `get_policy` and confirmation-gated `corroborate_claim`, `contest_claim`, `soft_forget_claim`, `restore_claim`, `forget_source` (soft mode only via tool bridge).
4. **Agent Galaxy Integration**:
   - Live Star Systems expose `System`, `Filesystem`, and `Memory & Knowledge` Planets and bound Satellites using `adaptF13SolarisToolToGalaxy(..., binding)` while preserving `agentAuthorized === false` when no explicit `AgentSolarisToolBinding` exists.

## Consequences
- `ADR-0020` invariant (`F08` vs `F13` isolation) remains intact.
- Multi-agent least-privilege is enforced server-side per binding and conversation.
- All Memory & Knowledge operations flow exclusively through `AutonomousMemoryEngine` services and repositories, preserving `ADR-0008..0016` governance and redaction guarantees.
