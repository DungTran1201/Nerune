---
id: DISC-DOC-INVENTORY
title: Documentation & Diagram Inventory (P01)
domain: discovery
status: verified
owner: technical-writer
version: 1.0
last_verified: 2026-11-29
---

# Documentation & Diagram Inventory

## 1. Summary Metrics Observed
- **Existing `docs/` files prior to P01 additions**: 58 Markdown/YAML files across 14 subfolders.
- **Existing `diagrams/` files**: 20 `.mmd` files + `diagrams/README.md`.
- **Confirmed Defects**:
  1. **Hardcoded `../..` links**: Found in `README.md`, `docs/README.md`, `docs/architecture/decisions/README.md`, `docs/security/identity-and-account-management/README.md`, `docs/reset/FINAL-RESET-REPORT.md`.
  2. **Stale Web+Desktop paths (`frontend/apps/web`, `backend/`, `@vrm/web`, `packages/ui`)**: Found in `docs/01-planning/target-architecture.md`, `docs/02-requirements/system-requirements.md`, `docs/03-architecture/ADRs/ADR-0001`, `docs/03-architecture/ADRs/ADR-0002`, `docs/05-testing/quality-gates.md`, `docs/06-operations/development-and-release.md`, `docs/07-governance/release-governance.md`.
  3. **Duplication**: Multiple overlapping architecture & audit baselines (`docs/desktop/ARCHITECTURE.md` vs `docs/architecture/COMPANION-DOMAIN-ARCHITECTURE.md` vs `docs/01-planning/target-architecture.md`; `docs/audit/repository-audit.md` vs `docs/desktop/CODEBASE-AUDIT.md` vs `docs/implementation/initial-audit.md`; `docs/architecture/decisions/` vs `docs/03-architecture/ADRs/`).
  4. **Raw `.mmd` diagram format**: All 20 diagrams currently use `.mmd` instead of `.md` with YAML frontmatter and fenced Mermaid blocks.

## 2. Documentation Disposition & Migration Mapping

| Current Path | Classification | Defect / Issue | Target Path (`P02`) | Action |
|---|---|---|---|---|
| `docs/README.md` | `ACTIVE` (stale) | `` links; missing `modules/`, `architecture/`, `ai/` | `docs/README.md` | Rewrite canonical index with relative links |
| `docs/00-discovery/*`, `docs/reset/*`, `docs/implementation/*` | `HISTORICAL` | Pre-reset / Oct-2026 Web reset records | `docs/archive/pre-restructure/` | Move & preserve verbatim history (`archive/README.md`) |
| `docs/desktop/CODEBASE-AUDIT.md`, `docs/desktop/IMPLEMENTATION-PLAN.md`, `docs/audit/repository-audit.md`, `docs/audit/baseline-test-results.md` | `HISTORICAL` / `DUPLICATED` | Superseded Oct-2026 desktop reset snapshots | `docs/archive/pre-restructure/` & `docs/discovery/` | Archive snapshots; keep canonical current audit in `docs/discovery/` |
| `docs/01-planning/target-architecture.md` | `SUPERSEDED` | Describes removed `frontend/apps/web` | `docs/archive/pre-restructure/` | Mark `SUPERSEDED` by `docs/architecture/` & archive |
| `docs/02-requirements/system-requirements.md` | `ACTIVE` (needs cleanup) | References `apps/web` & `frontend/` | `docs/requirements/system/SRS.md` (+ `BRD.md`, `NFR.md`, traceability) | Normalize & align with FR/NFR IDs (`FR-*`, `NFR-*`) |
| `docs/03-architecture/ADRs/ADR-0001..0004` | `ACTIVE` / `SUPERSEDED` | Split between `03-architecture/ADRs/` and `architecture/decisions/` | `docs/architecture/decisions/` | Consolidate all ADRs (`0001`–`0004`), mark `0001`/`0002` status accurately (`Superseded` where applicable) |
| `docs/architecture/COMPANION-DOMAIN-ARCHITECTURE.md`, `AI-RUNTIME-ARCHITECTURE.md`, `COMPONENT-AND-DEPLOYMENT.md`, `TYPESCRIPT-PYTHON-PROTOCOL.md` | `ACTIVE` | Needs canonical metadata headers & split cleanly into `architecture/` + `ai/` | `docs/architecture/system/`, `docs/architecture/domains/`, `docs/ai/runtime/` | Organize cleanly without duplicating Mermaid diagrams (link `diagrams/*.md`) |
| `docs/04-security/electron-security-baseline.md`, `docs/desktop/SECURITY.md`, `docs/security/identity-and-account-management/*` | `ACTIVE` / `DUPLICATED` | Overlapping Electron security notes + `` links in security README | `docs/security/` (structured subdirs + normalized relative links) | Merge overlaps, preserve OpenAPI + 12 security specs, remove `` |
| `docs/desktop/ARCHITECTURE.md`, `AUTH-INTEGRATION.md`, `WINDOW-LIFECYCLE.md`, `VRM-STAGE.md` | `ACTIVE` | Should live under domain architecture/feature/desktop ownership | `docs/architecture/domains/` & `docs/features/F10-avatar-stage/` & `docs/features/F01-account-security/` | Consolidate cleanly with YAML frontmatter |
| `docs/modules/F01`..`F11` & `F12` | `ACTIVE` | Flat files; `F06` vs `feature-inventory.md` had conflicting remediation notes | `docs/features/F01-account-security/` .. `F11-settings-diagnostics/`, `docs/quality/` | Organize by Feature ID with standardized YAML metadata & verification status |
| `docs/audit/feature-inventory.md`, `known-issues.md`, `dependency-map.md` | `ACTIVE` (partially stale) | Reflects pre-Phase01/02 Oct-2026 gaps as unresolved | `docs/discovery/feature-inventory.md`, `technical-debt-register.md`, `dependency-inventory.md` | Refresh to true checkout state |
| `docs/05-testing/quality-gates.md`, `docs/desktop/TESTING-AND-RELEASE.md`, `docs/testing/*` | `ACTIVE` / `DUPLICATED` | Duplicate release checklists; stale `@vrm/web` step | `docs/quality/` & `docs/release/` | Consolidate QA/test plans, reports, benchmarks & release checklists |
| `docs/06-operations/development-and-release.md`, `docs/07-governance/release-governance.md` | `ACTIVE` (stale) | Mentions removed web client | `docs/operations/` & `docs/release/` | Update for desktop + Python AI sidecar operations |
| `docs/sequence/CHAT-STREAMING-TOOL-LIFECYCLE.md` | `ACTIVE` | Good sequence reference | `docs/ai/runtime/` or `docs/architecture/integration/` | Link directly to `diagrams/ai-runtime/*.md` |

