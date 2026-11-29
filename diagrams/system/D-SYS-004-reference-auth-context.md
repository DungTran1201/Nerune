---
id: D-SYS-004
title: Reference Auth System Context (Historical)
domain: system
type: context
status: historical
owner: auth-security-reviewer
related_docs:
  - docs/security/identity-and-account-management/04-authentication-session-architecture.md
related_features:
  - F01-ACCOUNT
last_verified: 2026-11-29
---

# Reference Auth System Context (Historical)

## Purpose
Historical system context before Desktop-Only consolidation (`ADR-0001`/`0002` baseline).

## Diagram

```mermaid
graph TB
    subgraph Clients ["Client Applications"]
        WebClient["Web Browser Client<br/>(Vue 3 SPA)"]
        DesktopClient["Electron Desktop Shell<br/>(Cross-Platform)"]
    end

    subgraph Perimeter ["Edge & Security Perimeter"]
        WAF["Edge Reverse Proxy / WAF<br/>- Cloudflare / Envoy<br/>- TLS 1.3 Termination<br/>- Edge Rate Limiting"]
    end

    subgraph CoreBackend ["Core Identity & Application Infrastructure"]
        IdentityAPI["Identity & Auth Backend Service<br/>- Authentication & Session Authority<br/>- Password Engine (Argon2id)<br/>- CSRF & Rate Limiting Engine"]
        RedisStore[("Redis Distributed Store<br/>- Sliding Session Cache<br/>- Rate Limit Windows<br/>- Progressive Delays")]
        PostgresDB[("PostgreSQL Relational DB<br/>- users & user_profiles<br/>- persistent sessions<br/>- password_reset_tokens<br/>- user_secrets_vault")]
    end

    subgraph ExternalServices ["External Infrastructure & Cloud Providers"]
        CloudKMS["Cloud Key Management Service (KMS)<br/>- Master Key for Envelope Encryption<br/>- Hardware Security Module (HSM)"]
        MailProvider["Transactional Email Provider<br/>- Password Reset Dispatch ONLY<br/>- Strictly No Verification Emails"]
    end

    WebClient -->|"HTTPS / Cookie (SameSite=Lax) + X-CSRF-Token"| WAF
    DesktopClient -->|"HTTPS / Bearer Access Token"| WAF
    WAF -->|"Internal TLS / Forwarded Headers"| IdentityAPI

    IdentityAPI -->|"Session Validation & Rate Check (< 5ms)"| RedisStore
    IdentityAPI -->|"Persistent Credential & Profile Data"| PostgresDB
    IdentityAPI -->|"DEK Generation & Unwrapping"| CloudKMS
    IdentityAPI -->|"Dispatch 15-Minute Reset Links"| MailProvider
```

## Components
- Migrated from legacy `security/identity-and-account-management/system-context.mmd` as `historical` specification.

## Related Documents
- [`docs/security/identity-and-account-management/04-authentication-session-architecture.md`](../../docs/security/identity-and-account-management/04-authentication-session-architecture.md)
