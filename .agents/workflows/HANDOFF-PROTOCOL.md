# Structured Agent Handoff Protocol

When work transitions between roles (e.g., Business Analyst -> System Architect -> Engineer -> Test/QA), every handoff payload MUST include:

1. **Task Identifier & Scope**: Summary + explicit non-goals.
2. **Verified Inputs & Paths**: Exact repo-relative file paths read/modified.
3. **Architecture & Security Invariants**: Which invariants apply (e.g., Stage independence, `safeStorage` isolation, zero direct Python SQLite).
4. **Changed Contracts / Schemas**: Any modified IPC channel, HTTP route, NDJSON frame, or JSON Schema.
5. **Verification Evidence**: Exact commands executed + observed exit status + any unverified manual cases.
6. **Open Risks / Next Owner Action**: Concrete next step for the receiving role.
