# Workflow — Architecture Change Lifecycle

**Primary Owner:** System Architect

## Stages
1. Audit current-state code & identify violated/missing invariant.
2. Author ADR in `docs/architecture/decisions/` (marking superseded ADRs if replaced).
3. Update schemas under `schemas/` and Mermaid `.md` diagrams + `diagrams/catalog.yaml`.
4. Align implementation & protocol tests across TS and Python.
5. Verify governance, typecheck, lint, test, and build gates.

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
