---
id: ADR-0008
title: "ADR-0008: Single User Memory Graph & Attribution vs Visibility Decoupling"
domain: architecture
owner: principal-system-architect
status: accepted
last_updated: 2026-12-01
---

# ADR-0008: Single User Memory Graph & Attribution vs Visibility Decoupling

## Status
Accepted (2026-12-01) — Supersedes agent-partitioned scoping in [ADR-0005](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md)

## Context
Baseline `companion-repository.ts:774-777` and `memory/repositories.ts:178-186` filter memory queries using `(agent_id IS NULL OR agent_id = ?)`. Switching to a new Companion Agent or switching LLM providers hides knowledge previously taught by the user.

## Problem
How do we guarantee `ONE USER = ONE MEMORY GRAPH` across every Agent, Skill, Tool, and LLM provider while still respecting persona-specific boundaries and privacy?

## Options Considered
1. **Option A — Agent-Partitioned Graphs**: Breaks continuity when users create/delete companions or test new models.
2. **Option B — Flat Global Visibility Only**: Risks leaking persona-confined roleplay notes or hidden user secrets into unrelated agents.
3. **Option C — Single User Graph + Decoupled Attribution & Visibility Scope (Selected)**: Ownership belongs strictly to `user_id`; `learned_by_agent_id` records immutable provenance attribution (`ON DELETE SET NULL`), while `visibility_scope` controls recall eligibility (`user_global | agent_scoped | project_scoped | user_private`).

## Decision
1. Every memory row belongs exclusively to `user_id` (`BR-MEM-01`).
2. Deleting an `AgentProfile` sets `learned_by_agent_id = NULL` (`ON DELETE SET NULL`) and never deletes durable Claims (`BR-MEM-02`).
3. Durable personal facts, preferences, habits, goals, and constraints default to `visibility_scope = 'user_global'`.
4. Hide/Exclude sets `visibility_scope = 'user_private'`, excluding the Claim from all LLM prompts and `memory_recall`.

## Consequences
- Knowledge follows the user effortlessly across Gemini, OpenAI, Anthropic, and local models.
- Existing `agent_id` columns migrate into `learned_by_agent_id` + derived `visibility_scope` in Migration `005`.

## Compliance & Verification
- Verified by `AC-MEM-01` & `AC-MEM-09` (cross-agent continuity and agent deletion survival tests).
