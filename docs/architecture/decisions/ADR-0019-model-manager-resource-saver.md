---
id: ADR-0019
title: "ADR-0019: Removal of Model Quota/Token Limits and Introduction of Resource Saver Mode"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-12-08
---

# ADR-0019: Removal of Model Quota/Token Limits and Introduction of Resource Saver Mode

## Status
Accepted (2026-12-08) — Extends [`FEAT-002`](../../features/F02-provider-connections/SPEC.md), [`FEAT-003`](../../features/F03-model-catalog/SPEC.md), and [`ADR-0004`](ADR-0004-hybrid-ts-python-ai-runtime.md).

## Context
Previously, Model Manager (`ConnectionsView.vue` / `ModelUsageDashboard.vue` / `ModelUsageService`) maintained user-configured daily/monthly token limits, daily request limits, warning threshold alerts (`user_model_quotas`, `PUT/DELETE /api/v1/models/quotas`), and quota cooldown rules. In practice:
1. Artificial client-side quota rules added configuration friction and duplicated provider-side rate-limit handling (`429` automatic local fallback).
2. Users needed proactive **resource efficiency** across both **Cloud token consumption** (history trimming, memory item budgeting, output/context clamping, attachment compaction) and **Local desktop RAM/CPU usage** (idle GGUF model unloading and thread/context bounding in `LocalProviderAdapter`).

## Decision
1. **Retire Model Quota & Token Limit Guardrails**:
   - Remove `PUT /api/v1/models/quotas` and `DELETE /api/v1/models/quotas`, `ModelQuotaLimitConfig`, `QuotaAlertItem`, `sanitizeQuotaThresholds`, and the quota configuration drawer / alert banner UI.
   - Preserve non-blocking usage telemetry (`model_usage_logs`, bar/donut analytics, per-request log) and `429` automatic fallback to ready local Qwen3 models.
   - Apply additive SQLite **Migration `012_resource_saver_mode`** to drop `user_model_quotas` while preserving `model_usage_logs` and `user_model_preferences`.
2. **Introduce Table-Driven Resource Saver (`ResourceSaverService`)**:
   - Store `resourceSaver` policy in `user_model_preferences.resource_saver_json` with 3 profiles (`off`, `balanced`, `aggressive`) and explicit bounded parameters (`maxHistoryTurns`, `maxOutputTokensCap`, `maxContextLengthCap`, `maxMemoryItems`, `localIdleUnloadSeconds`, `maxLocalThreads`, `compactAttachments`).
   - `ResourceSaverService.optimizeChatContext()` runs deterministically in the TypeScript Control Plane prior to provider dispatch, recording `resource_saver_mode` and `saved_tokens_est` in `model_usage_logs`.
3. **Real Local Runtime Memory Reclamation & Live Telemetry (`services/ai-runtime`, `LocalResourceMonitorService`)**:
   - `LocalProviderAdapter` tracks per-model last-used timestamps, clamps `n_threads` via `maxLocalThreads`, and sweeps/unloads idle GGUF `Llama` instances (`gc.collect()`) when `localIdleUnloadSeconds > 0`, plus exposes an explicit `POST /api/v1/models/resource-saver/unload-local` endpoint and `local_unload_model` NDJSON command.
   - `LocalResourceMonitorService` (`GET /api/v1/models/local/telemetry`) reports live host RAM, Control Plane & Sidecar RSS, GPU/VRAM utilization, model disk storage, and resident `loadedLocalModels` to `LocalModelResourceDashboard.vue`.

## Consequences
- Zero artificial client-side quota blocks; users retain full visibility into real-time token usage and measurable resource savings (`totalTokensSaved`, `turnsTrimmedCount`, `requestsOptimized`, `localModelsUnloaded`, `estimatedRamSavedMb`).
- Desktop RAM held by local GGUF models is reclaimed automatically after inactivity or on demand.

## Verification
- `apps/desktop/tests/model-usage-dashboard.spec.ts`
- `apps/desktop/tests/model-manager.spec.ts`
- `services/ai-runtime/tests/test_local_provider_and_protocol.py`
