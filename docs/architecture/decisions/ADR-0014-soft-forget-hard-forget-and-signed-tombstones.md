---
id: ADR-0014
title: "ADR-0014: Hide vs 30-Day Soft Forget vs 12-Target Hard Forget & Signed Tombstones"
domain: security
owner: security-engineer
status: accepted
last_updated: 2026-12-01
---

# ADR-0014: Hide vs 30-Day Soft Forget vs 12-Target Hard Forget & Signed Tombstones

## Status
Accepted (2026-12-01) — Replaces unguarded delete in `memory-graph.routes.ts`

## Context
Baseline deletion either deletes rows immediately without tombstone defense (`companion-repository.ts:915-933`) or mixes hiding and permanent erasure. Furthermore, an untrusted external webpage could trick an LLM/router into executing `"Forget all my rules/memories"` if conversational forget lacks provenance verification.

## Problem
How do we balance accidental-delete recoverability, forensic permanent erasure, non-resurrection across backups/offline devices, and safe natural-language forget?

## Options Considered
1. **Option A — Soft Delete Flag Only**: Retains sensitive secrets permanently on disk, failing user privacy expectations.
2. **Option B — Immediate Hard Delete Without Tombstone**: Restoring an old backup or syncing an offline laptop resurrects erased secrets.
3. **Option C — Three-Tier Governance (`Hide` | `Soft Forget 30d` | `Hard Forget 12-Target + Signed Tombstone`) + `user_direct` Guard (Selected)**.

## Decision
1. **Hide / Exclude**: Moves Claim to `visibility_scope = 'user_private'` (no recall, inspectable in Observatory, zero expiry).
2. **Soft Forget**: Moves Claim to `soft_forgotten`, purges FTS/Vector immediately, sets `purge_after_at = now + 30 days` (recoverable in Trash Center).
3. **Hard Forget**: Runs atomic **12-target wipe** (`BR-MEM-14`) leaving zero plaintext anywhere, then emits zero-plaintext HMAC-signed row in `memory_tombstones` (`BR-MEM-15`).
4. **Conversational Forget Guard**: Executes ONLY when utterance provenance === `user_direct` (`BR-MEM-08`); blocks `tool_or_document` or `model_generated` triggers.

## Consequences
- Guarantees erased secrets never return via stale ZIP exports or offline Sync replays.
- Protects memory integrity against external webpage injection attacks.

## Compliance & Verification
- Verified by `AC-MEM-09`, `AC-MEM-10`, `AC-MEM-11`, and `AC-MEM-12`.
