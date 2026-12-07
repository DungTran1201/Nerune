---
id: DOCS-HOME
title: YourCustomWaifu Engineering Documentation Hub
domain: discovery
status: approved
owner: technical-writer
last_verified: 2026-11-29
---

# YourCustomWaifu Engineering Documentation

Welcome to the canonical documentation hub for **YourCustomWaifu** — organized around system mechanisms, runtime boundaries, and single-source contracts (`packages/` & `schemas/`).

> **Start Here (New Developers):** Read [`Onboarding Tour`](getting-started/onboarding-tour.md) -> [`Local Dev Guide`](operations/development-guide.md) -> [`Code Standards`](engineering/CODE-STANDARDS.md) -> [`Adding a Feature`](development/adding-a-feature.md) -> [`Debugging Guide`](development/debugging-guide.md).

| Domain | Path | Scope |
|---|---|---|
| **Onboarding & Dev Guides** | [`getting-started/`](getting-started/onboarding-tour.md) & [`development/`](development/adding-a-feature.md) | System mental model, extension checklist, debugging guide |
| **Domain Mechanisms** | [`domains/memory-system.md`](domains/memory-system.md) | Mechanism-first deep dives (Autonomous Memory, retrieval, recovery) |
| **Product** | [`product/`](product/README.md) | Vision, desktop-only scope, roadmap |
| **Discovery & Audits** | [`discovery/`](discovery/README.md) | Repository audit, doc/dependency inventories, technical debt, restructuring plan |
| **Requirements** | [`requirements/`](requirements/README.md) | BRD, SRS, NFR, and end-to-end traceability matrix |
| **UX & UI** | [`ux/`](ux/README.md) | Frosted glass design system, dual-window IA, user flows |
| **Architecture** | [`architecture/`](architecture/README.md) | Control Plane, Desktop shell, NDJSON protocol, ADRs (`0001`–`0004`) |
| **Features (`F01`–`F11`)** | [`features/`](features/README.md) | Module specs (`Account`, `Providers`, `Models`, `Skills/Rules`, `Agents`, `Chat`, `Memory`, `Tools`, `Files`, `Stage`, `Settings`) |
| **Memory Engine Redesign (`F07 P00–P03`)** | [`memory-engine/`](memory-engine/README.md) | Autonomous Companion Memory Engine (`P00` Audit, `P01` SRS, `P02` Architecture/ADRs, `P03` Schemas & Migration `005`) |
| **AI Runtime** | [`ai/`](ai/README.md) | Streaming adapters, agent orchestration, hybrid memory retrieval, tool boundary |
| **Data** | [`data/`](data/README.md) | SQLite schema, ER model, migrations, local storage isolation |
| **Security** | [`security/`](security/README.md) | Electron hardening, threat model, vault controls, OpenAPI 3.1 auth spec |
| **Quality & Benchmarks** | [`quality/`](quality/README.md) | Quality gates, test plans, AI evaluation, real sidecar benchmarks |
| **Operations** | [`operations/`](operations/README.md) | Development guide, runtime management, troubleshooting |
| **Release** | [`.agents/workflows/release-lifecycle.md`](../.agents/workflows/release-lifecycle.md) | Release lifecycle, packaging, desktop runbooks |
| **Diagrams** | [`../diagrams/`](../diagrams/README.md) | All system/desktop/AI/security diagrams in Mermaid Markdown |
| **Archive** | [`archive/`](archive/README.md) | Preserved historical audits and superseded Web+Desktop reset docs |
| **Master ID & Traceability Index (`DOC-TRACE-MASTER`)** | [`TRACEABILITY-INDEX.md`](TRACEABILITY-INDEX.md) | 1:1 lookup between Feature IDs, Doc IDs, Diagram IDs, Code & Tests |
