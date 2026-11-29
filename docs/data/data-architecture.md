---
id: DATA-ARCH
title: Local Data Architecture
domain: data
status: verified
owner: data-engineer
last_verified: 2026-11-29
---

# Local Data Architecture

1. **Primary Database (`vrm.db`)**: Managed by `node:sqlite` (`DatabaseSync`, `PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;`) in `apps/desktop/electron/server/database.ts`.
2. **OS Encrypted Credentials**: `userData/kms-master.enc` (256-bit AES master key) and `userData/session.enc` (desktop refresh token), encrypted via Electron async `safeStorage`.
3. **Desktop Window & Stage Config**: `userData/waifu-stage-config.json` storing validated window bounds, dock mode, theme, and selected VRM path.
4. **Stateless AI Sidecar**: `services/ai-runtime` stores zero persistent databases or caches on disk.
