---
id: ADR-0015
title: "ADR-0015: Sole-Writer ChangeSetValidator, Untrusted Capsule Boundary & Admin Reconcile"
domain: security
owner: security-engineer
status: accepted
last_updated: 2026-12-01
---

# ADR-0015: Sole-Writer ChangeSetValidator, Untrusted Capsule Boundary & Admin Reconcile

## Status
Accepted (2026-12-01) — Hardens [ADR-0006](ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md)

## Context
Baseline `/api/v1/memory-graph/import` accepts raw JSON without cryptographic/tombstone checks, `/api/v1/memory-graph/reconcile` mixes maintenance index rebuilds into normal user APIs, and `tool-executor.ts` escapes capsule protections.

## Problem
How do we enforce an unbroken trust boundary across Python proposals, Backup Restore, Admin Maintenance, and LLM prompt injection?

## Options Considered
1. **Option A — Allow Python Sidecar & Restore Endpoints Direct Table Writes**: Duplicates validation logic and risks trust-escalation bugs.
2. **Option B — Centralize All Durable Writes Inside TS `ChangeSetValidator` & Isolate Admin Maintenance (Selected)**.

## Decision
1. **`ChangeSetValidator` Sole Commit Gate**: Python proposals validate strictly against `autonomous-memory.schema.json`, check `user_id` + `sensitiveMemoryPolicy` + `memory_tombstones` + delimiter injection rules, and write inside one `BEGIN IMMEDIATE` transaction.
2. **Untrusted Data Framing**: Both `ContextComposer` and `ToolExecutor.memory_recall` wrap recalled Claims + Working Memory in `<memory_capsule trust="untrusted_data">`; no Claim can enable tools or override rules (`BR-MEM-18`).
3. **Verified Restore (`POST /api/v1/memory/restore`)**: Requires authenticated user + schema validation + SHA-256/HMAC integrity verification + Tombstone filtering.
4. **Admin Separation**: Move full index maintenance to `POST /api/v1/admin/memory/reconcile` gated behind admin/operator check + audit trail.

## Consequences
- Closes all 3 security bypass paths identified in P00 (`RS-01`, `WS-10`, `WS-11`).

## Compliance & Verification
- Verified by `AC-MEM-05`, `AC-MEM-14`, `AC-MEM-16`, and `AC-MEM-19`.
