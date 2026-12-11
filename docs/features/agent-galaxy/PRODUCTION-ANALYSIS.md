---
id: FEAT-AGX-PROD-ANALYSIS
title: "SOLARIS Agent Galaxy — Production Audit & Gap Analysis"
domain: features
owner: principal-architect
status: verified
last_updated: 2026-12-11
---

# Agent Galaxy Production Audit & Gap Analysis (Phase P00)

## 1. Baseline Repository & Verification State

- **Base Branch**: `feat/agent-galaxy-management` (`cb1e33e2afb0f850a71eeee00415603d53dc449b`)
- **Working Branch**: `feat/agent-galaxy-production`
- **Baseline Typecheck**: `pnpm --filter @vrm/desktop typecheck` — **PASS**
- **Baseline Targeted Suites**: `companion-configuration.spec.ts` (6), `galaxy-simulation-sync.spec.ts` (6), `provider-security-tool-loop.spec.ts` (4), `tool-executor.spec.ts` (13), `galaxy-ui.spec.ts` (4) — **5 files / 33 tests PASSED**

---

## 2. Architecture & Data Ownership Findings (13 Audit Questions)

| # | Question | Verified Current Implementation | Production Gap |
|---|---|---|---|
| 1 | **How Agents are stored** | SQLite `agents` table (`database.ts` Migration `002`): `id`, `user_id`, `name`, `description`, `personality`, `conversational_style`, `system_instructions`, `preferred_provider`, `preferred_model`, `behavior_preferences`, `is_active`, `created_at`, `updated_at`. | Missing `role`, `status`/`archived_at`, and `galaxy_layout` metadata. `AgentProfile` in `packages/platform-contracts/src/index.ts` has no `role` field. |
| 2 | **How Skills are stored** | SQLite `skills` table (`database.ts` Migration `002`): `id`, `user_id`, `name`, `description`, `category`, `content`, `enabled`, `created_at`, `updated_at`. | `SkillItem.enabled` is global across the skill definition instead of per-agent binding (**Issue A**). Missing `source` and `version` metadata. |
| 3 | **How Rules are stored** | SQLite `rules` table (`database.ts` Migration `002`): `id`, `user_id`, `name`, `content`, `scope` (`'global'` \| `'agent'`), `applicable_agent_id`, `priority`, `enabled`, `created_at`, `updated_at`. | `updateRule` does not clear `applicable_agent_id` when changing scope to `global` and does not validate `applicable_agent_id` belongs to `userId`. |
| 4 | **How Tools are stored** | Dual-domain per ADR-0020: (a) F08 `tools` table (`database.ts` Migration `002`) for user-scoped companion tools; (b) F13 static catalog in `tool-library/catalog/` + `solaris_tool_configs` & `solaris_tool_test_runs` (Migration `013`). | F08 `createTool` defaults `status = 'ready'` even if no handler exists in `ToolExecutor`. No explicit `handlerAvailable` / `executionSource` metadata in contracts. |
| 5 | **Where Agent–Tool bindings are stored** | SQLite `agent_tools` join table (`agent_id`, `tool_id`, `created_at`). | Lacks `id`, `enabled`, `priority`, `confirmation_policy`, `updated_at`. `CompanionRepository` does not validate `toolId` exists or belongs to `userId` on bind. |
| 6 | **Where Agent–Skill bindings are stored** | SQLite `agent_skills` join table (`agent_id`, `skill_id`, `created_at`). | Lacks per-agent `enabled`, `priority`, `position`, `instruction_override`, `updated_at`. `CompanionRepository` does not validate `skillId` ownership on bind. |
| 7 | **How Global Rules apply** | `CompanionRepository.listRules(userId, agentId)` filters `scope = 'global' OR applicable_agent_id = ?`, sorted `ORDER BY priority ASC, created_at ASC`. `ContextComposerService` filters `r.enabled`. | Needs deterministic tie-breaking (`priority ASC, scope ASC, created_at ASC, id ASC`) and scope-change impact handling in Galaxy UI. |
| 8 | **How Chat selects an Agent** | `chat.routes.ts` resolves `body.agentId ? getAgentById(...) : getActiveAgent(...)`. `ConversationService.resolveConversationId()` only checks `conversation.id` ownership and ignores `conversation.agentId`. `store.ts` sends `agentId: state.activeAgentId` on every message. | Switching `activeAgentId` or viewing a Star System can mismatch `conversation.agentId`. Need strict separation of **Focused Agent**, **Active Default Agent**, and **Conversation Agent**. |
| 9 | **Which Tools actually have handlers** | Only the 3 built-in F08 handlers in `ToolExecutor.registerBuiltinTools()` (`tool-executor.ts`): `avatar_expression` (`tool_stage_expression`), `memory_recall` (`tool_memory_recall`), `system_diagnostics` (`tool_system_diagnostics`). | Need explicit `hasHandler()` / `getExecutableStatus()` lookup so metadata-only tools are marked `not_executable`. |
| 10 | **Which Tools are metadata-only** | Custom `tools` rows without a `ToolExecutor` handler and all `demo-fixture` tools in `demo-star-systems.ts`. | `ContextComposerService` currently sends unbound/handler-less tools if enabled and listed in `associatedToolIds`. |
| 11 | **Which Tools can be called in Chat** | `ContextComposerService.resolveAgentToolDefinitions()` filters `userTools` by `t.enabled && agent.associatedToolIds.includes(t.id)` and passes them to `AIRuntimeGateway.executeChatTurn`. | **Critical Gap (Issue E)**: `ToolExecutor.execute()` does NOT take `agentId` or `conversationId` and NEVER checks `agent_tools` binding or per-agent `enabled` / `confirmationPolicy` at execution time! |
| 12 | **How F13 SOLARIS Tool Library is isolated** | Isolated in `apps/desktop/electron/server/tool-library/`, `/api/v1/tool-library/*`, and Migration `013` tables per ADR-0020. | Must remain isolated: `ToolTestService` is never merged into F08 `ToolExecutor`, and F13 tools never enter LLM `tools` automatically. |
| 13 | **Demo vs Production files** | **Demo**: `apps/desktop/src/workspace/galaxy/catalog/{demo-galaxy.ts, demo-star-systems.ts}` and `includeDemoSystems: true` default in `GalaxyView.vue`. **Production**: SQLite (`database.ts`), `CompanionRepository`, `ToolExecutor`, `ContextComposerService`, `ConversationService`, `chat.routes.ts`, `store.ts`. | `GalaxyView.vue` defaults to mixing 10 Demo Star Systems into production view, inspectors are hardcoded read-only ("Demo"), and `AgentsView.vue` duplicates prompt composition locally. |

