---
id: DATA-INDEX
title: Data Architecture Domain Index
domain: data
status: approved
owner: data-engineer
last_verified: 2026-11-29
---

# Data Architecture (`docs/data/`)

- `data-architecture.md`: Authority boundaries across `vrm.db` (`node:sqlite`), `safeStorage` binaries, and `waifu-stage-config.json`.
- `database-design.md` & `data-dictionary.md`: Authoritative SQLite tables, indexes, and foreign-key cascades (`database.ts`).
- `migrations.md`: Additive schema migration ledger (`001_base_auth`, `002_companion_domain`).
- **Related Diagrams**: [`D-DATA-001`](../../diagrams/data/D-DATA-001-companion-erd.md), [`D-DATA-002`](../../diagrams/data/D-DATA-002-memory-data-flow.md), [`D-DATA-003`](../../diagrams/data/D-DATA-003-persistence-flow.md)
