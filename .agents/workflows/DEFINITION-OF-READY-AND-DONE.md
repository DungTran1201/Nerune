# Definition of Ready (DoR) & Definition of Done (DoD)

## 1. Definition of Ready (Before Coding Starts)
- Clear problem statement linked to Desktop Companion scope (`AGENTS.md`).
- Verifiable acceptance criteria and failure/edge cases documented.
- Contract impact identified across Electron IPC, HTTP Control Plane, Python NDJSON, and `schemas/`.
- Security/auth invariants confirmed (no weakened isolation, no unverified secrets handling).

## 2. Definition of Done (Before Task Completion)
- Code follows repository style, modular boundaries, and strict TypeScript/Python typing.
- Relevant automated tests added/updated and **observed passing** after the final edit (`pnpm test`, `py -3.12 -m pytest services/ai-runtime/tests`).
- `pnpm lint`, `pnpm typecheck`, `pnpm build`, and governance validators (`validate:governance` / `validate_agent_pack.py`) pass cleanly.
- Relevant documentation (`docs/`), Mermaid `.md` diagrams + `diagrams/catalog.yaml`, and `AGENTS` rules remain in sync.
- Native Electron behaviors that cannot run headless are itemized in a reproducible manual verification checklist marked `UNVERIFIED`.
