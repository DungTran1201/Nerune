---
id: AI-MEMORY
title: Hybrid Memory Retrieval & Context Compression
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Hybrid Memory Retrieval

- **Single SQLite Owner**: Memories live exclusively in `vrm.db` (`CompanionRepository`); Python holds zero separate memory database.
- **Scoring & Budget (`MemoryRetriever`)**: Combines lexical term overlap, `HashedBoWEmbeddingProvider` unit-vector cosine similarity (computed via `ComputeBackend` / `numpy` / future PyO3 seam), and confidence weight, then compresses results within `maxChars`.