---

## 3. Critical Defects Identified (Must Resolve Before Production)

### Issue A — Per-Agent Skill Activation (`agent_skills.enabled`)
Currently `skills.enabled` is a single boolean on the global skill row. Toggling a skill for Agent A toggles it for Agent B.
- **Resolution**: Add `enabled`, `priority`, `position`, `instruction_override`, `updated_at` to `agent_skills` (additive Migration `014`). Preserve `skills.enabled` as global library status (`globalLibraryEnabled`) while evaluating effective activation per agent as `skill.enabled && binding.enabled`.

### Issue B — Catalog vs Bound Tools in Star System Mapping
`buildLiveAgentBundle()` in `agent-resource-mapper.ts` currently injects *all* user F08 tools (and optional F13 tools) into every agent's Star System, setting `agentAuthorized = false` for unbound tools.
- **Resolution**: A Star System's planets and satellites must represent **bound tools** (`AgentToolBinding`), while unassigned catalog tools live in the **Resource Catalog Panel** for explicit assignment.

### Issue C — Empty `associatedSkillIds` Auto-Inclusion Bug
`agent-resource-mapper.ts:136-139` checks `if (agent.associatedSkillIds.length === 0 || agent.associatedSkillIds.includes(s.id))`, treating an agent with zero skills as bound to *all* skills in the library.
- **Resolution**: Remove `agent.associatedSkillIds.length === 0` fallback. Zero bindings means zero skills bound (empty belt with empty state guidance).

### Issue D — Missing `AgentProfile.role` & Placeholder Label
`galaxy-fixture-loader.ts:38` hardcodes `"Active Companion (Repository)"`, and `agent-resource-mapper.ts:173` falls back to `"Personal Companion"`. `AgentProfile` has no `role` field.
- **Resolution**: Add `role: string` (flexible free text, defaulting to `"Personal Companion"`) across `platform-contracts`, SQLite `agents.role`, `CompanionRepository`, API DTOs, `store.ts`, `GalaxyMapper`, and `ContextComposerService`.

### Issue E — Missing Execution-Time Agent Tool Authorization (`ToolExecutor`)
`ToolExecutor.execute(userId, toolId, request)` verifies `userId` ownership of the `tools` row, global `enabled`, confirmation, handler existence, and schema — **but never verifies `agentId` or `conversationId` or `agent_tools` binding**. A direct `/api/v1/tools/:id/execute` call or model call targeting another agent's tool can bypass agent-level scoping.
- **Resolution**: Build `AgentToolAuthorizationService` (`apps/desktop/electron/server/security/agent-tool-authorization.service.ts`) and enforce agent binding, binding enablement, `not_executable` handler checks, permission boundaries, confirmation policy (`inherit` | `always`), and audit logging inside `chat.routes.ts` and `ToolExecutor.execute()`.

---

## 4. Incremental Scene & Runtime Findings

- `GalaxyScene.syncGalaxyData()` (`GalaxyScene.ts:133-150`) currently only calls `syncBelts()` when system IDs match, and tears down *all* systems if a system is added/removed. It does not incrementally sync planet/satellite changes or star profile changes.
- `store.ts:fetchCompanionData()` ignores empty arrays (`skillsRes?.skills.length > 0`), leaving stale initial seed data in client state if a user clears resources.
- `AgentsView.vue` duplicates prompt composition locally (`effectivePromptPreview`) instead of calling the shared `AgentRuntimeResolver` / `ContextComposerService` endpoint.
