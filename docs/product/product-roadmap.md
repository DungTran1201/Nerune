---
id: PROD-ROADMAP
title: Product & Architecture Roadmap
domain: product
status: approved
owner: product-manager
last_verified: 2026-12-16
---

# Roadmap

1. **v0.2.0 — Desktop Consolidation (Completed)**: Unified Electron `apps/desktop` dual-window architecture (`Workspace` + `Avatar Stage`), SQLite WAL, `safeStorage`.
2. **v0.3.0 — Companion Domains & Security Remediation (Completed)**: Removed static fallback key, moved Gemini keys to headers, wired rollback stores & bounded tools.
3. **v0.4.0 — Modular Control Plane & Python AI Sidecar (Completed)**: Decomposed `server.ts`, added SSE streaming, request cancellation, native structured tools, `services/ai-runtime` NDJSON v1.0, and hybrid memory retrieval.
4. **v0.5.0 — Autonomous Memory & Observatory (Completed)**: Delivered SQLite Migrations `004`–`007`, Autonomous Memory Engine (`memory_claims`, FTS5, 2-hop graph BFS, 12-target Hard Forget, document ingestion), and 3D Observatory UI.
5. **v1.0.0 — Nerune Desktop Release (Completed)**: Delivered Model Manager (Cloud + Local GGUF & Safetensors + Resource Saver), Agent Vision (YOLO ONNX), SOLARIS 3D Tool Library (`F13`) + Agent Galaxy, ACCE (`P00`–`P07`) + Context Management (`017`), and self-contained Windows packaging.
6. **v1.0.x — Operational Hardening (`ADR-0022`, Completed)**: Vitest 4 `node`/`jsdom` test projects, pnpm 12 CI lockfile sync, ACCE single-pass metadata-first lazy loading, Neural Memory Migration `018` indexes & hop-scoped BFS (`-53%` retrieval latency), dynamic sidecar capability matrix, and hardened Windows packaging.
7. **v1.1.0 — Future Extensions (Planned)**: Windows Authenticode code signing in release CI, optional local ONNX neural embedding model pack, voice TTS/STT companion pipeline, and optional Rust PyO3 compute acceleration.
