---
id: PLAN-INDEX
title: Project Planning, Work Items & Phase Gate Reports Index
domain: planning
owner: project-manager
status: verified
last_updated: 2026-11-29
---

# Project Planning & Phase Gates (`docs/planning/`)

## Purpose
Houses Work Item specifications, phase gate completion reports (`P00`–`P05`), and execution evidence for the **YourCustomWaifu Neural Memory Graph** program.

## Contents & Naming Rules
- [`WORK-ITEMS-CATALOG.md`](WORK-ITEMS-CATALOG.md) (`PLAN-WORK-ITEMS`): Canonical Work Item specifications and lifecycle status (`GOV-*`, `REQ-*`, `ARC-*`, `DATA-*`, `MEM-*`, `UI-*`, `SEC-*`, `QA-*`, `OPS-*`, `REL-*`).
- [`AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md`](AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md) & [`AUTONOMOUS-MEMORY-WORK-ITEMS.md`](AUTONOMOUS-MEMORY-WORK-ITEMS.md): Memory Engine P04–P12 backlog.
- **Archived Phase Gate Reports (`docs/archive/phase-reports/`):** `P00` through `P05` completion reports preserved for audit traceability.

## Agent Responsibilities
- Update Work Item status (`BACKLOG → ANALYSIS → READY → IN_PROGRESS → REVIEW → VERIFICATION → DONE`) only with observed test/build evidence.
- Never duplicate Work Item status across competing files; `WORK-ITEMS-CATALOG.md` is the in-repo technical source alongside GitHub Issues/PRs.
