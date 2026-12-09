---
id: DISC-F05-AUDIT
title: "F05 Codebase Audit — Agent Profile Management"
domain: discovery
owner: system-architect
status: approved
last_verified: 2026-12-09
---

# Codebase Audit: F05 Agent Profile Management (2026-12-09)

## Repository State
- **Branch**: `feat/F05-agent-profile-management`
- **Package Manager / Runtime**: `pnpm` workspaces, Electron 45+, Vue 3.5+, TypeScript 5.7+, Node `node:sqlite` (WAL), Python 3.11+ AI Sidecar (`services/ai-runtime`).

## Architecture Discovered
- **Contracts** (`packages/platform-contracts/src/index.ts`): `AgentProfile` defines `id`, `name`, `description`, `personality`, `conversationalStyle`, `systemInstructions`, `preferredModel`, `preferredProvider`, `associatedSkillIds`, `associatedRuleIds`, `associatedToolIds`, `behaviorPreferences`. Lacks `category`, `tags`, `isFavorite`, `createdAt`, `updatedAt`, `lastUsedAt`. `ConversationSummary` lacks `providerOverride` and `modelOverride`.
- **SQLite Schema** (`apps/desktop/electron/server/database.ts`):
  - `agents` table (Migration `002`) stores core persona fields, `preferred_provider`, `preferred_model`, `behavior_preferences`, `is_active`, `created_at`, `updated_at`.
  - `conversations` table (Migrations `002`, `003`) already stores `agent_id` and `updated_at`, enabling zero-duplication derivation of `lastUsedAt` per Agent Profile.
  - Latest applied migration is `012` (`012_resource_saver_and_usage_logs` / `009_model_manager` ordering).
- **Backend Control Plane**:
  - `CompanionRepository` supports full Agent CRUD (`listAgents`, `getAgentById`, `getActiveAgent`, `createAgent`, `updateAgent`, `deleteAgent`, `setActiveAgent`).
  - `ContextComposerService.composeSystemPrompt` deterministically composes Identity, Code Artifacts directive, System Instructions, priority-sorted enabled Rules, enabled associated Skills, Autonomous Memory Capsule, and Tool Definitions.
  - **Defect Found**: `chat.routes.ts` calls `conversationService.syncAgentModelPreference`, and `store.ts:setChatModel` calls `updateAgent` — silently overwriting the Agent Profile's `preferredModel` whenever the user switches models temporarily in Chat.
- **Workspace Renderer**:
  - `AgentsView.vue` currently renders a basic master-detail split (`AgentProfileList.vue` + `AgentProfileEditor.vue`) with a single long stacked form, no Category/Tags/Favorites/Recently Used/Sort/Filter views, and a local prompt preview string that diverges from `ContextComposerService`.
  - `ChatView.vue` header shows the active agent name statically without a Quick Agent Switcher.

## Feature Truth Table
| Capability | Current State | Evidence | Missing Work |
|---|---|---|---|
| Agent CRUD & Active Switch | Implemented | `companion-repository.ts`, `companion-configuration.spec.ts` | Category, Tags, Favorite, `lastUsedAt` enrichment |
| Profile Default vs Chat Override | Broken (coupled) | `store.ts:2309`, `chat.routes.ts:735` | Conversation-scoped `modelOverride` / `providerOverride` + UI reset |
| Prompt Composition Fidelity | Divergent | `AgentProfileEditor.vue` vs `context-composer.service.ts` | Backend `/api/v1/agents/prompt-preview` endpoint |
| Agent Library UX (Views/Sort/Filter) | Partial | `AgentProfileList.vue` | Favorites, Recently Used, Category/Tags, Sort/Filter |
| Tabbed Profile Editor | Missing | `AgentProfileEditor.vue` | 5-tab layout (`Overview`, `Instructions`, `Model`, `Capabilities`, `Behavior`) |
| Chat Quick Agent Switcher | Missing | `ChatView.vue:799-805` | Header popover with Search, Favorites, Recently Used |

## File Disposition
| Path | Disposition | Rationale | Risk / Rollback |
|---|---|---|---|
| `packages/platform-contracts/src/index.ts` | REFACTOR (Additive) | Add optional library metadata & conversation model override fields | Backward-compatible optional fields |
| `apps/desktop/electron/server/database.ts` | REFACTOR (Additive) | Add Migration `013` columns on `agents` and `conversations` | Additive `ALTER TABLE`, non-destructive |
| `apps/desktop/electron/server/companion-repository.ts` | REFACTOR | Persist `category`, `tags`, `isFavorite`; derive `lastUsedAt`; support conversation overrides | Snapshot rollback & SQLite tests |
| `apps/desktop/electron/server/services/context-composer.service.ts` | REFACTOR | Expose `previewSystemPrompt` using exact composition pipeline | Zero change to runtime chat output |
| `apps/desktop/electron/server/routes/chat.routes.ts` & `conversations.routes.ts` | REFACTOR | Stop overwriting Agent Profile on chat model change; persist conversation override | Preserves existing chat API |
| `apps/desktop/src/stores/store.ts` | REFACTOR | Separate `setChatModel` (conversation override) from `updateAgent`, add `toggleFavoriteAgent` & `fetchAgentPromptPreview` | Snapshot rollback preserved |
| `apps/desktop/src/workspace/views/AgentsView.vue`, `AgentProfileList.vue`, `AgentProfileEditor.vue` | REFACTOR | Dark graphite Agent Library + 5-tab Editor + accurate Prompt Preview | Preserves existing test IDs |
| `apps/desktop/src/workspace/views/ChatView.vue` | REFACTOR | Add Quick Agent Switcher + Conversation Model Override badge/reset | Isolated header & composer UI |
