---
id: MEM-P03-AUTHZ
title: "P03 Authorization Matrix & Security Boundary Specification"
domain: security
owner: security-engineer
status: draft
last_updated: 2026-12-01
---

# P03 Authorization Matrix & Trust Boundaries

## 1. Actor Capability Matrix

| Capability / Action | Authenticated Owner (`user_id`) | Companion Agent / `memory_recall` | Python Sidecar (`Router`) | External URL / File (`tool_or_document`) | Admin / Operator |
|---|---|---|---|---|---|
| Read Observatory (`overview`, `topics`, `claims`, `graph`, `trash`) | **ALLOW** (`own user_id`) | DENY | DENY | DENY | DENY (Tenant privacy) |
| Toggle 5-Setting Profile & Agent Policies | **ALLOW** (CSRF required) | DENY | DENY | DENY | DENY |
| Submit `corroborate / contest` Feedback | **ALLOW** (CSRF required) | DENY | DENY | DENY | DENY |
| Hide / Exclude (`user_private`) | **ALLOW** (CSRF required) | DENY | DENY | DENY | DENY |
| Execute `Soft Forget` / `Restore from Trash` | **ALLOW** (CSRF required) | DENY | DENY | DENY | DENY |
| Execute `Hard Forget` / `Forget All` | **ALLOW** (Confirm + Re-auth for vault) | DENY | DENY | DENY | DENY |
| Conversational Forget | **ALLOW** (`provenance === user_direct` ONLY) | DENY | Propose hint only | **BLOCKED** (`BR-MEM-08`) | N/A |
| Direct Neuron / Claim / Synapse CRUD | **DENIED (`410 Gone`)** | DENY | DENY | DENY | DENY |
| Propose `MemoryChangeSet` / `WorkingMemory` | N/A | Indirect via chat | **ALLOW** (Proposal Only) | Tagged `unverified` (`45%` weight) | DENY |
| Commit to SQLite `memory_claims` | Only via TS `ChangeSetValidator` | DENY | **DENY** (Zero SQL handle) | **DENY** | DENY |
| Recall `user_global` / `agent_scoped` Claims | N/A | **ALLOW** (Strict Policy + Capsule) | Read-only prompt input | DENY | DENY |
| Recall `user_private` (Hidden) or `soft_forgotten` | Viewable in Observatory only | **BLOCKED** | **BLOCKED** | **BLOCKED** | DENY |
| Verified Export & Verified Restore | **ALLOW** (HMAC + Tombstone filter) | DENY | DENY | DENY | DENY |
| Rebuild Local FTS5 / Embeddings (`/admin/memory/reconcile`) | DENY (unless local Admin/Operator) | DENY | DENY | DENY | **ALLOW** (Audit logged) |

---

## 2. Cryptographic & CSRF Enforcement

1. Mutating HTTP endpoints (`PATCH /policies/*`, `POST /claims/*/forget`, `POST /claims/*/restore`, `PATCH /claims/*/visibility`, `POST /restore`, `POST /forget-all`) require valid session auth (`ADR-0003`) **and** `X-CSRF-Token` validation.
2. `memory_tombstones.hmac_signature` uses per-user cryptographic key material stored in OS Keychain / Electron `safeStorage` (`crypto.ts`), ensuring local DB inspection cannot trivially spoof tombstones cleanly.
3. No plaintext secrets, passwords, API keys, or claim bodies appear in `memory_tombstones` or application logs (`logger.ts`).
