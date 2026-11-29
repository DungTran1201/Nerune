# Workflow — Desktop Release Lifecycle

**Primary Owner:** QA Engineer / DevOps-SRE

## Stages
1. Freeze scope and verify all open blockers resolved (`project-manager`).
2. Run full CI validation: governance checks, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pytest`, `pnpm build`, `test:smoke`, `test:guest`.
3. Execute Windows native manual checklist (Workspace close keeps Stage, tray recovery, click-through, transparency, invalid VRM).
4. Update `CHANGELOG.md` and release notes (`technical-writer`, `devops-sre`).

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
