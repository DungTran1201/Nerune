---
id: ADR-0023
title: "ADR-0023: Hierarchical Tree Routing with Cross-Branch Synapse Hydration and Auto-Split Memory Branches"
domain: architecture
owner: system-architect
status: accepted
last_verified: 2026-12-17
---

# ADR-0023: Hierarchical Tree Routing with Cross-Branch Synapse Hydration and Auto-Split Memory Branches

## Context

Under Migrations `005`–`018`, `AutonomousRetrievalService` scanned a flat global recency window (`limit: 500` active claims) merged with an `80`-row `OR` FTS5 query, then traversed `memory_claim_synapses` strictly within that initial `candidateMap`. As user memory vaults grew from hundreds to `5,000`–`15,000+` claims and `35,000+` synapses:

1. **Global Candidate Overhead & SQLite Planner Pitfalls**: Every retrieval turn evaluated `~550+` claims across unrelated domains; `OR` FTS5 queries containing corpus-frequent terms scanned all posting rows, and `WHERE user_id = ? AND id IN (...)` triggered `user_id` index scans rather than primary-key B-tree probes.
2. **Historical Blind Spot**: Older domain facts outside the `500`-claim recency window were missed whenever paraphrased queries lacked exact FTS5 token matches (`60%` recall at `15,000` claims).
3. **Cross-Branch Synapse Truncation**: `2`-hop BFS skipped any synapse edge whose target claim fell outside `candidateMap`, dropping older cross-branch safety constraints (`0%` recall on ancient cross-branch `contradicts` edges).
4. **Mega-Branch Drift & Observatory Cost**: High-volume topics accumulated hundreds of flat claims without sub-partitioning, while `content` clustering in 3D Observatory ran $O(N^2)$ vector clustering on UI open.

## Decision

We adopt a **Dual-Representation Memory Architecture** (`Migration 019`): **Hierarchical Tree Spine for Storage & Routing** + **Associative Graph for Cross-Branch Synapses & 3D Observatory**.

1. **Materialized Path & Incremental Branch Metadata (`019_hierarchical_memory_tree`)**:
   - Extends `memory_topics` additively with `parent_topic_id`, `tree_path` (`/<domain>/<macro>/<leaf>`), `tree_depth` (`1..4`), `active_claim_count`, `summary_text`, and `centroid_json`, backed by `idx_memory_topics_user_tree_path`, `idx_memory_claims_tree_leaf`, and `idx_claim_synapses_user_src` / `_tgt`.
   - `MemoryIntegrationService` coalesces write operations into a single atomic `BEGIN IMMEDIATE` transaction and updates topic running centroids in $O(d)$ and salient summary keywords incrementally.

2. **3-Level Beam Tree Routing + Tree-IDF Selective FTS5 (`tree_hybrid`)**:
   - `AutonomousRetrievalService` caches a 5s-TTL 3-level prefix tree (`L1 Domain Pillars` → `L2 Macro Branches` → `L3 Leaf/Split Sub-Branches`) with an in-memory inverted branch-token map.
   - Retrieval executes Beam Search across `L1 → L2 → L3` using Tree-IDF weighted token overlap and 128-d centroid cosine similarity, loading only `~35–72` leaf claims via `(user_id, topic_id)` index probes, paired with a selective FTS5 needle probe that strips corpus-ubiquitous noise tokens (`branchDf > 40%`).

3. **Lazy-Hydrated Cross-Branch Synapse BFS & Associative Diversity Slot**:
   - During `2`-hop BFS over `UNION`-indexed `memory_claim_synapses`, high-priority cross-branch edges (`contradicts`, `depends_on`, `supports`, `refines`) pointing outside the routed branches are lazy-hydrated via primary-key `getClaimsByIds` (`+user_id = ?`) and filtered through the 5-Setting Policy Matrix (`user_private`, `restricted`, `sensitive`, `agent_scoped`, `retracted`, `validUntil`).
   - When `topK >= 4`, one slot is reserved for a qualified `1`-hop cross-branch synapse neighbor (`graphScore >= 0.22`) if primary-branch siblings would otherwise crowd out cross-domain constraints.

4. **Background Auto-Split Consolidation & Zero-Plaintext Hard Forget**:
   - Leaf branches exceeding `TOPIC_SPLIT_THRESHOLD = 64` active claims (`tree_depth < 4`) are flagged `needs_consolidation = 1` and partitioned asynchronously by `LearningJobScheduler` / `LocalIndexWorker` into `2..4` deterministic spherical k-means sub-branches under `parent_topic_id`.
   - On Soft Forget, Hard Forget, or Retraction, `refreshTopicTreeStats()` recomputes child and ancestor `summary_text` and `centroid_json` strictly from remaining active claims before bottom-up `pruneOrphanTopics()` and `VACUUM`, preserving zero-plaintext binary DB guarantees (`ADR-0014`).

5. **$O(N)$ `"tree"` Spatial Partition Mode in 3D Observatory**:
   - Adds `"tree"` to `MemoryGraphPartitionMode` across `@vrm/platform-contracts`, `graph-projection.ts`, `spatial-graph-layout.ts`, `memory-observatory.routes.ts`, `MemoryView.vue`, and `memory-observatory-api.yaml`, rolling up L3 split leaves into L2 macro halos (`<= 28` zones) in linear time.

## Consequences

- **Performance**: Unmodified 5k-claim / 14.75k-synapse benchmark (`bench:memory`) drops from `46.94 ms` avg (`53.03 ms` p99) to `5.96 ms` avg (`9.81 ms` p99) — **7.88× faster**, while evaluating **~89–94% fewer candidate claims** per query across `1k`–`15k` vaults.
- **Recall Quality**: Ancient deep-branch recall at `15,000` claims improves from `60%` to `100%`, and cross-branch constraint/conflict detection across ancient claims improves from `0%` to `100%`.
- **Backward Compatibility**: `Migration 019` is strictly additive and backfills existing `vrm.db` vaults automatically; `"flat_legacy"` remains selectable via `AutonomousRetrieveOptions.retrievalStrategy` for A/B benchmarking.
