---
id: MEM-P03-OPENAPI
title: "P03 OpenAPI Specification Guide — Observatory & Governance Endpoints"
domain: architecture
owner: backend-engineer
status: draft
last_updated: 2026-12-01
---

# P03 OpenAPI 3.1 Contract Summary (`memory-observatory-api.yaml`)

Full machine-readable specification: [`memory-observatory-api.yaml`](../../../schemas/openapi/memory-observatory-api.yaml).

## 1. Endpoint Inventory & Legacy Freeze Map

| Method & Path | Category | Privilege / Auth | Purpose |
|---|---|---|---|
| `GET /api/v1/memory/overview` | Observatory (Area 1) | Authenticated User (`userId`) | Graph counts, sync status, active Working Memory count, User Profile & Agent Policies. |
| `PATCH /api/v1/memory/policies/global` | Policy Matrix (Area 1) | Authenticated User + CSRF | Updates `globalLearningEnabled`, `globalMemoryUsageEnabled`, `sensitiveMemoryPolicy`. |
| `PATCH /api/v1/memory/policies/agents/{agentId}` | Policy Matrix (Area 1) | Authenticated User + CSRF | Updates `memoryContextEnabled`, `memoryLearningEnabled`, `defaultVisibilityScope`. |
| `GET /api/v1/memory/topics` | Explorer (Area 2) | Authenticated User | Lists normalized Topics & active Claims (filter by `trustState`, `visibilityScope`, `query`). |
| `GET /api/v1/memory/claims/{claimId}` | Inspector (Area 3) | Authenticated Owner | Returns full Claim details, Evidence list, and `memory_claim_versions` timeline. |
| `GET /api/v1/memory/learning-log` | Activity (Area 4) | Authenticated User | Lists recent `memory_learning_events`, skipped noise stats, and active `working_memory_entries`. |
| `GET /api/v1/memory/graph` | Graph Canvas (Area 5) | Authenticated User | Read-only Topic/Claim nodes and Synapse projection for Observatory graph canvas. |
| `GET /api/v1/memory/trash` | Trash Center (Area 6) | Authenticated User | Lists `soft_forgotten` claims with `purgeAfterAt` countdown. |
| `POST /api/v1/memory/claims/{claimId}/feedback` | Nurturing Governance | Authenticated Owner + CSRF | Submits `corroborate` or `contest` feedback cleanly via `LearningEvent`. |
| `PATCH /api/v1/memory/claims/{claimId}/visibility` | Governance | Authenticated Owner + CSRF | Toggles `visibilityScope` (`user_private` [Hide] vs `user_global` / `agent_scoped`). |
| `POST /api/v1/memory/claims/{claimId}/forget` | Governance | Authenticated Owner + CSRF | Executes `mode: soft` (30d grace) or `mode: hard` (`confirmIrreversible: true`, 12-target + Tombstone). |
| `POST /api/v1/memory/claims/{claimId}/restore` | Governance | Authenticated Owner + CSRF | Restores `soft_forgotten` Claim within 30d window and re-queues FTS/vector index. |
| `POST /api/v1/memory/forget-all` | Governance Reset | Authenticated Owner + CSRF + Re-auth | User-wide Hard Forget vault purge across 12 targets + tombstones. |
| `GET /api/v1/memory/export` & `POST /api/v1/memory/restore` | Verified Backup | Authenticated User + HMAC Checksum | Exports signed bundle or restores verified backup excluding any tombstoned records. |
| `POST /api/v1/admin/memory/reconcile` | Admin Maintenance | Local Admin / Operator Role | Rebuilds FTS5 & vector caches cleanly with audit event. |
| **Frozen Legacy Routes** (`/memories*`, `/memory-graph/neurons*`, `/synapses*`) | **DEPRECATED / REMOVED** | Any | Return HTTP **`410 Gone`** with error code `MEM_DIRECT_CRUD_DISABLED`. |
