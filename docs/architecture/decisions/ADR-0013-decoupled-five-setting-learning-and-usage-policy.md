---
id: ADR-0013
title: "ADR-0013: Decoupled 5-Setting Learning & Usage Matrix and Hardened memory_recall"
domain: security
owner: security-engineer
status: accepted
last_updated: 2026-12-01
---

# ADR-0013: Decoupled 5-Setting Learning & Usage Matrix and Hardened memory_recall

## Status
Accepted (2026-12-01) — Replaces single `behaviorPreferences.memoryRetention` flag

## Context
Baseline `context-composer.service.ts:122-123` and `chat.routes.ts:326` share a single boolean (`memoryRetention`). Worse, `tool-executor.ts:183-207` (`memory_recall`) queries legacy `companionRepo.listMemories` directly without checking `memoryRetention`, privacy classification, or capsule sanitization.

## Problem
How do users independently control *recalling existing memories* vs *learning new memories* globally and per agent, while plugging tool-based policy bypasses?

## Options Considered
1. **Option A — Per-Agent Single Toggle**: Cannot implement "Use existing memories, learn nothing new" (`UC-MEM-06`) or global `sensitiveMemoryPolicy`.
2. **Option B — 5-Setting Profile/Policy Matrix + Unified Hardened Recall Funnel (Selected)**.

## Decision
1. Persist dedicated tables `user_memory_profiles` (`global_learning_enabled`, `global_memory_usage_enabled`, `sensitive_memory_policy`) and `agent_memory_policies` (`memory_context_enabled`, `memory_learning_enabled`).
2. Enforce deterministic boolean conjunction (`BR-MEM-05`): global `false` cannot be overridden by agent `true`.
3. Rewire `ToolExecutor.memory_recall` exclusively through `HybridRetrievalService` + `MemoryContextCompiler` (`BR-MEM-06`, `BR-MEM-09`), deleting legacy direct reads on `memories`.
4. Migrate legacy `memoryRetention === false` cleanly -> `{ memoryContextEnabled: false, memoryLearningEnabled: false }`.

## Consequences
- Eliminates `GAP-04` and `GAP-05` (`tool-executor.ts` bypass).
- Unlocks strict incognito / recall-only workflows cleanly.

## Compliance & Verification
- Verified by `AC-MEM-08` and `AC-MEM-15`.
