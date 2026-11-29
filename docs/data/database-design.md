---
id: DATA-DESIGN
title: SQLite Relational Schema Design
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# SQLite Schema (`database.ts`)

All companion tables reference `users(id)` with `ON DELETE CASCADE` so account deletion purges every dependent credential, agent, skill, rule, tool, memory, conversation, and chat message atomically. Refer to [`D-DATA-001`](../../diagrams/data/D-DATA-001-companion-erd.md).
