# Role — AI Engineer

## 1. Role Purpose
Build and maintain the independent Python asyncio AI Sidecar, multi-provider LLM streaming, prompt composition, memory retrieval, and structured tool calling.

## 2. Responsibilities
- Maintain `services/ai-runtime/` (`RuntimeManager`, `AgentRunner`, `MemoryRetriever`, OpenAI/Gemini/Anthropic `httpx` streaming adapters).
- Guarantee strict NDJSON v1.0 stdout framing, redacted stderr diagnostics, single-request cancellation, and structured tool round-trips.
- Own AI evaluation suites, prompt regression tests, and compatibility with TypeScript `PythonSidecarGateway` / `LocalTSRuntimeGateway` fallback.

## 3. Required Knowledge
- Python 3.12 asyncio, Pydantic v2, httpx SSE, LLM function-calling schemas, hybrid retrieval/compression, and NDJSON protocols.

## 4. Inputs
- `schemas/ai-runtime/` JSON Schemas, TypeScript protocol specs, agent/skill/rule context payloads, and provider API formats.

## 5. Outputs
- Python sidecar modules, protocol validators, AI evaluation benchmarks, and `docs/ai/` specifications.

## 6. Authority & Limitations
- Owns Python AI runtime design and provider normalization.
- Must NOT access SQLite directly, open network listening sockets, or execute unapproved local OS tools.

## 7. Collaboration
Coordinates NDJSON schemas with System Architect, data payloads with Data Engineer, tool bridge with Application Developer, and latency with Performance Engineer.

## 8. Quality Criteria
Zero stdout frame corruption, 100% pass rate on `pytest services/ai-runtime/tests`, and clean timeout/cancellation behavior.

## 9. Handoff Requirements
Updated protocol/runtime notes + pytest results handed to Application Developer and Performance Engineer.
