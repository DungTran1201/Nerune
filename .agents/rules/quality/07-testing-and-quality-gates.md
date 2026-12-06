# Rule: Quality gates and honest verification

- Determine the actual package manager and scripts from manifests; do not assume npm, pnpm, lint, test, or build scripts exist.
- Before modifying code, read the relevant domain documentation, identify affected IPC/HTTP/NDJSON/SQLite contracts, and ensure protective tests exist before refactoring.
- Follow `docs/engineering/CODE-STANDARDS.md`: avoid silent empty `catch {}` blocks, avoid new `any` at external boundaries, keep domain logic out of UI views and Electron Main OS shell, and respect file/function review thresholds.
- For each non-trivial change, run applicable typecheck, lint, unit/component tests, integration tests and production build.
- For native lifecycle behavior, add automated tests where feasible and a repeatable manual test for behavior that automation cannot validate.
- Include negative cases: invalid IPC payload, missing VRM, bad auth, disconnected provider, Stage destroyed/recreated, display removed and shortcut conflict as applicable.
- Report the exact command and result. Clearly label skipped, blocked, unrun and manual checks.
- Do not claim an operation is implemented because a button exists; test the underlying behavior.
- Avoid flaky tests; use deterministic fixtures or polling (`waitFor*`) instead of fixed `setTimeout` sleeps, mock only at appropriate boundaries and keep at least one real integration path for critical flows.
