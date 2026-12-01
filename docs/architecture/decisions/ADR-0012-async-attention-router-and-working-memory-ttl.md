---
id: ADR-0012
title: "ADR-0012: Async Post-Turn MemoryAttentionRouter & Bounded-TTL Working Memory"
domain: architecture
owner: ai-engineer
status: accepted
last_updated: 2026-12-01
---

# ADR-0012: Async Post-Turn MemoryAttentionRouter & Bounded-TTL Working Memory

## Status
Accepted (2026-12-01) — Supersedes synchronous ingestion in `chat.routes.ts:326-345`

## Context
Baseline `chat.routes.ts` runs regex-based `memoryIngestion.ingest` synchronously *before* streaming the companion's reply, adding latency and polluting `memory_neurons` with transient chatter or partial task constraints. Both `extractor.py` and `ingestion.service.ts` lack pragmatic filtering or Working Memory separation.

## Problem
How do we achieve selective, intelligent memory curation without penalizing chat response latency or polluting the long-term Knowledge Graph?

## Options Considered
1. **Option A — Synchronous Pre-Stream LLM Extraction**: Adds 1–3s TTFT delay per message.
2. **Option B — Post-Turn Async `MemoryAttentionRouter` + Ephemeral `working_memory_entries` (Selected)**: Pre-turn path runs only fast hybrid recall + active Working Memory reads (`<=50ms`). Post-turn asynchronously classifies turns into `discard`, `working_memory_upsert` (TTL <= 24h), or `propose_changeset`.

## Decision
1. Remove synchronous extraction from `chat.routes.ts` hot path (`0 ms` pre-stream extraction).
2. Enqueue post-turn jobs into SQLite `memory_learning_jobs` (`idempotency_key`, exponential backoff, dead-letter state).
3. Python `MemoryAttentionRouter` outputs NDJSON `v1.1` `MemoryChangeSet` / `WorkingMemoryProposal` objects.
4. `working_memory_entries` always enforce `ttl_expires_at` and stay out of long-term graph sync (`BR-MEM-10`).

## Consequences
- Zero TTFT latency overhead; resilient retry across desktop restarts (`NFR-MEM-01`, `NFR-MEM-02`).
- Long-term graph grows only with vetted durable knowledge (`BR-MEM-16`).

## Compliance & Verification
- Verified by `AC-MEM-03`, `AC-MEM-04`, `AC-MEM-17`, and `AC-MEM-18`.
