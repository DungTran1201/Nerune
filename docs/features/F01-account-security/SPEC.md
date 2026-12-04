---
id: FEAT-001
title: "F01 — Account and Security"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F01 — Account and Security

## 1. Functional Scope & Purpose
F01 provides user registration, local authentication, session lifecycle, brute-force rate limiting, two-role account/profile management, password recovery flows, and session isolation. In the desktop architecture, authentication guards access to the personal companion, private memory vaults, and provider API keys:
- **Role 1 — Personal Profile (`ProfileView.vue`)**: Manages non-sensitive personal attributes (`displayName`, `nickname`, `avatarUrl`, `dateOfBirth`, `pronouns`, `bio`, `location`, `website`, `locale`, `timezone`) via `PATCH /api/v1/users/me`.
- **Role 2 — Account & Security (`SecurityView.vue`, `ForgotPasswordView.vue`, `ResetPasswordView.vue`)**: Manages sensitive credentials (`email`, `phoneNumber`, `password`), step-up password verification, password reuse prevention, 5-attempt account lockout, single-use Recovery Keys (`scrypt`-hashed), session revocation, and security audit trail (`audit_logs`).

## 2. Current Implementation
- **Password & Recovery Key Hashing:** `apps/desktop/electron/server/crypto.ts` using `scryptSync` with unique 16-byte random salt, $N=16384, r=8, p=1$, 64MB memory hard.
- **Session Tokens:** Cryptographically secure 32-byte hex tokens, indexed in SQLite via SHA-256 hash (`hashToken`).
- **Brute Force Protection & Lockout:** Sliding-window rate limiter in `rate-limiter.ts` plus 5-attempt account lockout (`lockout_until` for 15 minutes) in `auth-service.ts`.
- **Two-Role Profile & Credential Separation:** Migration `008_user_profile_and_account_security` extends `user_profiles` (Role 1) and `users` / `password_reset_tokens` (Role 2). Sensitive endpoints (`/users/me/change-email`, `/users/me/phone`, `/users/me/change-password`, `/users/me/recovery-key`) enforce current-password verification.
- **IPC & Session Restoration:** `AUTH_LOGIN`, `AUTH_REGISTER`, and `AUTH_GET_STORED_SESSION` handlers in `main/index.ts`. Stored session refresh tokens are persisted in `userData/session.enc` protected via Electron `safeStorage`.

## 3. Requirements & Acceptance Criteria
- AC-01: Passwords must be validated (min 15 characters, max 128) and hashed using memory-hard scrypt.
- AC-02: Plaintext passwords must never be logged or stored.
- AC-03: Stored desktop sessions must be encrypted using OS-backed `safeStorage` (DPAPI/Keychain).
- AC-04: Session tokens sent in HTTP requests must be accompanied by anti-CSRF tokens.
- AC-05: Account deletion must cascade and completely purge user profiles, memories, chat messages, skills, rules, and encrypted secrets.

## 4. Security & Privacy Boundaries
- Trust boundary: Renderer process has no direct database access; requests pass through typed IPC or local HTTP loopback with token validation.
- Multi-user isolation: All companion data queries filter strictly by `user_id = ?`.

## 5. Verification & Test Traceability
- Unit tests: `apps/desktop/tests/auth.spec.ts` (19 passing tests covering password hashing, lockout, session revocation).
- Component tests: `apps/desktop/tests/auth-ui.spec.ts` (6 passing tests).
- E2E tests: `apps/desktop/tests/companion-e2e-flow.spec.ts` (full registration -> chat -> account deletion cascade).

## Traceability & Cross-References

- **Feature ID**: `F-001` — **Account Security & Identity**

### Related Diagrams
- **`D-SEC-005`** (Electron Desktop Login Sequence) — [`diagrams/security/D-SEC-005-electron-login-sequence.md`](../../../diagrams/security/D-SEC-005-electron-login-sequence.md)
- **`D-SEC-006`** (User Registration Flow (No Email Verification Gate)) — [`diagrams/security/D-SEC-006-registration-sequence.md`](../../../diagrams/security/D-SEC-006-registration-sequence.md)
- **`D-SEC-007`** (Session Lifecycle State Machine) — [`diagrams/security/D-SEC-007-session-lifecycle-state.md`](../../../diagrams/security/D-SEC-007-session-lifecycle-state.md)
- **`D-SEC-004`** (API Rate Limiting Flow) — [`diagrams/security/D-SEC-004-rate-limit-flow.md`](../../../diagrams/security/D-SEC-004-rate-limit-flow.md)

### Related Documents
- **`FEAT-001-AUTH`** (Authentication & Account Integration) — [`docs/features/F01-account-security/AUTH-INTEGRATION.md`](AUTH-INTEGRATION.md)
- **`ADR-0003`** (ADR-0003: Bifurcated Session and CSRF Defense Architecture) — [`docs/architecture/decisions/ADR-0003-session-and-csrf.md`](../../architecture/decisions/ADR-0003-session-and-csrf.md)
- **`SEC-CONTROLS`** (Implemented Security Controls) — [`docs/security/security-controls.md`](../../security/security-controls.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/auth-service.ts`](../../../apps/desktop/electron/server/auth-service.ts)
- **Code**: [`apps/desktop/electron/server/crypto.ts`](../../../apps/desktop/electron/server/crypto.ts)
- **Code**: [`apps/desktop/electron/server/rate-limiter.ts`](../../../apps/desktop/electron/server/rate-limiter.ts)
- **Code**: [`apps/desktop/electron/server/routes/auth.routes.ts`](../../../apps/desktop/electron/server/routes/auth.routes.ts)
- **Code**: [`apps/desktop/src/workspace/auth/AuthEnvironment.vue`](../../../apps/desktop/src/workspace/auth/AuthEnvironment.vue)
- **Test**: [`apps/desktop/tests/auth.spec.ts`](../../../apps/desktop/tests/auth.spec.ts)
- **Test**: [`apps/desktop/tests/auth-ui.spec.ts`](../../../apps/desktop/tests/auth-ui.spec.ts)
- **Test**: [`apps/desktop/tests/crypto-security.spec.ts`](../../../apps/desktop/tests/crypto-security.spec.ts)
