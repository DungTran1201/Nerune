---
id: ENG-GIT-GOV
title: Development Lifecycle, GitHub Flow, Commit & Versioning Policy
domain: engineering
owner: system-architect
status: verified
last_updated: 2026-11-29
---

# Development Lifecycle, GitHub Flow & Versioning Governance (`ENG-GIT-GOV`)

## 1. Development Strategy & Vertical Slice Execution
All engineering changes in **YourCustomWaifu** follow an 11-step vertical-slice protocol (`Inspect → Analyze → Plan → Design → Implement → Test → Review → Document → Verify → Commit & PR → Report`) across phases `P00 → P01 → P02 → P03 → P04 → P05`:
1. Never implement database or runtime features before requirements (`P01`) and architecture/contracts (`P02`) are defined.
2. Preserve existing user SQLite data, authentication/account flows, independent Workspace/Avatar Stage lifecycles, and TypeScript Control Plane authority.
3. Never claim a build, test, benchmark, branch, PR, or release succeeded without executing and observing it.

## 2. Git Branching Strategy (GitHub Flow)
- **`main`** is the protected integration branch. Direct feature development and force-pushes on `main` are prohibited. No long-lived `develop` branch is used.
- Every Work Item executes on a short-lived, scoped branch:

| Change Type | Branch Naming Convention | Example |
|---|---|---|
| Feature | `feat/<WORK-ITEM>-<description>` | `feat/DATA-001-neural-memory-foundation` |
| Bug Fix | `fix/<WORK-ITEM>-<description>` | `fix/MEM-202-duplicate-neuron` |
| Hotfix | `hotfix/<WORK-ITEM>-<description>` | `hotfix/SEC-101-ssrf-guard` |
| Refactor | `refactor/<WORK-ITEM>-<description>` | `refactor/ARC-002-memory-services` |
| Documentation | `docs/<WORK-ITEM>-<description>` | `docs/REQ-001-neural-memory-requirements` |
| Testing | `test/<WORK-ITEM>-<description>` | `test/QA-001-security-benchmarks-and-release` |
| Performance | `perf/<WORK-ITEM>-<description>` | `perf/MEM-005-batch-cosine` |
| Security | `security/<WORK-ITEM>-<description>` | `security/SEC-001-capsule-isolation` |
| Maintenance / Governance | `chore/<WORK-ITEM>-<description>` | `chore/GOV-001-governance-and-baseline` |

## 3. Conventional Commits Policy
Format: `<type>(<scope>): <description>` in concise imperative English.
- **Allowed `<type>`**: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`.
- **Rules**:
  - Atomic commits representing one coherent logical change.
  - Never commit `.db`, `.sqlite`, `kms-master.enc`, API keys, logs, or build outputs (`dist/`, `release/`).
  - Breaking contract/schema changes require `!` (`feat(contracts)!: ...`) and a `BREAKING CHANGE:` footer.

## 4. Pull Request & Merge Policy
- Every PR must use [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) covering all 10 impact & verification sections.
- **Default Merge Strategy**: **Squash and Merge** to maintain a linear, bisectable `main` history.
- **Required CI Quality Gates** ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)):
  1. `governance` (`node scripts/governance/run.mjs`: structure, links, frontmatter IDs, Mermaid syntax, JSON Schemas, `.agents` pack)
  2. `quality-ts` (`pnpm lint` & `pnpm typecheck`)
  3. `test-ts` (`pnpm test` — Vitest unit, integration, UI, security, and Python sidecar E2E)
  4. `test-python` (`python -m pytest services/ai-runtime/tests -v`)
  5. `build-desktop` (`pnpm build`)
- Agents must never auto-merge into `main`, alter GitHub repository permissions, or publish releases without explicit user authorization.

## 5. Semantic Versioning & Release Policy
- Format: `MAJOR.MINOR.PATCH` (`vMAJOR.MINOR.PATCH` Git tags).
- **Single Source of Truth**: `APP_METADATA.version` in [`packages/shared/src/constants.ts`](../../packages/shared/src/constants.ts) synchronized across root `package.json`, `apps/desktop/package.json`, `packages/platform-contracts/package.json`, `packages/shared/package.json`, `services/ai-runtime/pyproject.toml`, `ycw_runtime/__init__.py`, and [`CHANGELOG.md`](../../CHANGELOG.md).
- Published tags are immutable and never moved or reused. Installers/GitHub Releases require full P05 verification evidence.

## Traceability & Cross-References
- **Master Catalog**: [`DOC-TRACE-MASTER`](../TRACEABILITY-INDEX.md)
- **Work Items & Phase Gates**: [`PLAN-WORK-ITEMS`](../planning/WORK-ITEMS-CATALOG.md)
- **Agent DoR / DoD**: [`.agents/workflows/DEFINITION-OF-READY-AND-DONE.md`](../../.agents/workflows/DEFINITION-OF-READY-AND-DONE.md)
