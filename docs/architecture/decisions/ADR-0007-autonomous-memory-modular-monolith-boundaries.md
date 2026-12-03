---
id: ADR-0007
title: "ADR-0007: Autonomous Memory Modular Monolith with 10 Bounded Domains"
domain: architecture
owner: principal-system-architect
status: accepted
last_updated: 2026-12-01
---

# ADR-0007: Autonomous Memory Modular Monolith with 10 Bounded Domains

## Status
Accepted (2026-12-01) — Extends [ADR-0004](ADR-0004-hybrid-ts-python-ai-runtime.md)

## Context
Baseline `8865a76` scatters memory reads, writes, extraction, and indexing across `companion-repository.ts`, `memory/services.ts`, `context-composer.service.ts`, `chat.routes.ts`, and `tool-executor.ts` without strict domain boundaries.

## Problem
Should the redesigned Autonomous Companion Memory Engine run as a distributed set of microservices (Memory API service, Graph DB service, Sync service, Worker service) or as a Modular Monolith inside the TypeScript Control Plane paired with the Python AI Sidecar?

## Options Considered
1. **Option A — Multiple Local/Network Microservices**: Adds IPC/HTTP serialization overhead, distributed transaction bugs across desktop restarts, and heavyweight packaging complexity.
2. **Option B — Modular Monolith with 10 Bounded Domains inside TS Control Plane (Selected)**: Shares one atomic SQLite WAL transaction boundary and deterministic in-process coordinator while enforcing explicit domain interfaces and outbox decoupling.

## Decision
Adopt **Option B (Modular Monolith — 10 Domains)** inside `apps/desktop/electron/server/`:
1. **D1** Identity & Policy (`user_memory_profiles`, `agent_memory_policies`)
2. **D2** Canonical Knowledge Graph (`memory_topics`, `memory_claims`, `memory_synapses`)
3. **D3** Provenance, Evidence & Versions
4. **D4** Working Memory (TTL-bounded short-term buffer)
5. **D5** Autonomous Learning Pipeline (`memory_learning_jobs`, `memory_learning_events`)
6. **D6** `ChangeSetValidator` (sole durable write gate)
7. **D7** Hybrid Retrieval & `<memory_capsule>` Compiler
8. **D8** Governance, Forget & Tombstones
9. **D9** Multi-Device Sync Outbox & Verified Restore
10. **D10** Read-Only Observatory & Admin Maintenance

## Consequences
- Zero distributed commit failures between Claim insertion, Version snapshot, Evidence linking, and Outbox enqueueing.
- Phase B Cloud Sync extraction cleanly lifts D9 Sync APIs without rewriting domain invariants.

## Compliance & Verification
- Verified in `DOMAIN-MODEL.md` (`MEM-P02-DOMAIN-MODEL`) and enforced via module boundaries in P04–P10.
