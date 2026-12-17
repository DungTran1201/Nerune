---
id: ARCH-ADR-INDEX
title: Architecture Decision Records Index
domain: architecture
status: approved
owner: system-architect
last_verified: 2026-12-16
---

# Architecture Decision Records (ADRs)

| ID | Title | Status | Notes |
|---|---|---|---|
| `ADR-0001` | [Web and Electron Desktop Monorepo Foundation](ADR-0001-web-desktop-monorepo.md) | `Superseded` | Desktop-only consolidation in v0.2.0 (`apps/desktop`) |
| `ADR-0002` | [Backend Runtime and Database Architecture](ADR-0002-backend-and-database.md) | `Partially Superseded` | SQLite & Auth preserved in TS Control Plane; AI loop superseded by ADR-0004 |
| `ADR-0003` | [Bifurcated Session and CSRF Defense Architecture](ADR-0003-session-and-csrf.md) | `Accepted` | `safeStorage` desktop tokens + CSRF defense |
| `ADR-0004` | [Hybrid TypeScript Control Plane and Python AI Sidecar Runtime](ADR-0004-hybrid-ts-python-ai-runtime.md) | `Accepted` | Active modular Control Plane + NDJSON `v1.0` Python AI runtime |
| `ADR-0005` | [SQLite Authoritative Neural Memory Graph, Hybrid Indexing, and Transactional Outbox](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md) | `Partially Superseded` | Migration `004` core outbox/indexing extended; user CRUD & agent-partitioning superseded by `ADR-0008..0011` |
| `ADR-0006` | [Conversational Memory Extraction, Provider-Independent MemoryCapsule, and Prompt-Injection Boundary](ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md) | `Partially Superseded` | `<memory_capsule>` boundary kept; regex sync extraction superseded by `ADR-0012` & `ADR-0015` |
| `ADR-0007` | [Autonomous Memory Modular Monolith with 10 Bounded Domains](ADR-0007-autonomous-memory-modular-monolith-boundaries.md) | `Accepted` | Modular Monolith domain boundaries (`D1..D10`) in TS Control Plane |
| `ADR-0008` | [Single User Memory Graph & Attribution vs Visibility Decoupling](ADR-0008-single-user-memory-graph-and-visibility-scopes.md) | `Accepted` | `ONE USER = ONE MEMORY GRAPH`; `learned_by_agent_id` vs `visibility_scope` |
| `ADR-0009` | [Removal of User Graph CRUD & Adoption of 6-Area Read-Only Observatory](ADR-0009-no-user-graph-crud-and-read-only-observatory.md) | `Accepted` | `410 Gone` CRUD freeze + 6-area Read-Only Memory Observatory UI |
| `ADR-0010` | [Cloud-First Authoritative Sync Strategy & SQLite WAL Offline Cache](ADR-0010-cloud-first-authoritative-sync-and-sqlite-cache.md) | `Accepted` | Dual-phase Cloud transition (Phase A Bridge -> Phase B Authority) + 3-tier SQLite |
| `ADR-0011` | [Normalized Topic-Claim-Evidence Schema & Tri-Axis Epistemic Model](ADR-0011-tri-axis-epistemic-trust-and-topic-claim-model.md) | `Accepted` | Separated Topics/Claims/Evidence/Versions + Tri-Axis Provenance/Trust/Lifecycle |
| `ADR-0012` | [Async Post-Turn MemoryAttentionRouter & Bounded-TTL Working Memory](ADR-0012-async-attention-router-and-working-memory-ttl.md) | `Accepted` | Zero-lag hot path + async `memory_learning_jobs` + TTL Working Memory |
| `ADR-0013` | [Decoupled 5-Setting Learning & Usage Matrix and Hardened memory_recall](ADR-0013-decoupled-five-setting-learning-and-usage-policy.md) | `Accepted` | 5-setting Global/Agent matrix + unified hardened `memory_recall` funnel |
| `ADR-0014` | [Hide vs 30-Day Soft Forget vs 12-Target Hard Forget & Signed Tombstones](ADR-0014-soft-forget-hard-forget-and-signed-tombstones.md) | `Accepted` | 3 governance forget tiers + `memory_tombstones` + `user_direct` guard |
| `ADR-0015` | [Sole-Writer ChangeSetValidator, Untrusted Capsule Boundary & Admin Reconcile](ADR-0015-validated-changeset-and-untrusted-capsule-security.md) | `Accepted` | Sole-writer validator, Verified Restore HMAC, Admin `/reconcile` separation |
| `ADR-0016` | [Multimodal Document Ingestion, Capability-Grant Boundary & Dual Tombstones](ADR-0016-multimodal-document-ingestion-and-grant-boundary.md) | `Accepted` | Grant-scoped file/folder ingest, NDJSON 1.0 capabilities, Migration `006`, dual tombstones |
| `ADR-0017` | [Chat Code Sandbox Side Pane & Zero-Idle-RAM Execution Budget](ADR-0017-chat-code-sandbox-and-memory-budget.md) | `Accepted` | Lazy right-side code runner in `ChatView`, subFrame-isolated HTML preview, ephemeral `python -I -B` runner |
| `ADR-0018` | [Agent Vision (YOLO Detection, Segmentation, Pose) & Single-Residency ONNX Memory Budget](ADR-0018-agent-vision-yolo-onnx-memory-budget.md) | `Accepted` | Python sidecar `onnxruntime` YOLO engine, single-active-model residency, 0 MB idle camera/RAM budget, isolated from Chat |
| `ADR-0019` | [Removal of Model Quota/Token Limits and Introduction of Resource Saver Mode](ADR-0019-model-manager-resource-saver.md) | `Accepted` | Retires `user_model_quotas` / token-limit alerts; introduces deterministic Cloud+Local Resource Saver (`Migration 012`) |
| `ADR-0020` | [Solaris Standalone Tool Library Domain Separation](ADR-0020-solaris-tool-library-domain-separation.md) | `Accepted` | Decouples `F-013` Solaris Tool Catalog, Config, Grants & Test Runner from legacy `ToolExecutor` (`F-008`) |
| `ADR-0021` | [Authorized Agent-F13 Solaris Bridge and Memory & Knowledge Toolset](ADR-0021-agent-f13-bridge-and-memory-tools.md) | `Accepted` | Adds `agent_solaris_tool_bindings` (`Migration 016`), server-side `AgentSolarisBridgeService`, and 5 `AutonomousMemoryEngine` tools while preserving `ADR-0020` |
| `ADR-0022` | [Operational Hardening — Vitest Split, ACCE Lazy Loading, Neural Memory Optimization, and Sidecar Packaging](ADR-0022-operational-hardening-acce-memory-sidecar-packaging.md) | `Accepted` | Vitest 4 `node`/`jsdom` projects, pnpm 12 CI lockfile sync, ACCE single-pass metadata-first lazy loading, Neural Memory Migration `018` indexes & hop-scoped BFS, dynamic sidecar capability matrix, and hardened Windows packaging |
| `ADR-0023` | [Hierarchical Tree Routing with Cross-Branch Synapse Hydration and Auto-Split Memory Branches](ADR-0023-hierarchical-tree-and-cross-branch-synapse-memory.md) | `Accepted` | Migration `019` materialized topic tree, 3-level Beam Tree-IDF routing, lazy-hydrated cross-branch synapse BFS, background auto-split (>64 claims), and $O(N)$ 3D Observatory `"tree"` partition mode |
