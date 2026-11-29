---
id: QA-BENCHMARK-PLAN
title: "AI Runtime & Neural Memory Graph Test Plan & Measured Performance Evaluation"
domain: quality
owner: qa-engineer
status: verified
last_updated: 2026-11-29
---

# AI Runtime & Neural Memory Graph Test Plan & Performance Evaluation (`QA-BENCHMARK-PLAN`)

## 1. Automated Verification Pyramid
1. **TypeScript Unit, Migration, Security & Recovery Suites (`apps/desktop/tests/`)**:
   - [`neural-memory-foundation.spec.ts`](../../../apps/desktop/tests/neural-memory-foundation.spec.ts): Domain invariants, epistemic promotion guardrails, additive Migration `004` backfill, SHA-256 + cosine deduplication, `supersedes` vs `contradicts` resolution, user/agent scope isolation, `ON DELETE CASCADE`, Outbox failure & `reconcile()`, and JSON backup/restore.
   - [`neural-memory-e2e.spec.ts`](../../../apps/desktop/tests/neural-memory-e2e.spec.ts): End-to-end conversational extraction, 2-hop synapse expansion, `restricted` privacy exclusion, token-budget enforcement, and cross-provider (`OpenAI` -> `Anthropic`) `MemoryCapsule` reuse.
   - [`memory-graph-ui.spec.ts`](../../../apps/desktop/tests/memory-graph-ui.spec.ts): `MemoryView.vue` + `NeuralGraphCanvas.vue` SVG rendering, filters, Provenance/Version Inspector, candidate confirmation, and confirmation-gated deletion.
   - [`neural-memory-recovery-security.spec.ts`](../../../apps/desktop/tests/neural-memory-recovery-security.spec.ts): Sidecar timeout fallback, corrupted vector JSON recovery via `reconcile()`, 3-node cyclic graph safety, indirect prompt-injection neutralization (`<memory_capsule trust="untrusted_data">`), temporal `validUntil` expiration, zero-secret metrics, and file-backed SQLite restart durability.
   - Full baseline regression suites (`36` Vitest files total covering Auth, Crypto, Companion, Conversation Manager, Streaming Tools, Python Sidecar Integration, Avatar Stage, VRM Blink/Pose).
2. **Python Standalone Tests (`services/ai-runtime/tests/`)**:
   - `18` passing `pytest` tests including [`test_neural_memory_runtime.py`](../../../services/ai-runtime/tests/test_neural_memory_runtime.py) (`MemoryExtractor`, `memory_extract_request` NDJSON dispatch, and capsule tag-escape sanitization).

---

## 2. Measured Neural Memory Graph Benchmark (`apps/desktop/scripts/benchmark-neural-memory.mjs`)

Executed directly on actual workstation hardware (`2026-11-29`):
- **Hardware & OS**: `12th Gen Intel(R) Core(TM) i5-12400F` (`12` logical cores), `7.8 GB` RAM, `Windows 10.0.19045 (x64)`.
- **Runtime**: `Node.js v24.18.0` (`node:sqlite` WAL mode), dataset = **`659` Neurons** & **`2,366` Synapses**, query iterations = **`200`**, failure rate = **`0%`**.

| Operation / Stage | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) | Notes |
|---|---:|---:|---:|---:|---|
| **BEFORE**: Legacy `CompanionRepository.searchRelevantMemories` | `16.885` | `16.998` | `18.792` | `20.242` | Flat lexical scan + per-item recall timestamp write |
| **AFTER**: End-to-End Hybrid Retrieval + `MemoryCapsule` | **`15.696`** | **`15.635`** | **`17.487`** | **`19.052`** | Lexical + 128-d cosine + 2-hop BFS + capsule compile (`< 40 ms` NFR target met) |
| Lexical Scoring Batch (`600` active neurons) | `2.230` | `2.116` | `2.722` | `3.075` | Normalized token + bigram + category + subject-slot scoring |
| Semantic Vector Scoring Batch (`128-d` cosine) | `2.873` | `2.648` | `3.743` | `4.212` | L2-normalized hashed word/char-3gram vectors from `memory_embeddings` |
| Bounded Graph BFS Expansion (`<= 2` hops, `maxVisited = 40`) | `2.123` | `2.003` | `2.762` | `3.328` | Cycle-safe traversal over `2,366` active synapses |
| `MemoryCapsule` Compile & Injection Sanitization | `0.031` | `0.023` | `0.037` | `0.066` | Budget enforcement + prompt-injection delimiter stripping |
| Deduplication Scan (SHA-256 + near-duplicate vector) | `1.129` | `1.025` | `1.666` | `2.531` | Prevents duplicate neurons on retries/repeats |
| Neuron ACID Write + Provenance + Version + Auto-Index | `23.446` | `22.943` | `29.438` | `37.928` | Full SQLite WAL transaction + embedding + auto-synapse (`< 25 ms` avg) |
| Explicit Synapse Creation | `2.904` | `2.708` | `3.314` | `7.218` | Validated edge upsert with uniqueness constraint |
| Conversational Multi-Clause Ingestion | `30.013` | `28.615` | `41.898` | `44.100` | Multi-clause extraction + persistence + co-mention synapses |

### Storage & Memory Footprint (`659` Neurons / `2,366` Synapses)
- **SQLite `vrm.db` Size (post-WAL checkpoint)**: `4,520 KB` (`~7,023 bytes` per neuron including provenance, version history, 128-d vector, synapses, and outbox).
- **Node Control Plane Memory**: `216.25 MB` RSS (`53.70 MB` V8 heap used).

---

## 3. Measured Python AI Sidecar Benchmark (`services/ai-runtime/scripts/benchmark_sidecar.py`)

Executed on the same workstation (`Python 3.12.9`, `LangChain` + `LangGraph` + `MemoryExtractor` + `MemoryRetriever` loaded):

| Metric | Measured Result | Conditions |
|---|---:|---|
| Sidecar Cold Start (`spawn` -> `handshake_ack`) | **2,047.92 ms** | One-time startup importing `langchain`, `langgraph`, `google-genai`, `pydantic` |
| Sequential Roundtrip Avg (`memory_rank_request`, N=100) | **1.752 ms** | Full NDJSON serialize -> Pydantic validate -> cosine rank -> NDJSON parse |
| Sequential P50 / P95 / P99 Latency | **1.726 / 1.873 / 1.983 ms** | Binary pipe `stdin`/`stdout` NDJSON (`v1.0`) |
| Pipelined Concurrent Burst Throughput (N=120) | **594.7 req/s** | `asyncio.Semaphore(16)` multiplexing |
| Concurrent Burst P50 / P95 / P99 Latency | **96.634 / 189.124 / 196.970 ms** | Queue wait under 120 simultaneous burst frames |
| Python Sidecar RSS Memory Footprint | **99.36 MB** | Measured with LangGraph + LangChain loaded (`< 180 MB` NFR target met) |

---

## 4. Manual Desktop Verification Checklist (`UNVERIFIED` in Headless CLI)
- [ ] Launch interactive desktop GUI (`pnpm dev`), open **Memory & Privacy Vault**, toggle between **Vault List** and **Neural Graph**, pan/zoom SVG nodes, and confirm a candidate neuron.
- [ ] Chat with a live external provider key (Gemini / OpenAI / Anthropic), switch models mid-thread, and verify personalized recall + Avatar Stage independence when closing Workspace.
- [ ] Build Windows installer (`pnpm package`) on a code-signing-configured release runner before publishing a GitHub Release.
