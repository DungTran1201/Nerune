# Rule: SQLite Ownership, Schemas & Data Integrity

- Keep SQLite (`node:sqlite` WAL mode in `vrm.db`) exclusively owned by the TypeScript Control Plane; Python must never open direct database connections.
- Mirror cross-process and IPC contract types between `packages/platform-contracts/`, TypeScript services, Python Pydantic models, and `schemas/`.
- Validate untrusted JSON, file paths, VRM imports, and IPC payloads at the boundary before persistence.
- Never commit `.db`, `.sqlite`, secrets, or real user fixtures into Git.
