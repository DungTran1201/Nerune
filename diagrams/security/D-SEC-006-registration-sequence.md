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
last_verified: 2026-11-29
---

# User Registration Flow (No Email Verification Gate)

## Purpose
Immediate registration activation without email verification gates.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Web or Desktop)
    participant Client as Client Application
    participant Gateway as API Gateway / Rate Limiter
    participant AuthService as Identity & Auth Service
    participant PasswordEngine as Argon2id Engine
    participant Database as PostgreSQL Database
    participant Redis as Redis Session Store

    Note over User,Client: Registration Flow: STRICTLY NO EMAIL VERIFICATION GATE
    User->>Client: Enters email and password (min 15 chars)
    Client->>Client: Client-side validation (regex, length >= 15)<br/>Displays warning: "Email is self-asserted & unverified"
    Client->>Gateway: POST /api/v1/auth/register { email, password, displayName }
    
    Gateway->>Gateway: Check IP /24 rate limit (Max 5 / hour)
    alt Rate Limit Exceeded
        Gateway-->>Client: HTTP 429 Too Many Requests (Retry-After)
        Client-->>User: Display rate limit alert
    else Allowed
        Gateway->>AuthService: Forward registration payload
        AuthService->>Database: Query existing user by normalized email
        alt Email Already Registered
            AuthService->>PasswordEngine: Dummy Argon2id hash (Normalize timing)
            AuthService-->>Gateway: HTTP 409 Conflict (Generic error format)
            Gateway-->>Client: HTTP 409 Conflict ("Registration failed")
            Client-->>User: Display generic error message
        else Email Available
            AuthService->>PasswordEngine: Hash password (Argon2id: m=64MB, t=3, p=4)
            PasswordEngine-->>AuthService: Return password_hash
            AuthService->>Database: INSERT into users (email, password_hash, status='active')
            AuthService->>Database: INSERT into user_profiles (display_name, locale, timezone)
            
            Note over AuthService: CRITICAL: ZERO verification email or token generated
            
            AuthService->>AuthService: Generate 128-bit CSPRNG session token
            AuthService->>Database: INSERT into sessions (user_id, token_hash, client_type)
            AuthService->>Redis: Cache session token (TTL: 24h/7d)
            
            AuthService-->>Gateway: HTTP 201 Created (User Profile + Session Cookie / Tokens)
            Gateway-->>Client: HTTP 201 Created
            Client-->>User: Account active immediately; redirect to Dashboard
        end
    end
```

## Components
- Migrated from legacy `security/identity-and-account-management/registration-sequence.mmd` as `verified` specification.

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
