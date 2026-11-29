---
id: D-SEC-001
title: Desktop Security Trust Boundaries
domain: security
type: security
status: verified
owner: application-security-reviewer
related_docs:
  - docs/security/threat-model.md
  - docs/security/electron-security-baseline.md
related_features:
  - F01-ACCOUNT
  - F08-TOOLS
last_verified: 2026-11-29
---

# Desktop Security Trust Boundaries

## Purpose
Maps trust boundaries across Chromium renderers, Electron Main/Control Plane, Python AI sidecar, OS vaults, and external LLM APIs.

## Diagram

```mermaid
flowchart TB
    subgraph TB1["Boundary 1: Sandboxed Renderers (Untrusted UI Execution)"]
        WS["Workspace Vue UI (contextIsolation=true, no Node)"]
        ST["Avatar Stage (Three.js, no Node)"]
    end
    subgraph TB2["Boundary 2: Trusted Desktop Host & Control Plane (TS)"]
        IPC["IPC Validator (senderFrame allowlist)"]
        HTTP["Loopback Server (127.0.0.1, Bearer/Cookie+CSRF, RateLimit)"]
        Vault["crypto.ts + safeStorage AES-256-GCM Vault"]
        ToolGate["ToolExecutor (enabled, permissionLevel, confirmation)"]
    end
    subgraph TB3["Boundary 3: Isolated Compute Sidecar (Python)"]
        Py["ycw_runtime (No SQLite, No FS tools, ephemeral key in RAM)"]
    end
    subgraph TB4["Boundary 4: External LLM APIs"]
        LLM["Gemini / OpenAI / Anthropic (TLS + Header Auth)"]
    end

    WS -->|"Restricted desktopAPI"| IPC
    WS -->|"HTTPS/Loopback JSON+SSE"| HTTP
    HTTP --> Vault
    HTTP --> ToolGate
    HTTP <-->|"NDJSON v1.0 stdin/stdout"| Py
    Py -->|"TLS Header Key Only"| LLM
```

## Components
- Boundary 1->2: `validateIpcSender` + CSRF/Bearer authentication.
- Boundary 2->3: Python cannot bypass `ToolExecutor` or open desktop network ports.

## Traceability & Cross-References

### Related Features
- **`F-001`** (Account Security & Identity) — [`FEAT-001` | `docs/features/F01-account-security/SPEC.md`](../../docs/features/F01-account-security/SPEC.md)
- **`F-008`** (Tools Registry & Authorization Gate) — [`FEAT-008` | `docs/features/F08-tools-permissions/SPEC.md`](../../docs/features/F08-tools-permissions/SPEC.md)
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)

### Related Documents
- **`SEC-THREAT-MODEL`** (Desktop & AI Sidecar Threat Model) — [`docs/security/threat-model.md`](../../docs/security/threat-model.md)
- **`SEC-ELECTRON-BASELINE`** (Electron Security Baseline) — [`docs/security/electron-security-baseline.md`](../../docs/security/electron-security-baseline.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/security.ts`](../../apps/desktop/electron/main/security.ts)
- **Code**: [`apps/desktop/electron/server/services/url-context.service.ts`](../../apps/desktop/electron/server/services/url-context.service.ts)
- **Test**: [`apps/desktop/tests/security.spec.ts`](../../apps/desktop/tests/security.spec.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../apps/desktop/tests/conversation-manager.spec.ts)
