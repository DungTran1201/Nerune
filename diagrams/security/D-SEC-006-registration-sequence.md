---
id: D-SEC-006
title: User Registration Flow (No Email Verification Gate)
domain: security
type: sequence
status: verified
owner: auth-security-reviewer
related_docs:
  - docs/security/identity-and-account-management/04-authentication-session-architecture.md
related_features:
  - F01-ACCOUNT
last_verified: 2026-12-16
---

# User Registration Flow (No Email Verification Gate)

## Purpose
Immediate Electron desktop registration activation without email verification gates, backed by local `node:sqlite` (`vrm.db`), `scryptSync` password hashing, `safeStorage` token sealing, and default companion seeding (`Aiko`).

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as Desktop User
    participant Renderer as Sandboxed Renderer (Vue 3)
    participant Preload as Preload Bridge (desktopAPI)
    participant Main as Electron Main Process
    participant SafeStore as OS Vault (safeStorage)
    participant ControlPlane as Control Plane HTTP & RateLimiter
    participant AuthService as AuthService & scrypt
    participant DB as SQLite WAL (vrm.db)

    Note over User,Renderer: Registration Flow: STRICTLY NO EMAIL VERIFICATION GATE
    User->>Renderer: Enter email, password (15-128 chars), displayName
    Renderer->>Preload: window.desktopAPI.auth.register(credentials)
    Preload->>Main: ipcRenderer.invoke("app:auth-register", credentials)

    Main->>Main: validateIpcSender() & validate email/password bounds
    Main->>ControlPlane: POST http://127.0.0.1:port/api/v1/auth/desktop-register

    ControlPlane->>ControlPlane: Check IP subnet rate limit (Max 10 / hour)
    alt Rate Limit Exceeded
        ControlPlane-->>Main: HTTP 429 Too Many Requests (Retry-After)
        Main-->>Preload: Error response
        Preload-->>Renderer: Error response
        Renderer-->>User: Display rate limit alert
    else Allowed
        ControlPlane->>AuthService: desktopRegister(email, password, displayName, deviceName)
        AuthService->>DB: SELECT id FROM users WHERE email = ?
        alt Email Already Registered
            AuthService->>AuthService: Dummy scryptSync() hash (equalize timing)
            AuthService-->>ControlPlane: Error email_already_registered
            ControlPlane-->>Main: HTTP 409 Conflict
            Main-->>Preload: Error response
            Preload-->>Renderer: Error response
            Renderer-->>User: Display generic registration error
        else Email Available
            AuthService->>AuthService: scryptSync(password, 16B salt, N=16384, r=8, p=1)
            AuthService->>DB: BEGIN TX -> INSERT users (status='active') & user_profiles -> COMMIT
            Note over AuthService: CRITICAL: ZERO verification email or token generated
            AuthService->>DB: CompanionRepository.seedDefaultCompanionData(userId) (Aiko)
            AuthService->>AuthService: Generate 256-bit CSPRNG token & HMAC-SHA256 CSRF token
            AuthService->>DB: INSERT sessions (SHA-256 token_hash, client_type='desktop')
            AuthService-->>ControlPlane: Return { accessToken, refreshToken, csrfToken, user }
            ControlPlane-->>Main: HTTP 201 Created (X-CSRF-Token)
            Main->>SafeStore: safeStorage.encryptString(refreshToken)
            SafeStore-->>Main: Encrypted buffer (DPAPI / Keychain)
            Main->>Main: Persist userData/session.enc
            Main-->>Preload: Return { user, sessionToken, csrfToken }
            Preload-->>Renderer: Return authenticated session
            Renderer->>Renderer: Update useAppStore() & navigate to Workspace
        end
    end
```

## Components
- Reflects the implemented Electron Desktop registration flow in [`auth-service.ts`](../../apps/desktop/electron/server/auth-service.ts), [`auth.routes.ts`](../../apps/desktop/electron/server/routes/auth.routes.ts), and [`main/index.ts`](../../apps/desktop/electron/main/index.ts).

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
