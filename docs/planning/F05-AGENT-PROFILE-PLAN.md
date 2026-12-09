---
id: PLAN-F05-AGENT-PROFILE
title: "Implementation Plan — F05 Agent Profile Management Upgrade"
domain: planning
owner: project-manager
status: approved
last_verified: 2026-12-09
---

# Implementation Plan: F05 Agent Profile Management

## 1. Outcome & Scope
- **User Outcome**: Users manage a well-organized dark-graphite **Agent Library** (search, categories, tags, favorites, recently used, filtering, sorting, lifecycle actions), configure each Agent Profile through a focused 5-tab editor (`Overview`, `Instructions`, `Model`, `Capabilities`, `Behavior`) with backend-accurate Prompt Preview, and switch Agent Profiles rapidly inside Chat without Chat model overrides overwriting Profile defaults.
- **In Scope**:
  - Additive contracts (`AgentProfile`, `ConversationSummary`) and SQLite Migration `013`.
  - Backend validation, `lastUsedAt` derivation from `conversations`, `POST /api/v1/agents/prompt-preview`, and Conversation Model Override decoupling.
  - Store actions (`toggleFavoriteAgent`, `fetchAgentPromptPreview`, `resetConversationModelOverride`, updated `setChatModel`).
  - Redesigned `AgentsView`, `AgentProfileList`, `AgentProfileEditor`, and Chat Quick Agent Switcher (`QuickAgentSwitcher.vue` / `ChatView.vue`).
  - F05 SPEC, ADR-0020, Mermaid diagrams (`D-COM-001`, `D-COM-002`, `D-COM-006`), traceability, and automated Vitest suites.
- **Out of Scope**:
  - Duplicating F03 Model Catalog or per-model parameter tuning inside F05.
  - Altering F04/F08 rule precedence or tool authorization security boundaries.

## 2. Architecture & Design Decisions
1. **Profile vs Model Separation (`ADR-0020`)**: Agent Profiles store `preferredProvider` + `preferredModel` as defaults only; `conversations` stores transient `provider_override` + `model_override`.
2. **Backend-Authoritative Prompt Preview**: `POST /api/v1/agents/prompt-preview` invokes `ContextComposerService.previewSystemPrompt` with unsaved draft attributes so preview matches production runtime byte-for-byte.
3. **Zero-Duplication Recently Used**: `lastUsedAt` is derived from `MAX(conversations.updated_at)` grouped by `agent_id`.

## 3. Execution Steps
1. Update `docs/` (Audit, Plan, `ADR-0020`, `FEAT-005`, `diagrams/companion/`, `TRACEABILITY-INDEX.md`).
2. Extend `packages/platform-contracts` (`AgentProfile`, `ConversationSummary`, `AgentPromptPreviewResult`).
3. Add SQLite Migration `013` in `database.ts` and update `CompanionRepository`, `ContextComposerService`, `companion.routes.ts`, `conversations.routes.ts`, and `chat.routes.ts`.
4. Update `store.ts`, `ConnectionsView.vue`, and `ChatView.vue` (Quick Agent Switcher + Conversation Model Override indicator/reset).
5. Redesign `AgentsView.vue`, `AgentProfileList.vue`, and `AgentProfileEditor.vue` (dark graphite Agent Library + 5-tab Editor).
6. Expand Vitest suites and run all CI quality gates (`lint`, `typecheck`, `test`, `build`, governance validation).

## 4. Acceptance Criteria
- [ ] **AC-01**: Active Agent Profile invariant enforced; last remaining profile cannot be deleted (`400 LAST_AGENT_PROTECTED`).
- [ ] **AC-02**: Agent Library supports `All Profiles`, `Favorites`, `Recently Used` (derived from conversations), combined search (`name`, `description`, `category`, `tags`, `provider`, `model`), filtering (`category`, `provider`, `model`), and sorting (`name`, `lastUsed`, `lastModified`).
- [ ] **AC-03**: Lifecycle actions (`Create`, `Duplicate`, `Favorite`, `Set Active`, `Delete` with confirmation) persist in SQLite and roll back cleanly on failure.
- [ ] **AC-04**: Editor organizes per-profile configuration into 5 accessible tabs: `Overview`, `Instructions`, `Model`, `Capabilities`, and `Behavior`.
- [ ] **AC-05**: Prompt Preview matches `ContextComposerService.composeSystemPrompt` output (including Code Artifacts guidance, sorted rules, associated skills, and canonical tools).
- [ ] **AC-06**: Profile Default Model and Conversation Model Override are decoupled; changing model in Chat sets conversation override without mutating `agent.preferredModel`, and users can reset to Profile Default.
- [ ] **AC-07**: Chat header includes a Quick Agent Switcher with search, Favorites, Recently Used, and keyboard navigation.
- [ ] **AC-08**: All quality gates (`lint`, `typecheck`, `test`, `build`, governance checks) pass after final edit.

## 5. Risks & Rollback
- **Risk**: Existing tests (`companion-ui.spec.ts`, `conversation-manager.spec.ts`) previously asserted that `setChatModel` mutated `agent.preferredModel`. **Mitigation**: Update those tests to assert conversation-scoped model override while verifying profile default immutability.
- **Rollback**: Migration `013` uses additive `ALTER TABLE ... ADD COLUMN` statements with safe defaults; older code ignores the extra columns cleanly.
