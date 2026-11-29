---
id: D-COM-002
title: Deterministic Multi-Layer Prompt Composition
domain: companion
type: flowchart
status: verified
owner: ai-engineer
related_docs:
  - docs/features/F05-agent-persona/SPEC.md
  - docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md
related_features:
  - F04-SKILLS-RULES
  - F05-AGENT
  - F07-MEMORY
  - F08-TOOLS
last_verified: 2026-11-29
---

# Deterministic Multi-Layer Prompt Composition

## Purpose
Shows exact deterministic layering executed in `ContextComposerService` and Python `compose_system_prompt`.

## Diagram

```mermaid
flowchart TD
    L1["1. Agent Identity & Persona (name, personality, conversationalStyle)"] --> L2["2. Agent System Instructions"]
    L2 --> L3["3. Prioritized Enabled Rules (global + agent-scoped, ascending priority)"]
    L3 --> L4["4. Enabled Associated Skills"]
    L4 --> L5["5. Ranked & Budget-Compressed Local Memories (if retention enabled)"]
    L5 --> L6["6. Canonical Tool Awareness + Native JSON Schema Tool Declarations"]
    L6 --> L7["7. Sliding Conversation History (Last 12 Messages)"]
```

## Components
- ContextComposerService: Extracts rules, skills, tools, and candidate memories per userId.
- MemoryRetriever: Ranks candidate memories and enforces `maxChars` prompt budget.

## Traceability & Cross-References

### Related Features
- **`F-004`** (Skills & Prioritized Rules) — [`FEAT-004` | `docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`F-005`** (Agent Persona & System Instructions) — [`FEAT-005` | `docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- **`F-007`** (Memory Vault & Hybrid Retrieval) — [`FEAT-007` | `docs/features/F07-memory/SPEC.md`](../../docs/features/F07-memory/SPEC.md)

### Related Documents
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../docs/ai/agents/orchestration.md)
- **`FEAT-004`** (F04 — Skills and Rules) — [`docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`FEAT-005`** (F05 — Agent and Persona) — [`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/context.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/context.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Test**: [`apps/desktop/tests/ai-evaluation-suite.spec.ts`](../../apps/desktop/tests/ai-evaluation-suite.spec.ts)
