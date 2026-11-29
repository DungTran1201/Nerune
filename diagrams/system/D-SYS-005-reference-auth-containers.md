---
id: D-SYS-005
title: Reference Auth Container Architecture (Historical)
domain: system
type: container
status: historical
owner: auth-security-reviewer
related_docs:
  - docs/security/identity-and-account-management/04-authentication-session-architecture.md
related_features:
  - F01-ACCOUNT
last_verified: 2026-11-29
---

# Reference Auth Container Architecture (Historical)

## Purpose
Historical reference container architecture prior to embedded desktop + Python sidecar architecture.

## Diagram

```mermaid
graph TB
    subgraph ClientContainer ["Client Devices & Runtimes"]
        subgraph BrowserBox ["Web Browser Environment"]
            WebSPA["Vue 3 Single-Page App<br/>- Memory-Only CSRF Token<br/>- Zero LocalStorage Tokens"]
        end

        subgraph DesktopBox ["Desktop Operating System"]
            ElectronRenderer["Sandboxed Renderer (Vue 3)<br/>contextIsolation: true"]
            PreloadBridge["Preload Script<br/>contextBridge.exposeInMainWorld"]
            ElectronMain["Electron Main Process<br/>Node.js Runtime + HTTPS Client"]
            SafeStorage["OS Credential Vault (safeStorage)<br/>Windows DPAPI / macOS Keychain"]

            ElectronRenderer -->|"Typed IPC Call"| PreloadBridge
            PreloadBridge -->|"IPC Channel Allowlist"| ElectronMain
            ElectronMain <-->|"Encrypt / Decrypt Refresh Token"| SafeStorage
        end
    end

    subgraph EdgeContainer ["Edge / Gateway"]
        Gateway["API Gateway / Reverse Proxy<br/>- Nginx / Cloudflare / Envoy<br/>- Request Validation & TLS"]
    end

    subgraph ServiceContainer ["Identity Service Container"]
        AuthRouter["REST API Router (/api/v1)"]
        AuthMiddleware["Security & Auth Middleware<br/>- Rate Limiter<br/>- CSRF Validator<br/>- Session Resolver"]
        AuthService["Auth & Account Core Service<br/>- Argon2id Password Engine<br/>- Token Authority"]
        VaultService["Secrets Vault Service<br/>- Envelope Encryption (AES-GCM)"]

        AuthRouter --> AuthMiddleware
        AuthMiddleware --> AuthService
        AuthRouter --> VaultService
    end

    subgraph PersistenceContainer ["Persistence Layer"]
        RedisCluster[("Redis Cluster<br/>Session Cache & Sliding Limiters")]
        PostgresPrimary[("PostgreSQL Database<br/>Acid Transaction Store")]
    end

    WebSPA -->|"HTTPS + HttpOnly Cookie"| Gateway
    ElectronMain -->|"HTTPS + Bearer Token"| Gateway
    Gateway -->|"Reverse Proxy"| AuthRouter
    AuthMiddleware <-->|"Read/Write Session"| RedisCluster
    AuthService <-->|"Read/Write User & Session"| PostgresPrimary
    VaultService <-->|"Store Encrypted Secrets"| PostgresPrimary
```

## Components
- Migrated from legacy `security/identity-and-account-management/container-architecture.mmd` as `historical` specification.

## Traceability & Cross-References

### Related Features
- **`F-001`** (Account Security & Identity) — [`FEAT-001` | `docs/features/F01-account-security/SPEC.md`](../../docs/features/F01-account-security/SPEC.md)
- **`F-006`** (Chat, Conversation Manager & Multimodal Runtime) — [`FEAT-006` | `docs/features/F06-chat-conversation/SPEC.md`](../../docs/features/F06-chat-conversation/SPEC.md)
- **`F-010`** (Independent VRM Avatar Stage & Menubar Notch) — [`FEAT-010` | `docs/features/F10-avatar-stage/SPEC.md`](../../docs/features/F10-avatar-stage/SPEC.md)

### Related Documents
- **`ARCH-COMP-DEPLOY`** (Component & Deployment Architecture) — [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)
- **`ARCH-AI-RUNTIME`** (Target AI Runtime Architecture) — [`docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md`](../../docs/architecture/system/AI-RUNTIME-ARCHITECTURE.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/main/index.ts`](../../apps/desktop/electron/main/index.ts)
- **Code**: [`apps/desktop/electron/server/server.ts`](../../apps/desktop/electron/server/server.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/main.py`](../../services/ai-runtime/src/ycw_runtime/main.py)
- **Test**: [`apps/desktop/tests/server-startup.spec.ts`](../../apps/desktop/tests/server-startup.spec.ts)
- **Test**: [`apps/desktop/tests/python-sidecar-integration.spec.ts`](../../apps/desktop/tests/python-sidecar-integration.spec.ts)
