---
id: PROD-VISION
title: Product Vision
domain: product
status: verified
owner: product-manager
related_diagrams:
  - D-SYS-001
last_verified: 2026-11-29
---

# Product Vision

YourCustomWaifu is a privacy-first, desktop-native Personal AI Companion combining a distraction-free conversational **Workspace** (including floating/notched edge menubar mode) with an independent transparent **Avatar Stage** displaying user-selected `.vrm` characters above everyday desktop applications.

- **Control Plane Authority**: Local SQLite persistence (`vrm.db`) and OS `safeStorage` credential protection remain strictly local on the user's machine.
- **Modular AI Runtime**: Streaming multi-provider LLM inference, structured tool calling, hybrid memory ranking, and future local/multimodal inference execute in an isolated Python `asyncio` sidecar (`services/ai-runtime`).
