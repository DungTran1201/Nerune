---
id: FEAT-004
title: "F04 — Skills and Rules"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F04 — Skills and Rules

## 1. Functional Scope & Purpose
F04 enables customization of companion behavior through modular Skills (capabilities, routines, workflows) and Rules (behavioral constraints, priority ordering). Enabled skills and rules are dynamically synthesized into the AI model's system prompt.

## 2. Current Implementation & Confirmed Defect Status
- **Persistence:** SQLite tables `skills`, `agent_skills`, and `rules` in `companion-repository.ts`.
- **System Prompt Composition:** In `server.ts:684-702`, enabled rules are sorted by priority and formatted under `Operational Rules to obey:`. Enabled skills linked to the active agent are formatted under `Active Skills:`.
- **Defect P1 (Remediated):** Formerly, Vue store functions (`addSkill`, `updateSkill`, `deleteSkill`, `addRule`, `updateRule`, `deleteRule`) performed optimistic updates with empty catch blocks. Remediated with snapshot-based state rollback on network or server error and explicit error message propagation.

## 3. Requirements & Acceptance Criteria
- AC-01: Skills and Rules must support full CRUD operations.
- AC-02: Only enabled skills and rules matching the active agent (or scoped globally) must be included in LLM context.
- AC-03: Rule priority ordering must be respected deterministically in prompt assembly.
- AC-04: Failed write operations must roll back optimistic UI mutations and notify the user.

## Traceability & Cross-References

- **Feature ID**: `F-004` — **Skills & Prioritized Rules**

### Related Diagrams
- **`D-COM-002`** (Deterministic Multi-Layer Prompt Composition) — [`diagrams/companion/D-COM-002-prompt-composition.md`](../../../diagrams/companion/D-COM-002-prompt-composition.md)
- **`D-COM-004`** (Workspace Store Optimistic Mutation & Rollback) — [`diagrams/companion/D-COM-004-store-state-rollback.md`](../../../diagrams/companion/D-COM-004-store-state-rollback.md)

### Related Documents
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../ai/agents/orchestration.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/companion.routes.ts`](../../../apps/desktop/electron/server/routes/companion.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/context.py`](../../../services/ai-runtime/src/ycw_runtime/orchestration/context.py)
- **Code**: [`apps/desktop/src/workspace/views/SkillsView.vue`](../../../apps/desktop/src/workspace/views/SkillsView.vue)
- **Code**: [`apps/desktop/src/workspace/views/RulesView.vue`](../../../apps/desktop/src/workspace/views/RulesView.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/store-rollback.spec.ts`](../../../apps/desktop/tests/store-rollback.spec.ts)
