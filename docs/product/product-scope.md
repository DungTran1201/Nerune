---
id: PROD-SCOPE
title: Product Scope Boundaries
domain: product
status: verified
owner: product-manager
last_verified: 2026-11-29
---

# Product Scope

## In Scope
- Desktop Workspace & Menubar/Notch navigation, Chatspace (text-focused), Agents, Skills, Rules, Tools (`ToolExecutor` permission/confirmation boundary), Memory Vault, Provider Connections & AI Keys, Avatar Settings, Settings/Diagnostics, Account Auth/Sessions.
- Independent transparent VRM Avatar Stage (`alwaysOnTop`, `clickThrough`, `Ctrl+Shift+A` / `Ctrl+Shift+M`, System Tray, 30Hz cursor LookAt, autonomic blinking).
- Independent Python `asyncio` AI Runtime sidecar (`services/ai-runtime`) over versioned NDJSON `v1.0`.

## Out of Scope
- Web SPA / browser hosting targets (`@vrm/web` removed in v0.2.0).
- Software engineering IDE features (Git UI, embedded terminal, code editor, project management boards).
- Inline anime banners or portraits inside the Chatspace timeline.
- Direct SQLite, Electron API, or unmediated host tool execution from Python.
