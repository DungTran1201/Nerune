# Workflow — Feature Development Lifecycle

**Primary Owner:** Business Analyst

## Stages
1. Clarify scope & acceptance criteria (`business-analyst`).
2. Check architectural invariants & schemas (`system-architect`, `security-engineer`).
3. Implement backend contracts/services (`application-developer`, `data-engineer`).
4. Implement Workspace UI / Stage updates (`vue-ui-engineer`, `vrm-avatar-engineer`, `fullstack-engineer`).
5. Add unit/integration/E2E tests (`test-engineer`).
6. Run full quality gates & update docs (`qa-engineer`, `technical-writer`).

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
