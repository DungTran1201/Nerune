---
id: ADR-0011
title: "ADR-0011: Normalized Topic-Claim-Evidence Schema & Tri-Axis Epistemic Model"
domain: data
owner: data-architect
status: accepted
last_updated: 2026-12-01
---

# ADR-0011: Normalized Topic-Claim-Evidence Schema & Tri-Axis Epistemic Model

## Status
Accepted (2026-12-01) — Evolves [ADR-0005](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md) and [ADR-0006](ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md)

## Context
Migration `004` collapses Topic (`category`, `subject_key`), Proposition (`content`), Provenance strength (`epistemic_status`), and Operational state into `memory_neurons`. It cannot cleanly separate whether a claim came from a user vs external document vs AI guess without overloading one enum.

## Problem
How should durable knowledge structure Topics, Claims, Evidence, Versions, and Epistemic credibility?

## Options Considered
1. **Option A — Extend Single `memory_neurons` Table**: Continues mixing topic groupings, multi-version claims, and heterogeneous epistemic semantics.
2. **Option B — Normalized `memory_topics` -> `memory_claims` -> `memory_evidence` + Tri-Axis Epistemic Enums (Selected)**: Clean separation of structural concepts (`Topic`), atomic assertions (`Claim`), immutable receipts (`Evidence`), and three orthogonal state dimensions.

## Decision
Adopt **Option B**:
1. Normalize `memory_topics` (`canonical_key`, `label`, `domain_kind`) and `memory_claims` (`topic_id`, `statement`, `normalized_hash`, `subject_slot`, `salience_score`, `importance`).
2. Model three explicit axes on `memory_claims` & `memory_evidence`:
   - `provenance_source`: `user_direct | tool_or_document | model_generated | inferred_unverified`
   - `trust_state`: `unverified | corroborated | contested | retracted | soft_forgotten`
   - `lifecycle_state`: `active | superseded | archived | soft_forgotten | purged`
3. Restrict promotion to `corroborated` strictly to direct user statements or explicit user corroboration (`BR-MEM-07`).

## Consequences
- Eliminates hallucination laundering from external URLs/files (`tool_or_document`).
- Supports rich Topic Explorer UI and multi-evidence claim lineage in Observatory.

## Compliance & Verification
- Verified by `AC-MEM-06` and `AC-MEM-07`.
