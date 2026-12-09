---
id: ADR-0020
title: "ADR-0020: Agent Profile Library Metadata, Backend Prompt Preview & Conversation Model Override Separation"
domain: architecture
owner: system-architect
status: accepted
last_verified: 2026-12-09
---

# ADR-0020: Agent Profile Library Metadata, Backend Prompt Preview & Conversation Model Override Separation

- **Status**: Accepted
- **Date**: 2026-12-09
- **Owners**: System Architect, Application Developer, Vue UI Engineer

## Context
During the F05 Agent Profile Management audit (`DISC-F05-AUDIT`), three architectural gaps were identified:
1. **Conflation of Profile Default Model and Chat Model Selection**: `store.setChatModel` mutated `agent.preferredModel` and `chat.routes.ts` invoked `conversationService.syncAgentModelPreference`, causing temporary model changes in Chat to silently overwrite the user's configured Agent Profile.
2. **Divergent Client-Side Prompt Preview**: `AgentProfileEditor.vue` reconstructed a simplified prompt locally, omitting `Code Artifacts` directives, priority-ordered rules, and canonical tool declarations from `ContextComposerService`.
3. **Lack of Library Organization**: `agents` lacked `category`, `tags`, and `is_favorite`, while `conversations` already held `agent_id` and `updated_at` that could power `Recently Used` sorting without creating redundant activity tables.

## Decision
1. **Decouple Conversation Model Override from Profile Default Model**:
   - Add additive columns `provider_override` and `model_override` to `conversations` (Migration `013`).
   - Chat turns resolve `provider/model` in precedence order: explicit request override -> `conversation.modelOverride` -> `agent.preferredModel`.
   - Switching models in Chat updates the active conversation's override (`PATCH /api/v1/conversations/:id`) and **never** overwrites `agents.preferred_model` or `agents.preferred_provider`.
2. **Additive Agent Library Metadata & Derived Recency**:
   - Add `category`, `tags_json`, and `is_favorite` to `agents` (Migration `013`).
   - Derive `lastUsedAt` per agent via `MAX(conversations.updated_at)` in `CompanionRepository.listAgents` / `getAgentById` without introducing a separate usage-log table.
3. **Backend-Authoritative Prompt Preview**:
   - Expose `POST /api/v1/agents/prompt-preview` backed by `ContextComposerService.previewSystemPrompt` so the editor's Instructions tab displays the exact system prompt structure used at runtime.
4. **Preserve F03/F04/F08 Boundaries**:
   - Keep model catalog and per-model parameters in F03 (`ConnectionsView` / `user_model_preferences`), and keep rule scoping/tool execution authority in F04/F08.

## Options Considered
- **Option A — Store Model Override only in client localStorage**: Simple, but lost across sessions/windows and invisible to backend `chat.routes.ts` fallback logic. Rejected.
- **Option B — Store Model Override on `conversations` via Migration `013` + expose `prompt-preview` endpoint**: Cleanly separates profile defaults from per-conversation overrides while staying additive and backward-compatible. **Selected**.

## Consequences
- **Positive**: Zero silent profile mutation when experimenting with models in Chat; 100% parity between Prompt Preview and runtime system prompt; fast, filterable Agent Library.
- **Compatibility**: Existing API consumers omitting `category`, `tags`, `isFavorite`, `providerOverride`, or `modelOverride` continue working seamlessly with defaults.

## Verification
- Automated Vitest suites covering Migration `013`, repository CRUD & `lastUsedAt` derivation, conversation override isolation, prompt preview parity with `ContextComposerService`, and UI workflows (`agent-profile-ui.spec.ts`, `companion-configuration.spec.ts`, `companion-ui.spec.ts`, `conversation-manager.spec.ts`).
