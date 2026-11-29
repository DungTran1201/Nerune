---
id: FEAT-009
title: "F09 — Local Files and Attachments"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F09 — Local Files and Attachments

## 1. Functional Scope & Purpose
F09 governs local asset import, specifically 3D VRM avatar files, asset path verification, and ArrayBuffer transfers across Electron IPC boundaries to the rendering engine.

## 2. Current Implementation
- **File Dialog:** `main/index.ts:1087` invokes `dialog.showOpenDialog` filtered to `*.vrm`.
- **Buffer Transfer:** `main/index.ts:1131` (`STAGE_LOAD_VRM_BUFFER`) validates file paths against path traversal attacks, reads binary file buffers via `fs.readFile`, and passes them to the renderer as `ArrayBuffer`.
- **Sample Downloader:** `main/sample-vrm.ts` downloads and caches `AvatarSample_B.vrm` locally for first-run or guest mode preview.

## 3. Requirements & Acceptance Criteria
- AC-01: File selection must restrict file dialog extensions to `.vrm`.
- AC-02: Buffer loading must validate file paths and reject non-existent or inaccessible files cleanly.
- AC-03: Binary buffers must be verified and parsed without corrupting active avatar memory.

## Traceability & Cross-References

- **Feature ID**: `F-009` — **Local VRM & Multimodal File Ingestion**

### Related Diagrams
- **`D-DATA-003`** (Local Persistence Ownership & Config Flow) — [`diagrams/data/D-DATA-003-persistence-flow.md`](../../../diagrams/data/D-DATA-003-persistence-flow.md)
- **`D-DES-003`** (Electron Startup & IPC ContextBridge Handshake) — [`diagrams/desktop/D-DES-003-ipc-communication.md`](../../../diagrams/desktop/D-DES-003-ipc-communication.md)

### Related Documents
- **`FEAT-006`** (F06 — Chat and Conversation Manager) — [`docs/features/F06-chat-conversation/SPEC.md`](../F06-chat-conversation/SPEC.md)
- **`FEAT-010`** (F10 — Avatar Settings and Stage) — [`docs/features/F10-avatar-stage/SPEC.md`](../F10-avatar-stage/SPEC.md)
- **`SEC-DESKTOP-RUNTIME`** (Electron Desktop Security Baseline) — [`docs/security/desktop-runtime-security.md`](../../security/desktop-runtime-security.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/sample-vrm.ts`](../../../apps/desktop/electron/main/sample-vrm.ts)
- **Code**: [`apps/desktop/electron/main/index.ts`](../../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/src/workspace/chat/attachment-processor.ts`](../../../apps/desktop/src/workspace/chat/attachment-processor.ts)
- **Code**: [`apps/desktop/src/vrm/vrm-loader.ts`](../../../apps/desktop/src/vrm/vrm-loader.ts)
- **Test**: [`apps/desktop/tests/vrm-parsing.spec.ts`](../../../apps/desktop/tests/vrm-parsing.spec.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../../apps/desktop/tests/conversation-manager.spec.ts)
