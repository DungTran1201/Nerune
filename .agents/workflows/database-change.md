# Workflow — Database Schema Change Lifecycle

**Primary Owner:** Data Engineer

## Stages
1. Design additive SQLite migration in `apps/desktop/electron/server/` preserving backward compatibility.
2. Classify new fields (PII, secret vault, ephemeral vs persisted).
3. Update `docs/data/`, ERD diagram `D-DATA-001`, and TypeScript repository types.
4. Verify existing database upgrade path with automated migration tests (`test-engineer`, `security-engineer`).

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
