---
id: D-DATA-003
title: Local Persistence Ownership & Config Flow
domain: data
type: dataflow
status: verified
owner: data-engineer
related_docs:
  - docs/data/data-architecture.md
related_features:
  - F01-ACCOUNT
  - F10-STAGE
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Local Persistence Ownership & Config Flow

## Purpose
Distinguishes data persisted in SQLite (`vrm.db`), Electron encrypted binaries (`session.enc`, `kms-master.enc`), and Stage desktop preferences (`waifu-stage-config.json`).

## Diagram

```mermaid
flowchart TB
    AppData["OS userData Directory"]
    SessionEnc["session.enc (safeStorage encrypted refreshToken)"]
    MasterEnc["kms-master.enc (safeStorage encrypted 256-bit AES key)"]
    StageJson["waifu-stage-config.json (Bounds, VRM path, Theme, Dock)"]
    VrmDb[("vrm.db (SQLite WAL: Users, Sessions, AES-GCM Secrets, Companion Data)")]

    ElectronMain["Electron Main Process"] --> SessionEnc
    ElectronMain --> StageJson
    CryptoTS["crypto.ts"] --> MasterEnc
    ServerTS["Auth & Companion Repositories"] --> VrmDb
```

## Components
- `session.enc` & `kms-master.enc`: Protected by OS `safeStorage` async DPAPI/Keychain.
- `waifu-stage-config.json`: Stores validated bounds, avatar path, theme, and menubar dock state.

## Related Documents
- [`docs/data/data-architecture.md`](../../docs/data/data-architecture.md)
