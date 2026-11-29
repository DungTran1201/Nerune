# Workflow — Bug Fix Lifecycle

**Primary Owner:** QA Engineer

## Stages
1. Reproduce failure reliably and capture exact symptoms/logs.
2. Identify root cause across Main / Renderer / Control Plane / Sidecar.
3. Write failing regression test first (`test-engineer`).
4. Implement minimal, targeted fix (`application-developer` / `electron-runtime-engineer` / `vue-ui-engineer`).
5. Verify regression test + full suite + build pass (`qa-engineer`).

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
