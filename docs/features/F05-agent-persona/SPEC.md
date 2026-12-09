---
id: FEAT-005
title: "F05 — Agent Profile & Persona Management"
domain: features
owner: application-developer
status: verified
last_updated: 2026-12-09
---

# F05 — Agent Profile & Persona Management

## 1. Functional Scope & Purpose
F05 (**Agent Profile**) provides comprehensive management of a user's **Agent Library** and individual **Agent Profiles**, cleanly decoupled from F03 Model Catalog/Parameters, F04 Skills & Rules, and F08 Tools & Permissions:
- **Agent Library**: Dark graphite library with view tabs (`All Profiles`, `Favorites`, `Recently Used`), combined multi-field search (`name`, `description`, `category`, `tags`, `preferredProvider`, `preferredModel`), filtering (`category`, `provider`, `model`), sorting (`name`, `lastUsed`, `lastModified`), and one-click actions (`Create`, `Duplicate`, `Favorite`, `Set Active`, `Delete` with confirmation).
- **5-Tab Profile Editor**: Organizes per-profile configuration into **Overview**, **Instructions** (with backend-authoritative Prompt Preview), **Model** (default provider/model reference without duplicating F03 tuning), **Capabilities** (Skill & Tool bindings + applicable Rules), and **Behavior** (`proactiveEngagement`, `memoryRetention`, `expressiveness`).
- **Profile Default Model vs Conversation Model Override (`ADR-0020`)**: Selecting a temporary model in Chat sets a per-conversation override (`conversations.provider_override` / `model_override`) and never silently mutates the Agent Profile's default model.
- **Quick Agent Switcher in Chat**: Popover in the Chat header featuring Search, Favorites, Recently Used, and All Profiles for rapid switching during conversation.

## 2. Architecture & Data Model
- **Data Model**: `AgentProfile`, `ConversationSummary`, and `AgentPromptPreviewResult` in [`packages/platform-contracts/src/index.ts`](../../../packages/platform-contracts/src/index.ts).
- **Default Persona**: `"Aiko"` — personal desktop AI companion (`Assistant` category), automatically seeded for new users.
- **SQLite Persistence** ([`database.ts`](../../../apps/desktop/electron/server/database.ts), Migration `013`):
  - `agents`: `id`, `user_id`, `name`, `description`, `category`, `tags_json`, `is_favorite`, `personality`, `conversational_style`, `system_instructions`, `preferred_provider`, `preferred_model`, `behavior_preferences`, `is_active`, `created_at`, `updated_at`.
  - `conversations`: `agent_id`, `updated_at` (used to derive `lastUsedAt` per profile), plus `provider_override`, `model_override`.
  - Associations: `agent_skills`, `agent_tools`, and `rules.applicable_agent_id`.
- **Control Plane Endpoints** ([`companion.routes.ts`](../../../apps/desktop/electron/server/routes/companion.routes.ts)):
  - `GET /api/v1/agents` — List all Agent Profiles enriched with `lastUsedAt` and `activeAgentId`.
  - `POST /api/v1/agents` — Create a new Agent Profile (validates non-empty `name` when provided, normalizes `category` and `tags`).
  - `POST /api/v1/agents/prompt-preview` — Compose deterministic backend prompt preview via `ContextComposerService.previewSystemPrompt`.
  - `GET /api/v1/agents/:id` — Retrieve a specific Agent Profile.
  - `PATCH /api/v1/agents/:id` — Update Agent Profile attributes, category/tags/favorite, model/provider defaults, behavior preferences, and skill/tool associations.
  - `POST /api/v1/agents/:id/active` — Switch the active Agent Profile.
  - `DELETE /api/v1/agents/:id` — Delete an Agent Profile (`400 LAST_AGENT_PROTECTED` when only one profile remains; auto-promotes oldest remaining if active was deleted).
- **State Store** ([`store.ts`](../../../apps/desktop/src/stores/store.ts)): `createAgent`, `updateAgent`, `deleteAgent`, `duplicateAgent`, `toggleFavoriteAgent`, `setActiveAgent`, `fetchAgentPromptPreview`, `setChatModel` (conversation override), and `resetConversationModelOverride`.
- **UI Components**:
  - [`AgentsView.vue`](../../../apps/desktop/src/workspace/views/AgentsView.vue) — Agent Library + Tabbed Profile Editor orchestration.
  - [`AgentProfileList.vue`](../../../apps/desktop/src/workspace/components/AgentProfileList.vue) — Library controls (views, search, filters, sorting, create drawer, lifecycle cards).
  - [`AgentProfileEditor.vue`](../../../apps/desktop/src/workspace/components/AgentProfileEditor.vue) — 5-tab Profile Editor (`Overview`, `Instructions`, `Model`, `Capabilities`, `Behavior`).
  - [`QuickAgentSwitcher.vue`](../../../apps/desktop/src/workspace/components/QuickAgentSwitcher.vue) — Chat header Quick Agent Switcher popover.

