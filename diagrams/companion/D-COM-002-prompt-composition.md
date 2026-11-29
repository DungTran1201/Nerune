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

## Related Documents
- [`docs/features/F05-agent-persona/SPEC.md`](../../docs/features/F05-agent-persona/SPEC.md)
- [`docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md`](../../docs/architecture/domains/COMPANION-DOMAIN-ARCHITECTURE.md)
