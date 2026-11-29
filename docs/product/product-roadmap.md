---
id: PROD-ROADMAP
title: Product & Architecture Roadmap
domain: product
status: approved
owner: product-manager
last_verified: 2026-11-29
---

# Roadmap

1. **v0.2.0 — Desktop Consolidation (Completed)**: Unified Electron `apps/desktop` dual-window architecture (`Workspace` + `Avatar Stage`), SQLite WAL, `safeStorage`.
2. **v0.3.0 — Companion Domains & Security Remediation (Completed)**: Removed static fallback key, moved Gemini keys to headers, wired rollback stores & bounded tools.
3. **v0.4.0 — Modular Control Plane & Python AI Sidecar (Completed)**: Decomposed `server.ts`, added SSE streaming, request cancellation, native structured tools, `services/ai-runtime` NDJSON v1.0, and hybrid memory retrieval.
4. **v0.5.0 — Neural Memory Graph & Engineering Governance (Completed — Current RC)**: Delivered SQLite Migration `004` (`memory_neurons`, `memory_synapses`, provenance, versions, embeddings, transactional outbox), conversational extraction, hybrid lexical+vector+2-hop graph retrieval, prompt-injection-guarded `MemoryCapsule`, interactive SVG `NeuralGraphCanvas`, recovery/security suites, and measured hardware benchmarks (`P00`–`P05`).
5. **v0.6.0 — Future Extensions (Planned)**: Optional local ONNX neural embedding model pack, voice TTS/STT companion pipeline, and optional Rust PyO3 compute acceleration.
