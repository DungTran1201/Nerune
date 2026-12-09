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
F05 (**Agent Profile**) provides end-to-end management of multiple Personal AI Agent Profiles and individual Agent Profile configurations. Users can browse, search, create, duplicate, switch active, edit, and delete Agent Profiles, as well as customize each profile's identity, conversational temperament, system instructions, preferred AI provider/model, associated skills/tools/rules, and behavioral preferences.

## 2. Architecture & Data Model
- **Data Model:** `AgentProfile` interface in [`packages/platform-contracts/src/index.ts`](../../../packages/platform-contracts/src/index.ts).
- **Default Persona:** `"Aiko"` — personal desktop AI companion (warm, perceptive, supportive), automatically seeded for new users.
- **SQLite Persistence:** `agents`, `agent_skills`, `agent_tools`, and `rules.applicable_agent_id` in [`apps/desktop/electron/server/database.ts`](../../../apps/desktop/electron/server/database.ts).
- **Control Plane Endpoints** ([`companion.routes.ts`](../../../apps/desktop/electron/server/routes/companion.routes.ts)):
  - `GET /api/v1/agents` — List all user Agent Profiles and `activeAgentId`.
  - `POST /api/v1/agents` — Create a new Agent Profile (validates non-empty `name` when provided).
  - `GET /api/v1/agents/:id` — Retrieve a specific Agent Profile.
  - `PATCH /api/v1/agents/:id` — Update Agent Profile attributes, model/provider, behavior preferences, and skill/tool associations.
  - `POST /api/v1/agents/:id/active` — Switch the active Agent Profile.
  - `DELETE /api/v1/agents/:id` — Delete an Agent Profile (protected: cannot delete the last remaining profile; reassigns active profile automatically if the active one is deleted).
- **State Store** ([`store.ts`](../../../apps/desktop/src/stores/store.ts)): `createAgent`, `updateAgent`, `deleteAgent`, `duplicateAgent`, and `setActiveAgent` with optimistic updates and snapshot rollback on failure.
- **UI Components**:
  - [`AgentsView.vue`](../../../apps/desktop/src/workspace/views/AgentsView.vue) — Master-detail Agent Profile workspace.
  - [`AgentProfileList.vue`](../../../apps/desktop/src/workspace/components/AgentProfileList.vue) — Profile list with search, create, duplicate, set active, and delete actions.
  - [`AgentProfileEditor.vue`](../../../apps/desktop/src/workspace/components/AgentProfileEditor.vue) — Per-profile editor for Identity, System Instructions & Live Prompt Preview, Preferred Provider/Model, Skill/Tool/Rule associations, and Behavioral Preferences (`proactiveEngagement`, `memoryRetention`, `expressiveness`).

## 3. Requirements & Acceptance Criteria
- **AC-01**: An active Agent Profile must always be designated; deleting the last remaining profile is blocked (`400 LAST_AGENT_PROTECTED`).
- **AC-02**: Users can list, search, create, duplicate, edit, switch active, and delete Agent Profiles from the Agent Profile view.
- **AC-03**: Persona attributes (`name`, `personality`, `conversationalStyle`, `systemInstructions`) and associated skills/rules must be formatted into the system prompt root.
- **AC-04**: Switching the active Agent Profile must immediately alter system prompt context for subsequent chat turns.
- **AC-05**: Editing a non-active Agent Profile must persist changes to that specific profile without altering the active selection.
- **AC-06**: Empty profile names on create/update must be rejected with a validation error.
- **AC-07**: Failed agent mutations (`createAgent`, `updateAgent`, `deleteAgent`, `setActiveAgent`) must roll back store state cleanly and surface an actionable error message.

## Traceability & Cross-References

- **Feature ID**: `F-005` — **Agent Profile & Persona Management**

### Related Diagrams
- **`D-COM-001`** (Companion Agent Profile Lifecycle) — [`diagrams/companion/D-COM-001-agent-lifecycle.md`](../../../diagrams/companion/D-COM-001-agent-lifecycle.md)
- **`D-COM-002`** (Deterministic Multi-Layer Prompt Composition) — [`diagrams/companion/D-COM-002-prompt-composition.md`](../../../diagrams/companion/D-COM-002-prompt-composition.md)

### Related Documents
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../ai/agents/orchestration.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/electron/server/routes/companion.routes.ts`](../../../apps/desktop/electron/server/routes/companion.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`apps/desktop/src/workspace/views/AgentsView.vue`](../../../apps/desktop/src/workspace/views/AgentsView.vue)
- **Code**: [`apps/desktop/src/workspace/components/AgentProfileList.vue`](../../../apps/desktop/src/workspace/components/AgentProfileList.vue)
- **Code**: [`apps/desktop/src/workspace/components/AgentProfileEditor.vue`](../../../apps/desktop/src/workspace/components/AgentProfileEditor.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/companion-storage.spec.ts`](../../../apps/desktop/tests/companion-storage.spec.ts)
- **Test**: [`apps/desktop/tests/agent-profile-ui.spec.ts`](../../../apps/desktop/tests/agent-profile-ui.spec.ts)
