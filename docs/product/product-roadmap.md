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
4. **v0.5.0 — Repository Governance & Future Extensions (Current + Upcoming)**: Normalized docs/Markdown diagrams/agent workflows/CI gates (`P01`–`P05`), ONNX embedding upgrade, multimodal vision/audio, and optional Rust PyO3 `ycw_native` compute core (`crates/waifu-core/`).
