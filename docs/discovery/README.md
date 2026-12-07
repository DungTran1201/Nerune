---
id: DISCOVERY-INDEX
title: Repository Discovery & Restructuring Index
domain: discovery
status: approved
owner: system-architect
version: 1.0
last_verified: 2026-11-29
---

# Discovery & Audit Documentation (`docs/discovery/`)

## Purpose
Centralizes repository-wide audits, documentation/diagram inventories, dependency mappings, technical debt registers, and formal restructuring plans prior to executing structural migrations.

## Scope
Covers all tracked and untracked code, docs, diagrams, schemas, tests, CI workflows, and `.agents/` governance artifacts in `YourCustomWaifu`.

## Directory Structure
- [`feature-inventory.md`](feature-inventory.md): Live feature classification matrix synchronized with the `0.5.0+` codebase.
- [`dependency-inventory.md`](dependency-inventory.md): Inventory of Node/pnpm workspaces, Electron, Three.js/VRM, SQLite, Python AI sidecar dependencies, and future Rust/PyO3 extension seams.
- **Archived Nov-2026 Restructuring Records (`docs/archive/2026-11-restructure/`):** [`repository-audit.md`](../archive/2026-11-restructure/repository-audit.md), [`documentation-inventory.md`](../archive/2026-11-restructure/documentation-inventory.md), [`technical-debt-register.md`](../archive/2026-11-restructure/technical-debt-register.md), [`restructuring-plan.md`](../archive/2026-11-restructure/restructuring-plan.md), and [`restructuring-final-report.md`](../archive/2026-11-restructure/restructuring-final-report.md).

## Ownership & Lifecycle
- **Owner**: System Architect / Engineering Orchestrator
- **Lifecycle**: Created in `P01`, updated at each phase gate (`P02`–`P05`), linked from [Documentation Home](../README.md).
