---
id: ADR-0022
title: Operational Hardening — Vitest Node/jsdom Split, ACCE Single-Pass Discovery, Neural Memory Indexing, and Sidecar Capability Matrix
domain: architecture
owner: system-architect
status: Accepted
date: 2026-12-16
supersedes: null
related:
  - ADR-0004
  - ADR-0005
  - ADR-0011
  - ADR-0015
  - ADR-0018
  - ADR-0019
  - ADR-0020
  - ADR-0021
---

# ADR-0022: Operational Hardening — Vitest Split, ACCE Lazy Loading, Neural Memory Optimization, and Sidecar Packaging

## Context
During the v1.0.0 operational audit on `main` (HEAD `071aaa7`), five structural operational regressions were identified across CI/CD, runtime performance, and Windows packaging:
1. **CI/CD & Test Environment Mismatch**: All 72 TypeScript test suites ran under `jsdom` (causing 165s runtime and `652s` environment overhead), `.github/workflows/ci.yml` pinned `pnpm@9` with `--no-frozen-lockfile` against pnpm 12 workspace config, workspace packages were not built prior to `pnpm test`, and 41 governance frontmatter/link errors blocked CI.
2. **ACCE Redundant Work & Eager Hydration**: Every chat turn ran capability discovery twice (`routeIntent` + `prepareContext`), serialized JSON schemas for unselected tools, did not enforce `loadPolicy` (`always`/`core_only`), inverted `agent_instructions` vs `domain_instructions` stability zones, and left `ContextBudgetManagerService` / `PromptCacheAnalyticsService` unwired in `chat.routes.ts`.
3. **Neural Memory Bottlenecks**: Per-feature OpenSSL MD5 hashing inside `computeDeterministicEmbedding()`, full-user synapse sorting in `AutonomousRetrievalService`, silent 2000-claim truncation during `reconcile()` and `exportVerifiedBundle()`, vector cache bypass below 250 claims, synchronous per-item `VACUUM` loops in `purgeExpiredSoftForgotten()`, and missing periodic lease reclamation in `LearningJobScheduler`.
4. **Python Sidecar & Packaging Fragility**: Top-level `import numpy` in `yolo_engine.py` broke minimal core installs; `handshake_ack` statically advertised unavailable optional capabilities; `stage-package.mjs` skipped refreshing `ycw_runtime` when `python.exe` already existed; `build-standalone-python.ps1` threw fatally when optional `llama-cpp-python` failed; and spawned Python lacked `PYTHONNOUSERSITE=1` / `PYTHONDONTWRITEBYTECODE=1` isolation.
5. **Monolith Growth & Cache Governance**: Unbounded caches (`ToolExecutionOptimizerService`, uncoalesced `nvidia-smi` polling, uncached `UrlContextService`) and growing monoliths (`database.ts`, `companion-repository.ts`, `main/index.ts`, `yolo_engine.py`).

## Decision
1. **Vitest 4 Dual-Project Topology & Toolchain Pinning**:
   - Separate `vitest.config.ts` and `apps/desktop/vitest.config.ts` into `node` (default for `node:sqlite`, HTTP, sidecar, contract suites) and `jsdom` (explicit Vue/DOM suites).
   - Pin `packageManager: "pnpm@12.14.0"`, `engines.node: ">=22.13.0"`, add `electron: true` to `pnpm-workspace.yaml` `allowBuilds`, run `build:packages` before Vitest, and enforce `--frozen-lockfile` + `.node-version` in `.github/workflows/ci.yml`.
2. **ACCE Metadata-First Single-Pass Architecture**:
   - Split lightweight catalog discovery (`discoverToolCatalogMetadata`) from lazy schema hydration (`hydrateToolItem`) and reuse turn-scoped discovery between `routeIntent()` and `prepareContext()`.
   - Enforce `loadPolicy`, share `maxCapabilityTokens` across skills and tools, keep static `agent_instructions` in `stableContext` while moving dynamic `domain_instructions` to `capabilityContext`, wire `ContextBudgetManagerService` + `PromptCacheAnalyticsService` in `chat.routes.ts`, and bound `ToolExecutionOptimizerService` maps with LRU eviction + in-flight idempotent coalescing.
3. **Neural Memory Performance & Recovery Hardening**:
   - Replace per-feature OpenSSL MD5 with fast deterministic 32-bit FNV-1a avalanche hashing in `computeDeterministicEmbedding()`.
   - Add **Migration `018_memory_and_context_indexes`** (strictly additive indexes on `memory_claims`, `working_memory_entries`, `memory_learning_jobs`, `memory_claim_index_outbox`, `memory_claim_synapses`, `conversation_context_snapshots`).
   - Switch `AutonomousRetrievalService` to FTS5-first prefiltering, unified LRU `vectorCache` across all candidate counts, hop-scoped indexed BFS (`listConnectedToAny`), and TTL-cached topics/policies.
   - Paginate `LocalIndexWorker.reconcile()` and `MemoryGovernanceService.exportVerifiedBundle()` in batches, batch `VACUUM` once per `purgeExpiredSoftForgotten()` pass, and add periodic lease reclamation + immediate `dead_letter` handling + graceful `stop()` release in `LearningJobScheduler`.
4. **Python Sidecar Capability Matrix & Reproducible Windows Packaging**:
   - Guard optional `numpy`/`onnxruntime`/`PIL` imports cleanly and introduce `ycw_runtime/runtime/capabilities.py` reporting core vs optional readiness dynamically in `--health-check`, `handshake_ack`, and `health_status`.
   - Enforce isolated Python env (`PYTHONNOUSERSITE=1`, `PYTHONDONTWRITEBYTECODE=1`, stripped host `PYTHONHOME`/`VIRTUAL_ENV`) across interpreter probing, sidecar spawning, and packaging verification.
   - Always refresh `ycw_runtime` sources in `apps/desktop/scripts/stage-package.mjs`, strip nested `workspace:*` specifiers, emit `runtime-capabilities.json`, and allow optional `llama-cpp-python` failure without aborting core bundle builds.
5. **Resource Monitoring & Contract-Preserving Modularization**:
   - Coalesce/cache `nvidia-smi` telemetry (1.5s TTL), cache `UrlContextService` (5m TTL, max 64), and surface Electron multi-process memory metrics + Chromium cache size in `GET_DIAGNOSTICS`.
   - Extract `db-tx.ts`, `health-check.ts`, `migrations/migrations-008-018.ts`, `repositories/companion-seeder.ts`, `main/gaze-tracker.ts`, and `vision/postprocess.py` behind unchanged public facades.

## Consequences
- **Positive**: Vitest suite runtime reduced from `165.24s` to ~`38s` (`4.4x` speedup); Neural Memory 5k-claim hybrid retrieval latency reduced by `53.4%` (`100.64ms` → `46.86ms`) and single-claim integration by `46.5%` (`37.82ms` → `20.24ms`); zero governance errors; optional Python extras no longer crash core sidecar or Windows packaging.
- **Migration & Rollback**: Migration `018` is strictly additive (`CREATE INDEX IF NOT EXISTS`); rolling back requires only `DROP INDEX IF EXISTS` on the 9 new indexes with zero data loss or table rewrites.
