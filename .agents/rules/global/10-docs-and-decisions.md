# Rule: Documentation and architecture decisions

- Update relevant docs whenever an architectural invariant, setup command, IPC contract, or packaging behavior changes.
- Explain mechanisms, boundaries, data flow, and failure handling rather than copying long source files or functions into Markdown.
- Keep `packages/platform-contracts/`, `schemas/`, and `schemas/openapi/` as the Single Source of Truth for types and APIs; link to them instead of duplicating specs in `docs/`.
- Record material architecture choices in an ADR using `.agents/templates/ADR.md`.
- Use accurate Mermaid diagrams under `diagrams/` and avoid claiming unsupported behavior or measurements.
- Keep `AGENTS.md` concise and global; place task-specific process detail in skills.
- Update runbook, development commands and release steps to match the code actually present.
