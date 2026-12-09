---
id: D-COM-006
title: Agent Library, Chat Quick Switcher & Conversation Model Override Separation
domain: companion
type: sequence
status: verified
owner: system-architect
related_docs:
  - docs/features/F05-agent-persona/SPEC.md
  - docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md
related_features:
  - F03-MODEL-CATALOG
  - F05-AGENT
  - F06-CHAT
last_verified: 2026-12-09
---

# Agent Library, Chat Quick Switcher & Conversation Model Override Separation

## Purpose
Illustrates how F05 separates Agent Profile Default Model (`agents.preferred_provider` / `preferred_model`) from Conversation Model Override (`conversations.provider_override` / `model_override`), and how Chat's Quick Agent Switcher updates active context without overwriting Profile defaults.

## Diagram

```mermaid
sequenceDiagram
    actor User
    participant ChatUI as ChatView & QuickAgentSwitcher
    participant AgentsUI as AgentsView & AgentProfileEditor
    participant Store as AppStore
    participant Routes as Control Plane Routes
    participant Composer as ContextComposerService
    participant DB as SQLite (agents / conversations)

    User->>AgentsUI: Preview Prompt in Instructions Tab
    AgentsUI->>Store: fetchAgentPromptPreview(draftAgent)
    Store->>Routes: POST /api/v1/agents/prompt-preview
    Routes->>Composer: previewSystemPrompt(userId, draftAgent)
    Composer-->>AgentsUI: Exact Backend System Prompt

    User->>ChatUI: Pick temporary model in Chat composer
    ChatUI->>Store: setChatModel(model, provider)
    Store->>Routes: PATCH /api/v1/conversations/:id (providerOverride, modelOverride)
    Routes->>DB: Update conversations override only (agents row untouched)

    User->>ChatUI: Open Quick Agent Switcher & pick Favorite/Recent Profile
    ChatUI->>Store: setActiveAgent(targetAgentId)
    Store->>Routes: POST /api/v1/agents/:id/active
    Routes->>DB: Set agents.is_active = 1 for target
    ChatUI-->>User: Active profile switched (uses conversation override or profile default)
```

## Components
- `QuickAgentSwitcher.vue`: Searchable Chat header popover grouped into Favorites, Recently Used, and All Profiles.
- `ConversationSummary`: Carries optional `providerOverride` and `modelOverride` independently of `AgentProfile.preferredProvider` / `preferredModel`.

## Traceability & Cross-References

### Related Features
- **`F-003`** (Model Catalog & Parameters) — [`FEAT-003` | `docs/features/F03-model-catalog/SPEC.md`](../../docs/features/F03-model-catalog/SPEC.md)
- **`F-005`** (Agent Profile & Persona Management) — [`FEAT-005` | `docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- **`F-006`** (Chat & Conversation Manager) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)

### Related Documents
- **`ADR-0020`** ([`ADR-0020`](../../docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md))
- **`FEAT-005`** ([`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md))

### Source Code & Tests
- **Code**: [`apps/desktop/src/workspace/components/QuickAgentSwitcher.vue`](../../apps/desktop/src/workspace/components/QuickAgentSwitcher.vue)
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../apps/desktop/src/workspace/views/ChatView.vue)
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Test**: [`apps/desktop/tests/agent-profile-ui.spec.ts`](../../apps/desktop/tests/agent-profile-ui.spec.ts)
- **Test**: [`apps/desktop/tests/companion-ui.spec.ts`](../../apps/desktop/tests/companion-ui.spec.ts)
