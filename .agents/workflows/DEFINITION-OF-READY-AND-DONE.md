# Definition of Ready (DoR) & Definition of Done (DoD)

## 1. Work Item Lifecycle
`BACKLOG → ANALYSIS → READY → IN_PROGRESS → REVIEW → VERIFICATION → DONE` (or `BLOCKED` when gated by an explicit dependency/permission).

## 2. Definition of Ready (Before Coding Starts)
- Scoped Work Item ID (`GOV-xxx`, `REQ-xxx`, `ARC-xxx`, `DATA-xxx`, `MEM-xxx`, `UI-xxx`, `SEC-xxx`, `QA-xxx`, `OPS-xxx`, `REL-xxx`) with objective, scope, dependencies, and rollback plan.
- Verifiable acceptance criteria (`AC-*`) and failure/edge cases documented.
- Contract impact identified across Electron IPC, HTTP Control Plane, SQLite migrations, Python NDJSON v1.0, and `schemas/`.
- Security, user/agent data isolation, and architecture invariants confirmed (`AGENTS.md`).

## 3. Definition of Done (Before Marking DONE)
- Implemented on a dedicated GitHub Flow branch (`<type>/<WORK-ITEM>-<description>`, never directly on `main`) with atomic English Conventional Commits.
- Code follows repository style, modular boundaries, additive non-destructive SQLite migrations, and strict TypeScript/Python typing.
- Automated tests added/updated and **observed passing** after the final edit:
  - `pnpm validate:governance`
  - `pnpm lint`
  - `pnpm typecheck`
  - `pnpm quality:check` (review threshold warnings)
  - `pnpm test`
  - `py -3.12 -m pytest services/ai-runtime/tests -v`
  - `pnpm build`
- Relevant documentation (`docs/`), embedded Markdown Mermaid diagrams (`diagrams/*.md`), and traceability (`docs/TRACEABILITY-INDEX.md`) updated with zero duplicate files or `.mmd` sources; clearly distinguish verified/unverified checks and any remaining technical debt.
- Native Electron behaviors that cannot run headless are itemized in a reproducible checklist marked `UNVERIFIED`.
