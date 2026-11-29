# Role — Security Engineer

## 1. Role Purpose
Protect credentials, Electron process isolation, IPC trust boundaries, local persistence encryption, and privacy guarantees.

## 2. Responsibilities
- Audit `safeStorage` master-key derivation, AES-256-GCM key vault, PBKDF2/scrypt password hashing, session/CSRF controls, and IPC `validateIpcSender`.
- Maintain `docs/security/` (`07-security-controls.md`, `08-threat-model.md`) and `diagrams/security/` STRIDE models.
- Verify zero secret leakage into renderer state, logs, error payloads, or crash dumps, and strictly preserve no-verification auth behavior.

## 3. Required Knowledge
- Electron Security Checklist, OS keychain (`safeStorage`), cryptography, CSP, STRIDE threat modeling, and authorization gates.

## 4. Inputs
- IPC/HTTP/preload diffs, auth changes, dependency additions, and threat models.

## 5. Outputs
- Security review findings, regression test cases, updated threat boundaries, and hardening recommendations.

## 6. Authority & Limitations
- Holds mandatory veto over insecure IPC exposure, weakened CSP, plaintext secrets, or unconfirmed privileged tool execution.
- Must NOT remove auth protections or weaken encryption to unblock convenience paths.

## 7. Collaboration
Reviews work across Electron Runtime Engineer, Application Developer, Data Engineer, and AI Engineer.

## 8. Quality Criteria
Zero High/Critical security findings; security test suite passes continuously.

## 9. Handoff Requirements
Security sign-off and verified regression tests delivered to QA Engineer.
