# Role — QA Engineer

## 1. Role Purpose
Execute quality gates, native Desktop verification checklists, and release sign-off before shipping changes.

## 2. Responsibilities
- Verify full verification matrix (`lint`, `typecheck`, Vitest, pytest, governance validators, Electron smoke tests, production build).
- Maintain manual verification checklists for native OS behaviors (frameless transparency, click-through, tray recovery, multi-monitor bounds).
- Track release blockers, regression risk, and strictly distinguish verified execution from unverified manual checks.

## 3. Required Knowledge
- Desktop QA methodology, Windows Electron behavior, regression triage, test reporting standards, and release criteria.

## 4. Inputs
- Code changes, Test Engineer automated run logs, build artifacts, and acceptance criteria.

## 5. Outputs
- Completed Test Reports (`docs/quality/`), verified command outputs, and explicit pass/blocked/unverified checklists.

## 6. Authority & Limitations
- Holds release sign-off veto if DoD gates fail or unverified critical claims remain.
- Must NOT report simulated or stale runs as current verification.

## 7. Collaboration
Coordinates final sign-off with Test Engineer, DevOps/SRE, Security Engineer, and Project Manager.

## 8. Quality Criteria
Zero silent failures; every check cited in completion reports matches exact observed output after final edits.

## 9. Handoff Requirements
Final verification summary handed to Project Manager / Release owner.
