---
id: SEC-CONTROLS
title: Implemented Security Controls
domain: security
status: verified
owner: application-security-reviewer
last_verified: 2026-11-29
---

# Implemented Security Controls

- **Password Hashing**: `scryptSync` (`N=16384, r=8, p=1`, 16-byte random salt, timing-safe comparison).
- **Session & CSRF Protection**: 256-bit CSPRNG tokens stored SHA-256 hashed in `sessions`, rotating desktop refresh tokens, sliding idle windows, `X-CSRF-Token` validation, `MemoryRateLimiter`.
- **Credential Vault**: 256-bit random master key encrypted by `safeStorage.encryptStringAsync`, per-secret 12-byte GCM nonces.
- **Sidecar Isolation**: NDJSON over pipes (no listening TCP port), ephemeral key injection, zero Python key persistence.