## 3. `.mmd` -> `.md` Diagram Migration Mapping (20 Files)

| Old `.mmd` Path | Target Diagram ID & `.md` Path | Domain |
|---|---|---|
| `diagrams/security/identity-and-account-management/system-context.mmd` | `diagrams/system/D-SYS-001-system-context.md` | `system` |
| `diagrams/security/identity-and-account-management/container-architecture.mmd` | `diagrams/system/D-SYS-002-container-architecture.md` | `system` |
| `diagrams/architecture/web-desktop-monorepo.mmd` | `diagrams/system/D-SYS-003-component-overview.md` | `system` |
| `diagrams/architecture/target-state-architecture.mmd` | `diagrams/desktop/D-DES-001-electron-process-architecture.md` | `desktop` |
| `diagrams/sequence/workspace-stage-window-lifecycle.mmd` | `diagrams/desktop/D-DES-002-window-lifecycle.md` | `desktop` |
| `diagrams/sequence/electron-startup.mmd` | `diagrams/desktop/D-DES-003-ipc-communication.md` | `desktop` |
| `diagrams/sequence/chat-request-tool-execution.mmd` | `diagrams/companion/D-COM-003-chat-workflow.md` | `companion` |
| `diagrams/sequence/store-state-mutation-rollback.mmd` | `diagrams/companion/D-COM-004-store-state-rollback.md` | `companion` |
| `diagrams/architecture/hybrid-ai-runtime.mmd` | `diagrams/ai-runtime/D-AI-001-runtime-architecture.md` | `ai-runtime` |
| `diagrams/sequence/chat-streaming-python-sidecar.mmd` | `diagrams/ai-runtime/D-AI-002-node-python-communication.md` | `ai-runtime` |
| `diagrams/security/identity-and-account-management/threat-trust-boundaries.mmd` | `diagrams/security/D-SEC-001-trust-boundaries.md` | `security` |
| `diagrams/security/api-key-safe-storage-lifecycle.mmd` | `diagrams/security/D-SEC-002-secret-vault-lifecycle.md` | `security` |
| `diagrams/security/identity-and-account-management/api-rate-limit-flow.mmd` | `diagrams/security/D-SEC-003-rate-limit-and-auth-flow.md` | `security` |
| `diagrams/security/identity-and-account-management/electron-login-sequence.mmd` | `diagrams/security/D-SEC-004-electron-login-sequence.md` | `security` |
| `diagrams/security/identity-and-account-management/registration-sequence.mmd` | `diagrams/security/D-SEC-005-registration-sequence.md` | `security` |
| `diagrams/security/identity-and-account-management/session-lifecycle-state.mmd` | `diagrams/security/D-SEC-006-session-lifecycle-state.md` | `security` |
| `diagrams/security/identity-and-account-management/account-management-sequence.mmd` | `diagrams/security/D-SEC-007-account-management-sequence.md` | `security` |
| `diagrams/security/identity-and-account-management/password-reset-sequence.mmd` | `diagrams/security/D-SEC-008-password-reset-sequence.md` | `security` |
| `diagrams/security/identity-and-account-management/web-login-sequence.mmd` | **Archive / Mark Historical** (`D-SEC-009-legacy-web-login.md` or `docs/archive/`) | `archive` / `security` |
| `diagrams/deployment/web-and-desktop-build.mmd` | `diagrams/deployment/D-DEP-001-desktop-deployment.md` | `deployment` |

Additional target diagrams to author in `P02` where missing (`D-COM-001`, `D-COM-002`, `D-AI-003`, `D-AI-004`, `D-DATA-001`..`003`, `D-DEP-002`) so `diagrams/catalog.yaml` is 100% synchronized with existing sources.
