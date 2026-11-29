---
id: ARCH-ADR-INDEX
title: Architecture Decision Records Index
domain: architecture
status: approved
owner: system-architect
last_verified: 2026-11-29
---

# Architecture Decision Records (ADRs)

| ID | Title | Status | Notes |
|---|---|---|---|
| `ADR-0001` | [Web and Electron Desktop Monorepo Foundation](ADR-0001-web-desktop-monorepo.md) | `Superseded` | Desktop-only consolidation in v0.2.0 (`apps/desktop`) |
| `ADR-0002` | [Backend Runtime and Database Architecture](ADR-0002-backend-and-database.md) | `Partially Superseded` | SQLite & Auth preserved in TS Control Plane; AI loop superseded by ADR-0004 |
| `ADR-0003` | [Bifurcated Session and CSRF Defense Architecture](ADR-0003-session-and-csrf.md) | `Accepted` | `safeStorage` desktop tokens + CSRF defense |
| `ADR-0004` | [Hybrid TypeScript Control Plane and Python AI Sidecar Runtime](ADR-0004-hybrid-ts-python-ai-runtime.md) | `Accepted` | Active modular Control Plane + NDJSON `v1.0` Python AI runtime |
| `ADR-0005` | [SQLite Authoritative Neural Memory Graph, Hybrid Indexing, and Transactional Outbox](ADR-0005-sqlite-neural-memory-graph-and-hybrid-indexing.md) | `Accepted` | Migration `004`, rebuildable lexical/vector/graph indexes, Outbox recovery |
| `ADR-0006` | [Conversational Memory Extraction, Provider-Independent MemoryCapsule, and Prompt-Injection Boundary](ADR-0006-memory-extraction-capsule-and-prompt-injection-boundary.md) | `Accepted` | Epistemic guardrails, `MemoryCapsule` compiler, untrusted-data prompt boundary |
