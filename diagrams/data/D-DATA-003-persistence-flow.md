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

## Traceability & Cross-References

### Related Features
- **`F-009`** (Local VRM & Multimodal File Ingestion) — [`FEAT-009` | `docs/features/F09-local-files/SPEC.md`](../../docs/features/F09-local-files/SPEC.md)
- **`F-011`** (Settings, Diagnostics & Runtime Health) — [`FEAT-011` | `docs/features/F11-settings-diagnostics/SPEC.md`](../../docs/features/F11-settings-diagnostics/SPEC.md)

### Related Documents
- **`DATA-ARCH`** (Local Data Architecture) — [`docs/data/data-architecture.md`](../../docs/data/data-architecture.md)
- **`FEAT-009`** (F09 — Local Files and Attachments) — [`docs/features/F09-local-files/SPEC.md`](../../docs/features/F09-local-files/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/server/database.ts`](../../apps/desktop/electron/server/database.ts)
- **Test**: [`apps/desktop/tests/companion-storage.spec.ts`](../../apps/desktop/tests/companion-storage.spec.ts)
