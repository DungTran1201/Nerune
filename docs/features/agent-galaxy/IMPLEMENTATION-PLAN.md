---
id: FEAT-AGX-IMPL-PLAN
title: "SOLARIS Agent Galaxy — Implementation Plan"
domain: features
owner: principal-architect
status: active
last_updated: 2026-12-11
---

# Implementation Plan — Production Agent Galaxy Platform

## 1. Phase P01 — Unified Domain Contracts (`packages/platform-contracts/src/index.ts`)
- Extend `AgentProfile` with optional/backward-compatible `role?: string`, `status?: "active" | "archived"`, `createdAt?: string`, `updatedAt?: string`, `galaxyLayout?: AgentGalaxyLayoutMetadata`, `skillBindings?: AgentSkillBinding[]`, `toolBindings?: AgentToolBinding[]`.
- Add `AgentToolBinding`, `AgentSkillBinding`, `AgentConfigVersion`, `AgentTemplate`, `ToolCatalogCapability` (`executionSource`, `handlerAvailable`, `runtimeStatus: "ready" | "needs_config" | "disabled" | "not_executable" | "restricted"`), `EffectiveAgentConfiguration`, and `ToolErrorCode` additions (`not_executable`, `tool_not_bound`).
- Add `AgentAuditEvent` types for configuration and tool execution governance.

## 2. Phase P02 — Additive Migration `014` & Repository/API
- **Migration `014_agent_galaxy_production`** (`apps/desktop/electron/server/database.ts`):
  - `agents`: add `role TEXT NOT NULL DEFAULT 'Personal Companion'`, `status TEXT NOT NULL DEFAULT 'active'`, `galaxy_layout_json TEXT`, `archived_at TEXT`.
  - `agent_skills`: add `id TEXT`, `enabled INTEGER NOT NULL DEFAULT 1`, `priority INTEGER NOT NULL DEFAULT 1`, `position INTEGER NOT NULL DEFAULT 0`, `instruction_override TEXT`, `updated_at TEXT`. Backfill `id` and `updated_at` on existing rows without deleting data.
  - `agent_tools`: add `id TEXT`, `enabled INTEGER NOT NULL DEFAULT 1`, `priority INTEGER NOT NULL DEFAULT 1`, `confirmation_policy TEXT NOT NULL DEFAULT 'inherit'`, `updated_at TEXT`. Backfill `id` and `updated_at` on existing rows.
  - `skills`: add `source TEXT NOT NULL DEFAULT 'user'`, `version TEXT NOT NULL DEFAULT '1.0.0'`, `global_status TEXT NOT NULL DEFAULT 'active'`.
  - New tables: `agent_config_versions` (version snapshots + rollback) and `agent_templates` (reusable agent blueprints referencing definition IDs).
- **Repository (`CompanionRepository`)**:
  - Atomic transactions (`BEGIN IMMEDIATE ... COMMIT / ROLLBACK`) for multi-resource bindings.
  - Ownership checks (`userId`) on every agent, tool, skill, rule, template, and conversation operation.
  - Explicit binding methods: `listAgentToolBindings`, `bindToolToAgent`, `updateAgentToolBinding`, `unbindToolFromAgent`, `listAgentSkillBindings`, `bindSkillToAgent`, `updateAgentSkillBinding`, `unbindSkillFromAgent`, `cloneAgent`, `archiveAgent`, `listAgentConfigVersions`, `saveAgentConfigVersion`, `restoreAgentConfigVersion`, `listAgentTemplates`, `createAgentTemplate`, `deleteAgentTemplate`.
  - Deterministic rule sorting: `ORDER BY priority ASC, scope ASC, created_at ASC, id ASC`.
  - Record audit events in `audit_logs` via a shared helper without logging secrets.
- **API Routes (`companion.routes.ts`, `tools.routes.ts`, `agent-management.routes.ts`)**:
  - Reuse `/api/v1/agents`, `/api/v1/skills`, `/api/v1/rules`, `/api/v1/tools` and add:
    - `GET /api/v1/agents/:agentId/effective-config`
    - `GET/POST/PATCH/DELETE /api/v1/agents/:agentId/tools(/:toolId)`
    - `GET/POST/PATCH/DELETE /api/v1/agents/:agentId/skills(/:skillId)`
    - `POST /api/v1/agents/:agentId/clone`
    - `GET/POST /api/v1/agents/:agentId/versions` & `POST /api/v1/agents/:agentId/versions/:versionId/restore`
    - `GET/POST/DELETE /api/v1/agent-templates(/:templateId)`
    - `GET /api/v1/agents/:agentId/audit`

