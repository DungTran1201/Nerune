---
id: D-SEC-005
title: Electron Desktop Login Sequence
domain: security
type: sequence
status: verified
owner: auth-security-reviewer
related_docs:
  - docs/security/identity-and-account-management/04-authentication-session-architecture.md
related_features:
  - F01-ACCOUNT
last_verified: 2026-11-29
---

# Electron Desktop Login Sequence

## Purpose
IPC login flow wrapping desktop refresh tokens with Electron `safeStorage`.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Desktop User
    participant Renderer as Sandboxed Renderer (Vue 3)
    participant Preload as Preload Script (desktopAPI)
    participant Main as Electron Main Process (Node.js)
    participant SafeStore as OS Credential Vault (safeStorage)
    participant Gateway as API Gateway / Backend

    User->>Renderer: Enters email and password in desktop view
    Renderer->>Preload: window.desktopAPI.auth.login(credentials)
    Preload->>Preload: Validate payload schema (Zero Node APIs exposed)
    Preload->>Main: ipcRenderer.invoke('app:auth-login', credentials)
    
    Main->>Main: Verify senderFrame & origin
    Main->>Gateway: HTTPS POST /api/v1/auth/desktop-login { email, password, deviceName }
    
    alt Credentials Invalid
        Gateway-->>Main: HTTP 401 Unauthorized ("Invalid email or password")
        Main-->>Preload: Error response
        Preload-->>Renderer: Error response
        Renderer-->>User: Display generic failure message
    else Authentication Successful
        Gateway-->>Main: HTTP 200 OK { accessToken (15m), refreshToken (90d), user }
        
        Main->>Main: Retain accessToken in memory only
        Main->>SafeStore: safeStorage.encryptString(refreshToken)
        SafeStore-->>Main: Return encryptedBuffer (DPAPI / Keychain)
        Main->>Main: Write encryptedBuffer to %APPDATA%/vrm-desktop/session.enc (mode 0600)
        
        Main-->>Preload: Return user profile (Omitting raw refreshToken)
        Preload-->>Renderer: Return user profile
        Renderer->>Renderer: Update authenticated state in @vrm/app-core store
        Renderer-->>User: Navigate to Desktop Main View
    end
```

## Components
- Migrated from legacy `security/identity-and-account-management/electron-login-sequence.mmd` as `verified` specification.

## Traceability & Cross-References

### Related Features
- **`F-001`** (Account Security & Identity) — [`FEAT-001` | `docs/features/F01-account-security/SPEC.md`](../../docs/features/F01-account-security/SPEC.md)

### Related Documents
- **`SEC-IAM-INDEX`** (Authentication & Account Management Architecture Index) — [`docs/security/identity-and-account-management/README.md`](../../docs/security/identity-and-account-management/README.md)
- **`FEAT-001`** (F01 — Account and Security) — [`docs/features/F01-account-security/SPEC.md`](../../docs/features/F01-account-security/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/auth-service.ts`](../../apps/desktop/electron/server/auth-service.ts)
- **Code**: [`apps/desktop/electron/server/rate-limiter.ts`](../../apps/desktop/electron/server/rate-limiter.ts)
- **Code**: [`apps/desktop/electron/server/routes/auth.routes.ts`](../../apps/desktop/electron/server/routes/auth.routes.ts)
- **Test**: [`apps/desktop/tests/auth.spec.ts`](../../apps/desktop/tests/auth.spec.ts)
- **Test**: [`apps/desktop/tests/auth-ui.spec.ts`](../../apps/desktop/tests/auth-ui.spec.ts)
