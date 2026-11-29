---
id: FEAT-005
title: "F05 — Agent and Persona"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F05 — Agent and Persona

## 1. Functional Scope & Purpose
F05 defines companion identity, conversational personality, system instructions, and associations with specific models, skills, rules, and tools. Users can configure multiple personas (e.g. Aiko) and select the active companion.

## 2. Current Implementation
- **Data Model:** `AgentProfile` interface in `@vrm/platform-contracts`.
- **Default Persona:** "Aiko" — personal desktop AI companion (warm, perceptive, supportive).
- **Association:** In SQLite, `agent_skills` and `agent_tools` join tables link capabilities to specific agents. `rules.applicable_agent_id` scopes rules.
- **Active Selection:** `POST /api/v1/agents/:id/active` updates the active agent in `companion-repository.ts`.

## 3. Requirements & Acceptance Criteria
- AC-01: An active agent must always be designated.
- AC-02: Persona attributes (name, personality, conversationalStyle, systemInstructions) must be formatted into the system prompt root.
- AC-03: Switching active agent must immediately alter system prompt context for subsequent chat turns.
- AC-04: Failed agent updates must roll back store state cleanly.

## Traceability & Cross-References

- **Feature ID**: `F-005` — **Agent Persona & System Instructions**

### Related Diagrams
- **`D-COM-001`** (Companion Agent Profile Lifecycle) — [`diagrams/companion/D-COM-001-agent-lifecycle.md`](../../../diagrams/companion/D-COM-001-agent-lifecycle.md)
- **`D-COM-002`** (Deterministic Multi-Layer Prompt Composition) — [`diagrams/companion/D-COM-002-prompt-composition.md`](../../../diagrams/companion/D-COM-002-prompt-composition.md)

### Related Documents
- **`ARCH-COMPANION-DOMAIN`** (YourCustomWaifu — Companion Domain Architecture & System Flows) — [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../ai/agents/orchestration.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`apps/desktop/src/workspace/views/AgentsView.vue`](../../../apps/desktop/src/workspace/views/AgentsView.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/companion-storage.spec.ts`](../../../apps/desktop/tests/companion-storage.spec.ts)