## 3. Phase P04 & P06 — `AgentRuntimeResolverService` & `AgentToolAuthorizationService`
- **`AgentRuntimeResolverService`** (`apps/desktop/electron/server/services/agent-runtime-resolver.service.ts`):
  - Single source of truth computing `EffectiveAgentConfiguration` from SQLite + `ToolExecutor` handler registry + `authService`/provider readiness + `autonomousMemory.policyService`.
  - Generates `systemPrompt` via `ContextComposerService.composeSystemPrompt()` so UI Prompt Preview and Chat Runtime are bit-for-bit aligned.
  - Evaluates `validationErrors` and `warnings` (missing provider key, unready local model, metadata-only bound tools, disabled agent).
- **`AgentToolAuthorizationService`** (`apps/desktop/electron/server/security/agent-tool-authorization.service.ts`):
  - Verifies: user ownership of conversation & agent, conversation-agent match (when `conversationId` supplied), agent active status, `agent_tools` binding existence & `enabled`, tool definition existence, `ToolExecutor` handler availability (`not_executable` if absent), `READY` status, permission level (`read-only` | `user-action` | `system`), confirmation policy (`tool.requiresConfirmation || binding.confirmationPolicy === 'always'`), schema validation, and audit logging.
  - `ToolExecutor.execute()` accepts optional `agentId`, `conversationId`, and `authorizationService` (preserving backward compatibility for existing F08 tests when `agentId` is omitted, while strictly enforcing when `agentId`/`conversationId` is supplied by Chat Runtime or agent-scoped routes).

## 4. Phase P05 — Chat Runtime Integration
- `ConversationService.resolveConversationAndAgent(userId, requestedConversationId, requestedAgentId)`:
  - When opening an existing conversation, lock to `conversation.agentId` (never silently swap an existing conversation to a different agent just because `activeAgentId` changed).
  - When creating a new conversation, bind `requestedAgentId || activeAgentId`.
- `store.ts`:
  - Distinguish `focusedAgentId` (Galaxy), `activeAgentId` (default for new chat), and active conversation's `agentId`.
  - Add `startConversationWithAgent(agentId)` action: creates or selects a conversation bound to `agentId` and navigates to `chat` tab without mutating `activeAgentId` unless explicitly requested.
  - Update `ChatView.vue` header to display the conversation's agent (`name`, `role`, model/provider, tool status, confirmation prompt, tool results/errors).

## 5. Phase P03, P07 & P08 — Galaxy Management UI & Incremental Three.js Sync
- **Production-First Galaxy**: `GalaxyView.vue` defaults `demoMode = false` (shows saved live SQLite agents; `Demo Mode` toggle shows the 10 demo systems clearly badged `DEMO`).
- **Overview (`GalaxyNavigation.vue`)**: Search by Agent/Role/Tool/Skill/Rule, status filters (`All`, `Active`, `Saved`, `Needs Config`, `No Tools`, `No Skills`, `Demo`), `Create Agent` button, Demo Mode toggle.
- **Create Agent Modal/Workbench (`AgentCreationWorkbench.vue`)**: Multi-section form (Identity + Role, Personality/Style/Instructions, Connected Provider/Model, Skills, Tools, Rules, Templates, Live Preview) -> `POST /api/v1/agents` -> incremental Star System creation + camera focus.
- **Star System Workbench (`StarSystemWorkbench.vue`)**:
  - `Start Conversation`, `Set as Default Active`, `Clone Agent`, `Delete/Archive Agent` (with confirmation), and tabs: `Overview`, `Profile`, `Tools`, `Skills`, `Rules`, `Effective Config`.
  - Resource Catalog drawer/panel for assigning existing Tools, Skills, Rules without duplicating definitions.
  - `AgentProfileInspector.vue`: Edit/Save/Cancel with unsaved changes indicator, validation, and role editing.
  - `PlanetInspector.vue` & `ToolInspector.vue`: Assign/Unassign/Enable-Disable binding, confirmation policy, explicit `NOT_EXECUTABLE` vs `READY` badge, F08 test runner with explicit confirmation checkbox (only when F08 + executable + bound).
  - `SkillInspector.vue` & `Inner Belt Manager`: Per-agent toggle, priority/order, instruction override, create/edit/unassign/delete (separate confirmations), Markdown/Text import.
  - `RuleInspector.vue` & `Outer Belt Manager`: Global vs Agent-specific scope management, priority adjustment, scope conversion confirmation, Markdown/Text import with duplicate warning.
  - `EffectiveConfigInspector.vue`: Displays resolved profile, provider/model readiness warnings, active skills, prioritized rules, eligible vs ineligible tools, memory policy, version snapshots/rollback, and exact `ContextComposerService` prompt preview.
- **Incremental 3D Sync (`GalaxyScene.ts`, `StarSystemScene.ts`)**:
  - Update only added/removed/modified Star Systems (`syncSystem` for planets/satellites/star profile/belts) without tearing down unaffected systems or recreating `WebGLRenderer`.
