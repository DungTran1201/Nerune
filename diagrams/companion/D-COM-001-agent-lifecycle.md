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
related_features:
  - F04-SKILLS-RULES
  - F05-AGENT
last_verified: 2026-11-29
---

# Companion Agent Profile Lifecycle

## Purpose
Lifecycle of user companion personas in SQLite (`agents`, `agent_skills`, `agent_tools`, `rules`).

## Diagram

```mermaid
stateDiagram-v2
    [*] --> Seeded: First Account Registration / Login (Default Aiko)
    Seeded --> ActiveAgent: Marked is_active = 1 in SQLite
    ActiveAgent --> Updating: User edits Persona / Model / Skills / Rules / Tools
    Updating --> ActiveAgent: Persistent DB commit succeeded
    Updating --> ActiveAgent: HTTP Error -> UI Snapshot Rollback
    ActiveAgent --> Switched: User selects another Agent (/agents/:id/active)
    Switched --> ActiveAgent: Previous deactivated, target activated
    ActiveAgent --> Deleted: DELETE /api/v1/agents/:id -> auto-promote oldest remaining
```

## Components
- CompanionRepository: Executes ACID SQLite transactions across agent associations.
- Store Rollback: Restores prior reactive state if persistence fails.

## Related Documents
- [`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- [`docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
