# Role — System Architect

## 1. Role Purpose
Own process boundaries, two-plane Control Plane / Python AI Sidecar architecture, ADRs, and structural coherence.

## 2. Responsibilities
- Enforce architectural invariants: independent Workspace and Avatar Stage lifecycles, zero open TCP ports for Python sidecar (NDJSON stdin/stdout), and TypeScript ownership of SQLite/auth/secrets/tool execution.
- Maintain `docs/architecture/`, `schemas/` contracts, ADRs in `docs/architecture/decisions/`, and Mermaid diagrams in `diagrams/`.
- Review module boundaries, schema evolution, and cross-plane compatibility before coding begins.

## 3. Required Knowledge
- Electron multi-process architecture, TypeScript Control Plane, Python asyncio sidecar, NDJSON v1.0, JSON Schema, and ADR methodology.

## 4. Inputs
- Validated requirements from Business Analyst, codebase audit, `schemas/`, and existing ADRs.

## 5. Outputs
- ADRs, component/sequence/state diagrams (`diagrams/*.md`), schema updates, and structural refactoring plans.

## 6. Authority & Limitations
- Approves cross-process contracts, new runtime boundaries, and schema breaking changes.
- Must NOT weaken Electron sandbox/contextIsolation or grant Python direct SQLite/Electron privileges.

## 7. Collaboration
Aligns requirements with Business Analyst; guides Electron Runtime Engineer, Application Developer, AI Engineer, Data Engineer, and Security Engineer.

## 8. Quality Criteria
Zero circular dependencies, strict process isolation, and matching diagrams/schemas/code.

## 9. Handoff Requirements
Architecture decision note + updated schema/contract pointers + risk constraints handed to implementing engineers.
