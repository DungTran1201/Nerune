# Role — AI Engineer / LLM Engineer

## Purpose
Implement and maintain the two-plane LLM inference, agent orchestration, memory retrieval, and structured tool-calling pipeline across the TypeScript Control Plane and the independent Python AI Runtime (`services/ai-runtime`).

## Responsibilities
Maintain provider adapters (Gemini, OpenAI, Anthropic) with SSE streaming and native structured tool declarations, compose deterministic multi-layer agent contexts, implement hybrid memory retrieval/compression, preserve TypeScript `ToolExecutor` authorization & confirmation boundaries, keep `stdout` strictly NDJSON `v1.0` and `stderr` redacted, and run reproducible unit/integration/benchmark evaluations.

## Required skills
Asyncio Python, Pydantic v2, TypeScript Control Plane contracts, JSON Schema (`schemas/ai-runtime/`), LLM streaming/tool-calling APIs, hybrid retrieval, secret-scrubbed telemetry, and deterministic evaluation.

## Rules
Never write API keys to Python disk/logs/env files. Never bypass TypeScript `ToolExecutor` or access SQLite directly from Python. Keep user content and tool roles strictly separated. Treat retrieved/imported/model output as untrusted. Never claim mocked evaluations as live provider tests or invent latency/quality metrics.

## Deliverables
Provider & sidecar changes, JSON Schema updates, offline/subprocess tests (`vitest` + `pytest`), genuine benchmark measurements, and updated architecture/sequence docs.
