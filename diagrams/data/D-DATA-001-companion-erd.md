---
id: D-DATA-001
title: SQLite Companion & Identity Entity-Relationship Diagram
domain: data
type: erd
status: verified
owner: data-engineer
related_docs:
  - docs/data/database-design.md
  - docs/data/data-dictionary.md
related_features:
  - F01-ACCOUNT
  - F04-SKILLS-RULES
  - F05-AGENT
  - F06-CHAT
  - F07-MEMORY
  - F08-TOOLS
last_verified: 2026-11-29
---

# SQLite Companion & Identity Entity-Relationship Diagram

## Purpose
Complete schema entity relationship model persisted in `node:sqlite` (`vrm.db`) via migrations `001_base_auth` and `002_companion_domain`.

## Diagram

```mermaid
erDiagram
    users ||--|| user_profiles : "has profile"
    users ||--o{ sessions : "authenticates"
    users ||--o{ password_reset_tokens : "requests reset"
    users ||--o{ user_secrets_vault : "encrypts keys"
    users ||--o{ user_provider_settings : "configures models"
    users ||--o{ agents : "owns"
    users ||--o{ skills : "owns"
    users ||--o{ rules : "owns"
    users ||--o{ tools : "owns"
    users ||--o{ memories : "owns"
    users ||--o{ conversations : "owns"
    agents ||--o{ agent_skills : "uses"
    skills ||--o{ agent_skills : "attached to"
    agents ||--o{ agent_tools : "binds"
    tools ||--o{ agent_tools : "bound to"
    agents ||--o{ rules : "scoped to"
    agents ||--o{ memories : "recalls"
    conversations ||--o{ chat_messages : "contains"
    agents ||--o{ chat_messages : "authored"
```

## Components
- Base Identity Tables (Migration 001): `users`, `user_profiles`, `sessions`, `password_reset_tokens`, `user_secrets_vault`, `audit_logs`.
- Companion Domain Tables (Migration 002): `agents`, `skills`, `agent_skills`, `rules`, `tools`, `agent_tools`, `memories`, `conversations`, `chat_messages`, `user_provider_settings`.

## Related Documents
- [`docs/data/database-design.md`](../../docs/data/database-design.md)
- [`docs/data/data-dictionary.md`](../../docs/data/data-dictionary.md)
