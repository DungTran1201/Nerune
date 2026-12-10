---
id: FEAT-AGX-README
title: "SOLARIS — Agent Galaxy Management System"
domain: features
status: verified
last_updated: 2026-12-10
---

# SOLARIS — Agent Galaxy Management System

Unifies **Agent Profile (F05)**, **Tools (F08 / F13)**, **Skills (F04)**, and **Rules (F04)** into a single interactive 3D astronomical management workbench inside the Desktop Workspace (`Agent Galaxy`).

## Documentation Index

- [ANALYSIS.md](ANALYSIS.md) — P00 repository discovery, legacy feature audit, reusable SOLARIS components, and integration risks.
- [ARCHITECTURE.md](ARCHITECTURE.md) — Layered architecture (`domain`, `application`, `catalog`, `engine`, `components`, `views`) and navigation unification.
- [DATA-MAPPING.md](DATA-MAPPING.md) — Resource mapping rules, F08 vs F13 read-only separation, and the 10 deterministic Demo Star Systems.
- [3D-RENDERING.md](3D-RENDERING.md) — Keplerian orbital math, axial rotations, pooled lighting, `InstancedMesh` asteroid belts, LOD, and camera rig.
- [TEST-PLAN.md](TEST-PLAN.md) — Automated and manual verification strategy covering data, spatial invariants, motion, asteroid sync, UI, and performance.
- [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md) — Final engineering completion report with observed command/test outputs, machine specs, and limits.

## Astronomical Mapping Summary

| Astronomical Body | System Resource | Interaction |
|---|---|---|
| Galaxy | Agent Galaxy (10+ Star Systems) | Overview metrics & system directory |
| Star System | Single Agent & Resource Topology | `StarSystemWorkbench` (`Overview`, `Profile`, `Tools`, `Skills`, `Rules`) |
| Central Star | `AgentProfile` | Read-only `AgentProfileInspector` |
| Planet | Tool Category | `PlanetInspector` + Tool Satellite list |
| Moon / Satellite | Tool (`F08` / `F13` read-only / `DEMO`) | Read-only `ToolInspector` |
| Inner Asteroid Belt | Skills (`SkillItem[]`) | `SkillInspector` + `resourceId`-synced `InstancedMesh` |
| Outer Asteroid Belt | Rules (`RuleItem[]`, `global` vs `agent`) | `RuleInspector` + `resourceId`-synced `InstancedMesh` |
| System Boundary | Agent spatial containment perimeter | Encloses all planets, moons, and belts |
