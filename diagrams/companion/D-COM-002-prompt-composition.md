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
  - docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md
related_features:
  - F04-SKILLS-RULES
  - F05-AGENT
  - F07-MEMORY
  - F08-TOOLS
last_verified: 2026-12-09
---

# Deterministic Multi-Layer Prompt Composition

## Purpose
Shows exact deterministic layering executed in `ContextComposerService.composeSystemPrompt` (used both at chat runtime and via `POST /api/v1/agents/prompt-preview`) and Python `compose_system_prompt`.

## Diagram

```mermaid
flowchart TD
    L1["1. Agent Identity & Persona (name, personality, conversationalStyle)"] --> L2["2. Code Artifacts Output Directive (HTML/Python/Three.js ESM)"]
    L2 --> L3["3. Agent System Instructions"]
    L3 --> L4["4. Prioritized Enabled Rules (global + agent-scoped, ascending priority)"]
    L4 --> L5["5. Enabled Associated Skills"]
    L5 --> L6["6. Autonomous Memory Capsule (if retention enabled; omitted in stateless preview)"]
    L6 --> L7["7. Canonical Tool Awareness + Native JSON Schema Tool Declarations"]
    L7 --> L8["8. Sliding Conversation History (Last 12 Messages in Chat Runtime)"]
```

## Components
- `ContextComposerService`: Extracts rules, skills, tools, and candidate memories per `userId`, and exposes `previewSystemPrompt` for exact F05 Instructions tab preview parity.
- `MemoryRetriever`: Ranks candidate memories and enforces `maxChars` prompt budget.

## Traceability & Cross-References

### Related Features
- **`F-004`** (Skills & Prioritized Rules) — [`FEAT-004` | `docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`F-005`** (Agent Profile & Persona Management) — [`FEAT-005` | `docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- **`F-007`** (Memory Vault & Hybrid Retrieval) — [`FEAT-007` | `docs/features/F07-memory/SPEC.md`](../../docs/features/F07-memory/SPEC.md)

### Related Documents
- **`AI-AGENTS`** (Agent Orchestration & Prompt Composition) — [`docs/ai/agents/orchestration.md`](../../docs/ai/agents/orchestration.md)
- **`ADR-0020`** ([`ADR-0020`](../../docs/architecture/decisions/ADR-0020-agent-profile-library-and-conversation-model-override.md))
- **`FEAT-004`** (F04 — Skills and Rules) — [`docs/features/F04-skills-rules/SPEC.md`](../../docs/features/F04-skills-rules/SPEC.md)
- **`FEAT-005`** (F05 — Agent Profile & Persona Management) — [`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/services/context-composer.service.ts`](../../apps/desktop/electron/server/services/context-composer.service.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/context.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/context.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Test**: [`apps/desktop/tests/ai-evaluation-suite.spec.ts`](../../apps/desktop/tests/ai-evaluation-suite.spec.ts)
- **Test**: [`apps/desktop/tests/agent-profile-ui.spec.ts`](../../apps/desktop/tests/agent-profile-ui.spec.ts)
