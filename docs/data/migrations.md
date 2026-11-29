---
id: DATA-MIGRATIONS
title: Schema Migration Strategy
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# Schema Migrations (`schema_migrations`)

`initSchema(db)` tracks applied versions in `schema_migrations`:
- **Version `1` (`001_base_auth`)**: Core identity, sessions, reset tokens, encrypted secrets vault, audit logs.
- **Version `2` (`002_companion_domain`)**: Companion persona, skills, rules, tools, memories, conversations, chat messages, provider settings.
All future migrations must be additive and backward-compatible with existing desktop `vrm.db` files.
