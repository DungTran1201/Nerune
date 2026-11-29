---
id: QA-BENCHMARK-PLAN
title: "AI Runtime Test Plan & Performance Evaluation"
domain: quality
owner: qa-engineer
status: verified
last_updated: 2026-11-29
---

# AI Runtime Test Plan & Performance Evaluation

## 1. Automated Test Pyramid
1. **TypeScript Unit & Contract Tests (`apps/desktop/tests/`)**:
   - `ai-runtime-contracts.spec.ts`: JSON Schema validation (`schemas/ai-runtime/*.schema.json`), tool identifier sanitization, JSON Schema conversion, recursive secret redaction.
   - `chat-streaming-tools.spec.ts`: SSE streaming (`/api/v1/chat/stream`), structured tool calling without Markdown regex, confirmation pause/resume (`confirmedToolCallIds`), explicit request cancellation (`/api/v1/chat/cancel`), concurrency backpressure (`503 runtime_overloaded`), and `/api/v1/runtime/health`.
   - Regression suites: all 28 baseline Vitest suites (`auth`, `crypto`, `companion-*`, `tool-executor`, `provider-*`, `server-startup`, `stage-*`, `vrm-*`).
2. **Python Standalone Tests (`services/ai-runtime/tests/`)**:
   - `test_protocol_and_redaction.py`: NDJSON envelope defaults, key/token redaction, strict `stderr` log isolation.
   - `test_provider_adapters_and_streaming.py`: Async `httpx.MockTransport` SSE streaming + structured tool call delta accumulation for Gemini, OpenAI, and Anthropic.
   - `test_agent_tool_calling_and_memory.py`: `MemoryRetriever` hybrid scoring/compression + `AgentRunner` multi-turn tool loop + `confirmation_required` pause.
   - `test_runtime_lifecycle_and_concurrency.py`: Bounded semaphore queue backpressure, per-request cancellation, and fault isolation.
   - `test_ndjson_e2e_process.py`: Real Windows binary pipe OS subprocess test (`--health-check`, `handshake`, `health_check`, `memory_rank_request`, clean `shutdown` exit `0`).
3. **Cross-Runtime Node <-> Python E2E (`apps/desktop/tests/python-sidecar-integration.spec.ts`)**:
   - Spawns real `PythonSidecarGateway` from Node Control Plane against a local HTTP OpenAI-compatible SSE server: verifies health, provider test, streamed SSE + structured tool execution, `requiresConfirmation` security block, concurrent cancellation, and automatic recovery after `SIGKILL` crash.
4. **Electron Runtime Smoke Checks**: `pnpm test:smoke` & `pnpm test:guest`.

## 2. Measured Performance Benchmark (`services/ai-runtime/scripts/benchmark_sidecar.py`)
Executed directly on **Windows 10 Pro (`19045`), Python `3.12.9` (`numpy` backend), max concurrency = `16`**:

| Metric | Measured Result | Conditions |
|---|---:|---|
| Sidecar Cold Start (`spawn` -> `handshake_ack`) | **669.48 ms** | One-time startup per desktop session (warmed async in background) |
| Sequential Roundtrip Avg (`memory_rank_request`, 25 candidates, N=100) | **1.85 ms** | Full NDJSON serialize -> Pydantic v2 validate -> hybrid cosine score -> NDJSON parse |
| Sequential P50 / P95 / P99 Latency | **1.811 / 1.988 / 2.348 ms** | Same-machine binary pipe NDJSON (`stdout`) |
| Pipelined Concurrent Burst Throughput (N=120) | **608.6 req/s** | `asyncio.Semaphore(16)` multiplexing over single persistent sidecar |
| Concurrent Burst P50 / P95 / P99 Latency | **98.793 / 185.236 / 192.718 ms** | Queue wait under 120 simultaneous burst frames behind semaphore(16) |
| Sidecar RSS Memory Footprint | **50.61 MB** | Idle/post-burst `psutil` measurement |

> Note: Remote LLM network latency depends on external provider APIs and user internet; local benchmarks measure IPC, orchestration, memory ranking, and framing overhead accurately without fabricated live-provider latency claims.

## 3. Manual Desktop Verification Checklist
- [ ] Configure a real Gemini/OpenAI/Anthropic key in AI Keys, run connection test in Connections, and verify streamed token display + Stop cancellation in Chat.
- [ ] Enable `requiresConfirmation` on a tool in Tools tab, trigger a chat tool call, and verify the **Allow** banner gates execution until clicked.
- [ ] Trigger `avatar_expression` while Avatar Stage window is open and verify VRM expression updates cleanly while Workspace and Stage remain independent.
