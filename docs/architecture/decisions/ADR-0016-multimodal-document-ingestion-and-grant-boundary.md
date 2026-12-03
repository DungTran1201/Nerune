---
id: ADR-0016
title: "ADR-0016: Multimodal Document Ingestion, Capability-Grant Boundary & Dual Tombstones"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-12-03
---

# ADR-0016: Multimodal Document Ingestion, Capability-Grant Boundary & Dual Tombstones

## Status
Accepted (2026-12-03) — Extends [ADR-0004](ADR-0004-hybrid-ts-python-ai-runtime.md), [ADR-0011](ADR-0011-tri-axis-epistemic-trust-and-topic-claim-model.md), [ADR-0014](ADR-0014-soft-forget-hard-forget-and-signed-tombstones.md), and [ADR-0015](ADR-0015-validated-changeset-and-untrusted-capsule-security.md).

## Context
The Autonomous Companion Memory Engine (Migration `005`) learns primarily from chat turns. Users also need to ingest single files and mixed folders (`.md`, `.txt`, `.py`, images, audio) into their unified Memory Graph while preserving strict desktop security, non-IDE product scope, and epistemic provenance integrity.

## Decision
1. **Main-Process Capability Grant Boundary (`IngestGrantRegistry`)**: Renderer never receives `fs` access or passes arbitrary filesystem paths to the embedded HTTP server. Selection runs through `dialog.showOpenDialog`, Main scans directories with `realpath`/symlink-escape/blocklist/TOCTOU checks, and issues a short-lived `grantId`.
2. **Additive NDJSON `1.0` + Capability Negotiation**: Retain `protocolVersion: "1.0"` on `ProtocolEnvelope`, adding `memory_ingest_request` / `memory_ingest_result` gated by `handshake_ack.capabilities` (`document_ingestion_v1`). Python remains stateless with zero SQLite or host disk access.
3. **Source -> Chunk -> Evidence -> Claim Lineage (`Migration 006`)**: Add `memory_ingestion_batches`, `memory_source_documents`, and `memory_document_chunks`; link `memory_evidence` via `(document_id, chunk_id, source_locator)`; rebuild `memory_learning_jobs` cleanly so `conversation_id` and `message_id` are nullable for `document_chunk` and `media_asset` jobs.
4. **Dual-Tombstone Governance (`memory_tombstones` vs `memory_source_tombstones`)**:
   - Claim Tombstones block resurrection of Hard-Forgotten Claims across restores, pending jobs, and re-imports.
   - Source Tombstones block automatic re-import of explicitly forgotten Source Documents.
   - Source Forget removes only Evidence from the forgotten document and preserves Claims that still have independent `user_direct` or multi-document Evidence.
5. **Full-Surface Redaction & Capability Honesty**: Redact secrets/PII across chunks, summaries, `evidenceExcerpt`, `payload_json`, and logs; remove `.env` from chat text extensions; never fabricate OCR/Audio/AST results offline or on unsupported providers.

## Consequences
- Preserves `ONE USER = ONE LOGICAL MEMORY GRAPH` and zero-CRUD Read-Only Observatory invariants.
- Keeps live `chat_turn` learning responsive via queue priority (`chat_turn > document_chunk > media_asset`).

## Compliance & Verification
- Verified by `AC-INGEST-01..12` in [`AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md`](../../planning/AUTONOMOUS-MEMORY-IMPLEMENTATION-PLAN.md).
