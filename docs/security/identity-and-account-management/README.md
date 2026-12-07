---
id: SEC-IAM-INDEX
title: "Authentication & Account Management Architecture Index"
domain: security
owner: technical-writer
status: verified
last_updated: 2026-11-29
---

# Authentication & Account Management Architecture Index

This directory houses the comprehensive architectural specifications, technical requirements, security controls, API definitions, data models, threat analyses, and operational runbooks for the **Authentication & Account Management** system across the Web client (`apps/web`) and Electron Desktop client (`apps/desktop`).

> [!IMPORTANT]
> **Definitive Product Invariant**: Email verification is **strictly eliminated** from user registration and login workflows. Accounts activate immediately upon registration without confirmation links, OTPs, or verification tokens. Emails are classified and displayed as unverified, self-asserted contact identifiers. Password reset via email is an independent recovery flow and does not enforce registration verification.

---

## 1. Documentation Suite Navigation

| Document                                                                                                                                                                                   | Title                              | Primary Focus                                                                                              | Status     |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- | :--------------------------------------------------------------------------------------------------------- | :--------- |
| [**`01-business-requirements.md`**](01-business-requirements.md)                             | Business Requirements & Scope      | Product goals, actors, user stories, no-verification risk analysis, identifier trade-offs.                 | `PROPOSED` |
| [**`02-srs-auth-account.md`**](02-srs-auth-account.md)                                       | Software Requirements (SRS)        | Traceable functional (FR), non-functional (NFR), and security (SEC) requirements with acceptance criteria. | `PROPOSED` |
| [**`03-user-flows-and-use-cases.md`**](03-user-flows-and-use-cases.md)                       | User Flows & Use Cases             | Happy paths, failure paths, progressive delays, password reset lifecycle, account deletion.                | `PROPOSED` |
| [**`04-authentication-session-architecture.md`**](04-authentication-session-architecture.md) | Session & Identity Architecture    | Shared identity, Web Cookie BFF vs Electron safeStorage, token rotation, CSRF defense.                     | `PROPOSED` |
| [**`05-account-data-model.md`**](05-account-data-model.md)                                   | Account Data Model & Schemas       | PostgreSQL DDL, ERD, indexes, TTL purge policies, PII classification matrix (Zero verification fields).    | `PROPOSED` |
| [**`06-api-contract.md`**](06-api-contract.md)                                               | REST API Contract Specification    | Endpoint catalogue, request/response models, generic error envelopes, rate limit headers.                  | `PROPOSED` |
| [**`auth-api.yaml`**](../../../schemas/openapi/auth-api.yaml)                                   | OpenAPI 3.1 Specification (SSOT)   | Canonical machine-readable API specification under `schemas/openapi/auth-api.yaml`.                        | `VERIFIED` |
| [**`07-security-controls.md`**](07-security-controls.md)                                     | Security Controls & Anti-Abuse     | Argon2id hashing, NIST password rules, multi-layer rate-limit matrix, envelope encryption.                 | `PROPOSED` |
| [**`08-threat-model.md`**](08-threat-model.md)                                               | Threat Model & Abuse Cases         | STRIDE threat matrix, trust boundaries, credential stuffing, email bombing, residual risks.                | `PROPOSED` |
| [**`09-test-plan.md`**](09-test-plan.md)                                                     | Quality Assurance & Test Plan      | Functional, negative, security, Electron hardening, parity, and accessibility test suites.                 | `PROPOSED` |
| [**`10-operations-and-incident-response.md`**](10-operations-and-incident-response.md)       | Operations & Incident Response     | Prometheus metrics, alert thresholds, dynamic rate-limit tuning, secret rotation playbooks.                | `PROPOSED` |
| [**`11-decisions-and-open-questions.md`**](11-decisions-and-open-questions.md)               | Decisions & Open Questions         | Formal ADR summaries, trade-off analyses, open questions for Product & Security owners.                    | `PROPOSED` |
| [**`12-references.md`**](12-references.md)                                                   | Normative & Informative References | Authoritative standards (NIST SP 800-63B-4, RFC 9700, RFC 10017, OWASP Cheat Sheets).                      | `VERIFIED` |

---

## 2. Associated Architectural Diagrams

The corresponding visual models are maintained as IDE-previewable Mermaid (`.md`) files in [`diagrams/security/`](../../../diagrams/security/README.md) and [`diagrams/system/`](../../../diagrams/system/README.md):

1. **[`D-SYS-004-reference-auth-context.md`](../../../diagrams/system/D-SYS-004-reference-auth-context.md)**: System context model linking Web, Desktop, Identity API, Database, Redis, and External KMS (Historical).
2. **[`D-SYS-005-reference-auth-containers.md`](../../../diagrams/system/D-SYS-005-reference-auth-containers.md)**: Container topology, process boundaries, and protocols (Historical).
3. **[`D-SEC-006-registration-sequence.md`](../../../diagrams/security/D-SEC-006-registration-sequence.md)**: Direct registration sequence (zero email verification step).
4. **[`D-SEC-011-historical-web-login.md`](../../../diagrams/security/D-SEC-011-historical-web-login.md)**: Historical Web browser login sequence (`HttpOnly` cookie + CSRF reference).
5. **[`D-SEC-005-electron-login-sequence.md`](../../../diagrams/security/D-SEC-005-electron-login-sequence.md)**: Electron native IPC auth and `safeStorage` credential encryption.
6. **[`D-SEC-009-password-reset-sequence.md`](../../../diagrams/security/D-SEC-009-password-reset-sequence.md)**: Password recovery via ephemeral token and global session revocation.
7. **[`D-SEC-008-account-management-sequence.md`](../../../diagrams/security/D-SEC-008-account-management-sequence.md)**: Profile updates, password changes, and remote session revocation.
8. **[`D-SEC-004-rate-limit-flow.md`](../../../diagrams/security/D-SEC-004-rate-limit-flow.md)**: Gateway sliding window rate limiting and progressive delay evaluation.
9. **[`D-SEC-007-session-lifecycle-state.md`](../../../diagrams/security/D-SEC-007-session-lifecycle-state.md)**: State transition machine for session states (active, idle, absolute expired, revoked).
10. **[`D-SEC-010-reference-threat-boundaries.md`](../../../diagrams/security/D-SEC-010-reference-threat-boundaries.md)**: STRIDE trust boundaries and threat injection points.
