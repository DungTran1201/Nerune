---
id: D-COM-004
title: Workspace Store Optimistic Mutation & Rollback
domain: companion
type: sequence
status: verified
owner: vue-ui-engineer
related_docs:
  - docs/features/F04-skills-rules/SPEC.md
  - docs/quality/test-strategy.md
related_features:
  - F04-SKILLS-RULES
  - F07-MEMORY
last_verified: 2026-11-29
---

# Workspace Store Optimistic Mutation & Rollback

## Purpose
Guarantees UI state consistency when backend persistence fails or rejects a mutation.

## Diagram

```mermaid
sequenceDiagram
  autonumber
  actor User as User
  participant View as Vue Component
  participant Store as Pinia/Reactive Store (store.ts)
  participant Server as Backend API (/api/v1/...)
  participant DB as SQLite Database

  User->>View: Click "Delete Skill" or "Update Agent"
  View->>Store: deleteSkill(skillId) / updateAgent(agentId, data)
  Store->>Store: Capture local state snapshot (clone array / object)
  Store->>Store: Optimistic UI mutation (e.g. filter array or update fields)
  
  Store->>Server: HTTP PATCH / DELETE / POST
  
  alt Authoritative Server Success (200 / 201)
    Server->>DB: Commit changes to SQLite
    DB-->>Server: OK
    Server-->>Store: 200 OK (Authoritative state / ID confirmation)
    Store->>View: Mutation confirmed, UI remains updated
  else Server / Network Failure (4xx, 5xx, or Network Error)
    Server-->>Store: 400 / 500 Error { message: "Validation or constraint failed" }
    Store->>Store: ROLLBACK: Restore previous snapshot into reactive state
    Store->>Store: Set state.errorMessage = "Failed to update: ..."
    Store-->>View: Throw or surface actionable error notification
    View-->>User: Display Toast / Banner: "Failed to persist changes. Restored previous state."
  end
```

## Components
- Reactive Store (`store.ts`): Captures snapshots prior to optimistic mutation.
- Rollback Handler: Restores pre-mutation state and displays user-facing error notice.

## Traceability & Cross-References

### Related Features
- **`F-004`** (Skills & Prioritized Rules) — [`FEAT-004` | `docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)

### Related Documents
- **`FEAT-004`** (F04 — Skills and Rules) — [`docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/src/stores/store.ts`](../../apps/desktop/src/stores/store.ts)
- **Test**: [`apps/desktop/tests/store-rollback.spec.ts`](../../apps/desktop/tests/store-rollback.spec.ts)
