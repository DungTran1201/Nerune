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
last_verified: 2026-12-05
---

# Hybrid TypeScript-Python AI Runtime Architecture

## Purpose
Illustrates two-plane control separation between Node/TypeScript authority and the stateless Python asyncio AI sidecar (`LangGraph StateGraph` + `ChatGoogleGenerativeAI`).

## Diagram

```mermaid
flowchart LR
  subgraph Client["Workspace UI (Vue 3)"]
    UI["ChatView + Model Manager (ConnectionsView) + store.ts"]
  end

  subgraph NodeTS["TypeScript Control Plane"]
    HTTP["HTTP Routes + Auth (401/403) + RateLimit (429)"]
    URL["UrlContextService (SSRF Guard + Excerpt Fetch)"]
    HW["HardwareEvaluator + LocalModelManager (Qwen3 Gate)"]
    DB["node:sqlite WAL + SafeStorage Vault + Model Configs"]
    TOOLE["ToolExecutor (Policy & Confirmation)"]
    SUP["PythonSidecarGateway (NDJSON 16MB Pipe + Stderr Color Passthrough)"]
  end

  subgraph PythonPY["Python AI Sidecar (asyncio + LangGraph)"]
    DISP["RuntimeManager (Semaphore, 503 Overload, Timeout 504, Cancel 499)"]
    CODEC["langchain_codec.py (Null-Safe toolCalls/attachments & Multimodal Blocks)"]
    MEM["MemoryRetriever (Hybrid BoW + Char Budget)"]
    AGENT["AgentRunner (LangGraph StateGraph: prepare -> call_model -> tools -> finalize)"]
    GEM["GeminiProviderAdapter (ChatGoogleGenerativeAI + thoughtSignature, 0 Fallback)"]
    OTH["OpenAI / Anthropic / Local Qwen3 Adapters"]
  end

  UI -- "POST /api/v1/chat/stream | /api/v1/models/*" --> HTTP
  HTTP --> URL
  HTTP --> HW
  HTTP --> DB
  HTTP --> SUP
  SUP -- "stdin: chat_request (with per-model params & fallback)" --> DISP
  DISP --> AGENT
  AGENT --> CODEC
  AGENT --> MEM
  AGENT --> GEM
  AGENT --> OTH
  AGENT -- "stdout: tool_call_request" --> SUP
  SUP --> TOOLE
  TOOLE -- "stdin: tool_call_result" --> AGENT
  AGENT -- "stdout: chat_delta / chat_complete / error (400/401/429/499/500->502/504)" --> SUP
  SUP -- "SSE events (delta / tool_confirmation_required / done / error)" --> UI
```

## Components
- `PythonSidecarGateway`: Manages process spawn, handshake, 16 MB NDJSON multiplexing, direct colorized stderr passthrough, and crash restart (`503 runtime_crashed`).
- `RuntimeManager`: Enforces bounded asyncio `Semaphore`, validation (`400`), timeout (`504`), cancellation (`499`), and exception isolation (`500 internal_error` -> `502`).
- `AgentRunner`: Compiled 4-node **LangGraph `StateGraph`** delegating tool safety strictly to TypeScript `ToolExecutor`.
- `GeminiProviderAdapter`: Standardized on official `langchain-google-genai` (`ChatGoogleGenerativeAI`), zero stale `2.5/2.0` model fallbacks.

## Traceability & Cross-References

### Related Features
- **`F-002`** (AI Provider Connections & Key Vault) — [`FEAT-002` | `docs/features/F02-provider-connections/SPEC.md`](../../docs/features/F02-provider-connections/SPEC.md)
- **`F-003`** (Model Catalog & Chat Switcher) — [`FEAT-003` | `docs/features/F03-model-catalog/SPEC.md`](../../docs/features/F03-model-catalog/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)

### Related Documents
- **`ARCH-AI-RUNTIME`** (Target AI Runtime Architecture) — [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md)
- **`ARCH-COMP-DEPLOY`** (Component & Deployment Architecture) — [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)
- **`ADR-0004`** (ADR-0004: Hybrid TypeScript Control Plane and Python AI Sidecar Runtime) — [`docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md`](../../docs/architecture/decisions/ADR-0004-hybrid-ts-python-ai-runtime.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/server.ts`](../../apps/desktop/electron/server/server.ts)
- **Code**: [`apps/desktop/electron/server/runtime/python-sidecar-gateway.ts`](../../apps/desktop/electron/server/runtime/python-sidecar-gateway.ts)
- **Code**: [`apps/desktop/electron/server/runtime/local-ts-runtime-gateway.ts`](../../apps/desktop/electron/server/runtime/local-ts-runtime-gateway.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/runtime/manager.py`](../../services/ai-runtime/src/ycw_runtime/runtime/manager.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/protocol/langchain_codec.py`](../../services/ai-runtime/src/ycw_runtime/protocol/langchain_codec.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py`](../../services/ai-runtime/src/ycw_runtime/orchestration/agent_runner.py)
- **Code**: [`services/ai-runtime/src/ycw_runtime/providers/gemini.py`](../../services/ai-runtime/src/ycw_runtime/providers/gemini.py)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../apps/desktop/tests/python-sidecar-integration.spec.ts)
- **Test**: [`services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py`](../../services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py)
