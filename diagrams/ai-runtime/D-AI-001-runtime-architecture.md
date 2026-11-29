---
id: D-AI-001
title: Hybrid TypeScript-Python AI Runtime Architecture
domain: ai-runtime
type: architecture
status: verified
owner: ai-engineer
related_docs:
  - docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md
  - docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md
related_features:
  - F02-PROVIDERS
  - F06-CHAT
  - F07-MEMORY
  - F08-TOOLS
last_verified: 2026-11-29
---

# Hybrid TypeScript-Python AI Runtime Architecture

## Purpose
Illustrates two-plane control separation between Node/TypeScript authority and the stateless Python asyncio AI sidecar.

## Diagram

```mermaid
flowchart LR
  subgraph Client["Workspace UI"]
    UI["Vue ChatView + store.ts"]
  end

  subgraph NodeTS["TypeScript Control Plane"]
    HTTP["HTTP Routes + Auth + RateLimit"]
    DB["node:sqlite + SafeStorage Vault"]
    TOOLE["ToolExecutor (Policy & Confirmation)"]
    SUP["PythonSidecarGateway (NDJSON Client)"]
  end

  subgraph PythonPY["Python AI Sidecar (asyncio)"]
    DISP["RuntimeManager (Semaphore + Cancel)"]
    MEM["MemoryRetriever (Hybrid + Budget)"]
    AGENT["AgentRunner (Structured Tools)"]
    LLM["Gemini / OpenAI / Anthropic SSE"]
  end

  UI -- "POST /api/v1/chat/stream" --> HTTP
  HTTP --> DB
  HTTP --> SUP
  SUP -- "stdin: chat_request" --> DISP
  DISP --> AGENT
  AGENT --> MEM
  AGENT --> LLM
  AGENT -- "stdout: tool_call_request" --> SUP
  SUP --> TOOLE
  TOOLE -- "stdin: tool_call_result" --> AGENT
  AGENT -- "stdout: chat_delta / chat_complete" --> SUP
  SUP -- "SSE events" --> UI
```

## Components
- PythonSidecarGateway: Manages process spawn, handshake, NDJSON multiplexing, and crash restart.
- RuntimeManager: Enforces bounded asyncio Semaphore concurrency and request isolation.

## Related Documents
- [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md)
- [`docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md`](../../docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md)
