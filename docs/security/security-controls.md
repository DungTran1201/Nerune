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
- **Embedded Control Plane Port Verification**: `embedded-server.ts` validates an ephemeral `instanceId` on `/api/v1/health` before reusing port `3000`, relocating to a dynamic `127.0.0.1` port (`listen(0)`) if another process occupies the port.
- **Python Code Sandbox Fail-Closed Gate (`P2-A`)**: `CodeSandboxService` (`python-sandbox-driver.ts`) distinguishes `os_sandbox` (Linux `bwrap` with `--ro-bind` + `--unshare-net`) from `unsandboxed_host_limits` (Windows / hosts without OS FS/network isolation). When `!osIsolated`, `mode="run"` is blocked (`403 os_sandbox_unavailable`) unless explicitly opted in (`allowUnsandboxedExecution: true`), while `mode="compile"` validates AST syntax without execution. HTML/SVG/JS previews run inside `<iframe sandbox="allow-scripts">` with opaque `null` origin and strict `SANDBOX_PREVIEW_CSP_HEADER` (`connect-src 'none'`).
