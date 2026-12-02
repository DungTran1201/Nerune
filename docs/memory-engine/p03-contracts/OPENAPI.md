---
id: MEM-P03-OPENAPI
title: "P03 OpenAPI Specification Guide — Local-First Observatory & Governance Endpoints"
domain: architecture
owner: backend-engineer
status: accepted
last_updated: 2026-12-02
---

# P03 OpenAPI 3.1 Contract Summary (`memory-observatory-api.yaml`)

Full machine-readable specification: [`memory-observatory-api.yaml`](../../../schemas/openapi/memory-observatory-api.yaml).

## 1. Endpoint Inventory & Legacy Freeze Map

| Method & Path | Category | Privilege / Auth | Purpose |
|---|---|---|---|
| `GET /api/v1/memory/overview` | Observatory (Area 1) | Authenticated User (`userId`) | Graph counts, `storageMode: local_sqlite_wal`, active Working Memory count, User Profile & Agent Policies. |
| `PATCH /api/v1/memory/policies/global` | Policy Matrix (Area 1) | Authenticated User + CSRF | Updates `globalLearningEnabled`, `globalMemoryUsageEnabled`, `sensitiveMemoryPolicy`. |
| `PATCH /api/v1/memory/policies/agents/{agentId}` | Policy Matrix (Area 1) | Authenticated User + CSRF | Updates `memoryContextEnabled`, `memoryLearningEnabled`, `defaultVisibilityScope`. |
| `GET /api/v1/memory/topics` | Explorer (Area 2) | Authenticated User | Lists normalized Topics & active Claims (filter by `trustState`, `visibilityScope`, `query`). |
| `GET /api/v1/memory/claims/{claimId}` | Inspector (Area 3) | Authenticated Owner | Returns full Claim details (`privacyClassification` included), Evidence list, and `memory_claim_versions` timeline. |
| `GET /api/v1/memory/learning-log` | Activity (Area 4) | Authenticated User | Lists recent `memory_learning_events`, skipped noise stats, and active `working_memory_entries`. |
| `GET /api/v1/memory/graph` | Graph Canvas (Area 5) | Authenticated User | Read-only Topic/Claim nodes and Synapse projection for Observatory graph canvas. |
| `GET /api/v1/memory/trash` | Trash Center (Area 6) | Authenticated User | Lists `soft_forgotten` claims with `purgeAfterAt` countdowns. |
| `POST /api/v1/memory/claims/{claimId}/feedback` | Governance | Authenticated Owner + CSRF | Submits `corroborate` or `contest` feedback cleanly without direct text edits. |
| `PATCH /api/v1/memory/claims/{claimId}/visibility` | Governance | Authenticated Owner + CSRF | Toggles `user_private` (Hide/Exclude) vs active `visibilityScope`. |
| `POST /api/v1/memory/claims/{claimId}/forget` | Governance | Authenticated Owner + CSRF | Executes `soft` (30d grace) or `hard` (atomic local purge + hash tombstone). |
| `POST /api/v1/memory/claims/{claimId}/restore` | Governance | Authenticated Owner + CSRF | Restores `soft_forgotten` claim within grace window and queues FTS/vector rebuild. |
| `GET /api/v1/memory/export` | Backup | Authenticated Owner | Exports verified JSON archive with SHA-256 checksum (excludes forgotten secrets). |
| `POST /api/v1/memory/restore` | Backup | Authenticated Owner + CSRF | Verified restore: validates SHA-256 checksum & suppresses claims matching `memory_tombstones`. |
| `POST /api/v1/admin/memory/reconcile` | Maintenance | Admin / Maintenance Gate + Audit | Rebuilds local FTS5 & vector caches cleanly without mutating Claims or Tombstones. |
| `/api/v1/memories*` & `/api/v1/memory-graph/*` mutations | Deprecated (`AMEM-09` cutover) | Authenticated | Permanently frozen (`410 Gone`) once async learning & Observatory UI cutover completes. |
