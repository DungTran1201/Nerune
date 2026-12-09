---
id: D-COM-001
title: Companion Agent Profile Lifecycle
domain: companion
type: state
status: verified
owner: ai-engineer
related_docs:
  - docs/features/F05-agent-persona/SPEC.md
  - docs/features/F04-skills-rules/SPEC.md
  - docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md
related_features:
  - F04-SKILLS-RULES
  - F05-AGENT
last_verified: 2026-12-09
---

# Companion Agent Profile Lifecycle

## Purpose
Lifecycle of user Agent Profiles in SQLite (`agents`, `agent_skills`, `agent_tools`, `rules`) including creation, duplication, favoriting, active selection, editing, and last-profile deletion protection.

## Diagram

```mermaid
stateDiagram-v2
    [*] --> Seeded: First Registration / Login (Default Aiko)
    Seeded --> ActiveProfile: Marked is_active = 1 in SQLite
    ActiveProfile --> Creating: Create or Duplicate Profile (POST /api/v1/agents)
    Creating --> ActiveProfile: Persisted in SQLite (or StandbyProfile)
    ActiveProfile --> Updating: Edit Overview / Instructions / Model / Capabilities / Behavior
    Updating --> ActiveProfile: PATCH /api/v1/agents/:id succeeded
    Updating --> ActiveProfile: Validation or HTTP Error -> Store Snapshot Rollback
    ActiveProfile --> Favorited: Toggle is_favorite flag
    Favorited --> ActiveProfile: Persisted in SQLite
    ActiveProfile --> Switched: Select via Library or Chat Quick Switcher (/agents/:id/active)
    Switched --> ActiveProfile: Previous deactivated, target activated
    ActiveProfile --> DeleteGuard: DELETE /api/v1/agents/:id
    DeleteGuard --> ActiveProfile: Blocked if count <= 1 (400 LAST_AGENT_PROTECTED)
    DeleteGuard --> Promoted: Deleted if count > 1 -> promote oldest remaining if active
    Promoted --> ActiveProfile: Active companion invariant preserved
```

## Components
- `CompanionRepository`: Executes ACID SQLite transactions across `agents`, `agent_skills`, and `agent_tools`, enforces non-empty names and last-profile protection, and derives `lastUsedAt` from `conversations`.
- Store Rollback: Restores prior reactive `agents` and `activeAgentId` snapshot if persistence fails.

## Traceability & Cross-References

### Related Features
- **`F-005`** (Agent Profile & Persona Management) — [`FEAT-005` | `docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)

### Related Documents
- **`FEAT-005`** (F05 — Agent Profile & Persona Management) — [`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- **`ADR-0020`** ([`ADR-0020`](../../docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md))
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/src/workspace/views/AgentsView.vue`](../../apps/desktop/src/workspace/views/AgentsView.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/agent-profile-ui.spec.ts`](../../apps/desktop/tests/agent-profile-ui.spec.ts)
