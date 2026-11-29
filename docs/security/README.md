---
id: SEC-INDEX
title: Security Documentation Index
domain: security
status: approved
owner: application-security-reviewer
last_verified: 2026-11-29
---

# Security Documentation (`docs/security/`)

- [`electron-security-baseline.md`](electron-security-baseline.md): Electron contextIsolation, sandbox, CSP, navigation & IPC allowlists.
- [`desktop-runtime-security.md`](desktop-runtime-security.md): Runtime security controls across Main, Preload, and Embedded Control Plane.
- [`threat-model.md`](threat-model.md): Desktop + AI Sidecar STRIDE summary linking to [`identity-and-account-management/`](identity-and-account-management/README.md).
- [`security-controls.md`](security-controls.md): Credential vault, rate limiting, header-only provider auth, and tool gating.
- **Related Diagrams**: [`D-SEC-001`](../../diagrams/security/D-SEC-001-trust-boundaries.md), [`D-SEC-002`](../../diagrams/security/D-SEC-002-secret-vault-lifecycle.md), [`D-SEC-003`](../../diagrams/security/D-SEC-003-tool-authorization.md)
