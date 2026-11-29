---
id: AI-AGENTS
title: Agent Orchestration & Prompt Composition
domain: ai
status: verified
owner: ai-engineer
last_verified: 2026-11-29
---

# Agent Orchestration

- **Context Preparation (TypeScript)**: `ContextComposerService` loads active agent, prioritized enabled rules, agent-bound skills, candidate memories, and sanitized tool definitions (instructing models to invoke tools only when genuinely needed rather than on simple greetings).
- **LangChain Message & Model Layer (`orchestration/context.py`, `orchestration/langchain_adapter.py`)**: Converts YCW history/attachments into typed LangChain messages (`SystemMessage`, `HumanMessage`, `AIMessage`, `ToolMessage`) while preserving Gemini `thoughtSignature` metadata, and executes streaming/non-streaming completions via `YcwProviderChatModel(BaseChatModel)` with `tenacity` transient-fault retry.
- **LangGraph StateGraph Loop (`AgentRunner` in `orchestration/agent_runner.py`)**: Compiled 4-node graph (`prepare_context -> call_model -> execute_tools / finalize`) that ranks memories via `MemoryRetriever`, streams deltas over NDJSON `chat_delta`, mediates structured tool calls cleanly via `ToolBridge`, pauses cleanly when `confirmation_required`, and bounds tool turns (`maxToolTurns = 4`).
