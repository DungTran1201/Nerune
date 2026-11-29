---
id: AI-INDEX
title: AI Runtime & Orchestration Documentation
domain: ai
status: approved
owner: ai-engineer
last_verified: 2026-11-29
---

# AI Architecture & Sidecar Runtime (`docs/ai/`)

- `runtime/`: [`CHAT-STREAMING-TOOL-LIFECYCLE.md`](runtime/CHAT-STREAMING-TOOL-LIFECYCLE.md) (links to [`../architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../architecture/system/AI-RUNTIME-ARCHITECTURE.md) & [`../architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md))
- `providers/provider-adapters.md`: Gemini, OpenAI, Anthropic adapters (`httpx` async SSE + structured tools).
- `agents/orchestration.md`: Multi-turn `AgentRunner` + TypeScript `ContextComposerService`.
- `memory/hybrid-retrieval.md`: Stateless hybrid lexical + hashed-BoW cosine scoring & `maxChars` compression.
- `tools/tool-calling-boundary.md`: Bidirectional `tool_call_request` <-> TypeScript `ToolExecutor` authorization & confirmation.
- `evaluation/offline-evaluation.md`: Deterministic evaluation suites across Node & Python.
- **Related Diagrams**: [`D-AI-001`](../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md), [`D-AI-002`](../../diagrams/ai-runtime/D-AI-002-node-python-communication.md)
