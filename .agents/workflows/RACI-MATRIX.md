# Engineering Governance RACI Matrix

**Legend**: `R` = Responsible (does work), `A` = Accountable (approves/owns outcome), `C` = Consulted, `I` = Informed.

| Activity / Artifact | PM | BA | Arch | AppDev | Fullstack | AI | Data | Elec | Vue | VRM | Sec | Test | QA | Perf | DevOps | Docs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Product Scope & Priorities | **A** | **R** | C | I | I | I | I | I | I | I | C | I | I | I | I | I |
| Requirements & Acceptance Criteria | C | **R/A** | C | C | I | C | C | I | C | I | C | **C** | I | I | I | I |
| Process Boundaries & ADRs | I | C | **R/A** | C | I | C | C | C | I | I | **C** | I | I | C | I | C |
| JSON Schemas & SQLite Migrations | I | I | A | C | I | C | **R** | I | I | I | C | C | I | I | I | I |
| Electron Shell & Stage Lifecycle | I | I | C | C | C | I | I | **R/A** | I | C | C | C | I | C | I | I |
| Workspace Vue UI & Accessibility | I | C | I | I | C | I | I | I | **R/A** | I | I | C | C | I | I | I |
| Three.js VRM Rendering & Idle Motion | I | I | C | I | I | C | I | C | I | **R/A** | I | C | C | C | I | I |
| Python Sidecar & LLM Providers | I | I | C | C | I | **R/A** | C | I | I | I | C | C | I | C | I | I |
| Auth, Vault & IPC Security | I | C | C | C | I | C | C | C | I | I | **R/A** | C | I | I | I | I |
| Automated Test Suites (TS + Py) | I | C | I | C | C | C | C | C | C | C | C | **R/A** | C | I | C | I |
| Benchmarks & Resource Profiling | I | I | C | I | I | C | I | C | I | C | I | I | I | **R/A** | I | I |
| Release Verification & Sign-off | A | I | I | I | I | I | I | I | I | I | C | C | **R** | I | C | I |
| CI Workflows & Governance Checks | I | I | C | I | I | I | I | I | I | I | C | C | C | I | **R/A** | I |
| Docs, Diagrams & Catalog Sync | I | C | C | C | I | C | C | I | I | I | C | I | I | I | I | **R/A** |
