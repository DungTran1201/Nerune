---
id: AI-MEMORY
title: Hybrid Memory Retrieval & Context Compression
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Hybrid Neural Memory Retrieval & Context Compilation (`AI-MEMORY`)

- **Single SQLite Owner (`ADR-0005`)**: Neurons, synapses, provenance, versions, rebuildable 128-d embeddings, and transactional outbox entries live exclusively in `vrm.db` (`apps/desktop/electron/server/memory/*`); Python holds zero separate memory database.
- **Stateless Conversational Extraction (`F-MEM-01`)**: `MemoryIngestionService` (`ingestion.service.ts`) + Python Sidecar `MemoryExtractor` (`services/ai-runtime/src/ycw_runtime/memory/extractor.py`) extract typed candidates over NDJSON `memory_extract_request` / `memory_extract_result` with local deterministic fallback and strict `user_stated` vs `inferred` epistemic separation.
- **Hybrid Lexical + Semantic + Bounded Graph Retrieval (`F-MEM-03`)**: `HybridMemoryRetrievalService` (`retrieval.service.ts`) combines `LexicalIndexer`, 128-d cosine `SemanticIndexer`, and cycle-safe 2-hop `GraphIndexer` (`maxDepth <= 2`, `maxVisited <= 40`), redistributing weights automatically if secondary indexes degrade.
- **Provider-Independent `MemoryCapsule` (`F-MEM-04`, `ADR-0006`)**: `MemoryContextCompiler` (`context-compiler.service.ts`) enforces character/token budgets, excludes `restricted` memories, appends `contradicts` warnings, strips prompt-injection delimiters, and wraps output in `<memory_capsule trust="untrusted_data" provider_independent="true">`.
