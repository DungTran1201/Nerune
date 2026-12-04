---
id: ADR-0010
title: "ADR-0010: Cloud-First Authoritative Sync Strategy & SQLite WAL Offline Cache"
domain: architecture
owner: principal-system-architect
status: accepted
last_updated: 2026-12-01
---

# ADR-0010: Cloud-First Authoritative Sync Strategy & SQLite WAL Offline Cache

## Status
Accepted (2026-12-01) — Updates [ADR-0002](ADR-0002-backend-and-database.md) and [ADR-0005](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md)

## Context
Product direction requires **Cloud-first Authoritative** memory ownership so a user keeps ONE consistent graph across multiple devices and reinstalls. However, repo inspection (`auth-service.ts`) confirms baseline `8865a76` contains only local SQLite and local UUID sessions—zero live Cloud Auth/DB exists yet.

## Problem
How do we architect a Cloud-first Authoritative Memory Engine without blocking desktop P04–P12 delivery or hardcoding an unapproved external cloud vendor?

## Options Considered
1. **Option A — Pure Local SQLite Forever**: Violates multi-device user continuity; hard-forgotten memories could resurrect across device copies.
2. **Option B — Block Desktop Work on New Cloud Microservice + Vendor Lock-In**: Stalls core AI/Observatory improvements behind unprovisioned cloud infrastructure.
3. **Option C — Vendor-Neutral Cloud-First Schema + Dual-Phase Transition Strategy (Selected)**: Model local SQLite into 3 strict tiers (`Durable Syncable`, `Operational/Sync Control`, `Local Rebuildable Cache/Ephemeral`), ship monotonic `sync_version`, `device_id`, `memory_sync_state`, `memory_sync_outbox`, and `memory_tombstones` now (Phase A Local Authoritative Bridge), then connect standard HTTP Sync Gateway cleanly in Phase B.

## Decision
1. Classify every table into **Tier A (10 Syncable Durable Tables)**, **Tier B (4 Sync/Operational Control Tables)**, and **Tier C (2 Local Cache/Ephemeral Tables)** (`DATABASE-DESIGN.md`).
2. Keep local SQLite WAL fast and 100% offline-capable as Cache + Outbox Queue.
3. Resolve multi-device conflicts deterministically via **Tombstone Wins Always** (`ADR-0014`) + monotonic `sync_version` & `trust_state` precedence.

## Consequences
- Zero vendor lock-in; desktop app runs offline seamlessly during Phase A while emitting production sync envelopes.
- Phase B Cloud Gateway integration requires zero table redesign.

## Compliance & Verification
- Verified by `UC-MEM-05` simulation tests and `memory_sync_outbox` state-machine tests (`AC-MEM-20..24`).
