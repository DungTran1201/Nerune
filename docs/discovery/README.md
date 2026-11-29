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
- `repository-audit.md`: Complete component-by-component audit with lifecycle status (`ACTIVE`, `IMPLEMENTED`, `PROPOSED`, `DEPRECATED`, `HISTORICAL`, `DUPLICATED`, `ORPHANED`).
- `documentation-inventory.md`: Full audit of all files in `docs/` and `diagrams/`, flagging `` residue, Web-app drift, `.mmd` conversion targets, and migration actions.
- `dependency-inventory.md`: Inventory of Node/pnpm workspaces, Electron, Three.js/VRM, SQLite, Python AI sidecar dependencies, and future Rust/PyO3 extension seams.
- `technical-debt-register.md`: Prioritized register of confirmed defects, duplications, and structural debt with evidence and remediation targets.
- `restructuring-plan.md`: Master phased execution blueprint (`P01` through `P05`) with complete migration mapping and quality gates.

## Ownership & Lifecycle
- **Owner**: System Architect / Engineering Orchestrator
- **Lifecycle**: Created in `P01`, updated at each phase gate (`P02`–`P05`), linked from [Documentation Home](../README.md).
