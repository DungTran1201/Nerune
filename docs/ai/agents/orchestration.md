---
id: AI-AGENTS
title: Agent Orchestration & Prompt Composition
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Agent Orchestration

- **Context Preparation (TypeScript)**: `ContextComposerService` loads active agent, prioritized enabled rules, agent-bound skills, candidate memories, and sanitized tool definitions.
- **Multi-Turn Loop (Python `AgentRunner`)**: Ranks memories, composes deterministic prompt layers, streams tokens via `chat_delta`, mediates structured tool calls via `ToolBridge`, pauses cleanly when `confirmation_required`, and bounds tool turns (`maxToolTurns = 4`).