## 3. Requirements & Acceptance Criteria
- **AC-01**: An active Agent Profile must always be designated; deleting the last remaining profile is blocked (`400 LAST_AGENT_PROTECTED`).
- **AC-02**: Agent Library supports `All Profiles`, `Favorites`, `Recently Used` (derived from existing conversations), multi-field search (`name`, `description`, `category`, `tags`, `provider`, `model`), filtering (`category`, `provider`, `model`), and sorting (`name`, `lastUsed`, `lastModified`).
- **AC-03**: Lifecycle actions (`Create`, `Duplicate`, `Favorite`, `Set Active`, `Delete` with two-step confirmation) persist in SQLite and roll back cleanly on failure.
- **AC-04**: Profile Editor organizes configuration into 5 accessible tabs (`Overview`, `Instructions`, `Model`, `Capabilities`, `Behavior`) without duplicating F03 parameter tuning or breaking F04/F08 boundaries.
- **AC-05**: Prompt Preview calls `ContextComposerService.previewSystemPrompt` so previewed layers (Identity, Code Artifacts directive, System Instructions, priority-sorted Rules, enabled Skills, Tools) match backend runtime composition.
- **AC-06**: Profile Default Model (`agent.preferredProvider`/`preferredModel`) and Conversation Model Override (`conversation.providerOverride`/`modelOverride`) are decoupled; switching model in Chat updates the conversation override without overwriting the Agent Profile.
- **AC-07**: Chat header provides a Quick Agent Switcher popover with Search, Favorites, Recently Used, and keyboard navigation.

## Traceability & Cross-References

- **Feature ID**: `F-005` — **Agent Profile & Persona Management**

### Related Diagrams
- **`D-COM-001`** (Companion Agent Profile Lifecycle) — [`diagrams/companion/D-COM-001-agent-lifecycle.md`](../../../diagrams/companion/D-COM-001-agent-lifecycle.md)
- **`D-COM-002`** (Deterministic Multi-Layer Prompt Composition) — [`diagrams/companion/D-COM-002-prompt-composition.md`](../../../diagrams/companion/D-COM-002-prompt-composition.md)
- **`D-COM-006`** (Agent Library, Quick Switcher & Conversation Model Override Flow) — [`diagrams/companion/D-COM-006-agent-library-and-model-override.md`](../../../diagrams/companion/D-COM-006-agent-library-and-model-override.md)

### Related Documents
- **`ADR-0020`** ([`ADR-0020`](../../architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md))
- **`DISC-F05-AUDIT`** ([`F05-AGENT-PROFILE-AUDIT.md`](../../discovery/F05-AGENT-PROFILE-AUDIT.md))
- **`PLAN-F05-AGENT-PROFILE`** ([`F05-AGENT-PROFILE-PLAN.md`](../../planning/F05-AGENT-PROFILE-PLAN.md))
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../ai/agents/orchestration.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/electron/server/routes/companion.routes.ts`](../../../apps/desktop/electron/server/routes/companion.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`apps/desktop/src/workspace/views/AgentsView.vue`](../../../apps/desktop/src/workspace/views/AgentsView.vue)
- **Code**: [`apps/desktop/src/workspace/components/AgentProfileList.vue`](../../../apps/desktop/src/workspace/components/AgentProfileList.vue)
- **Code**: [`apps/desktop/src/workspace/components/AgentProfileEditor.vue`](../../../apps/desktop/src/workspace/components/AgentProfileEditor.vue)
- **Code**: [`apps/desktop/src/workspace/components/QuickAgentSwitcher.vue`](../../../apps/desktop/src/workspace/components/QuickAgentSwitcher.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/companion-storage.spec.ts`](../../../apps/desktop/tests/companion-storage.spec.ts)
- **Test**: [`apps/desktop/tests/agent-profile-ui.spec.ts`](../../../apps/desktop/tests/agent-profile-ui.spec.ts)
