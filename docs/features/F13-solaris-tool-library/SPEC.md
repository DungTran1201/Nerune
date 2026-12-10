---
id: FEAT-013
title: "F13 — Solaris Interactive 3D Tool Library & Management System"
domain: features
owner: business-analyst
status: approved
last_updated: 2026-12-10
---

# F13 — Solaris Interactive 3D Tool Library & Management System

## 1. Purpose & Product Identity

**Solaris** is an interactive 3D Solar System capability explorer and management surface integrated into the YourCustomWaifu Desktop Workspace (`tools` navigation tab). It enables users to discover, inspect, configure, and independently test built-in desktop tools without exposing LLM/Agent tool-calling loops or creating a conventional admin card dashboard.

## 2. Celestial Metaphor Mapping

| Solar System Object | Application Entity |
|---|---|
| Sun | Central Tool Library Hub (navigation anchor, return-to-overview; not a category or tool) |
| Planet | System-managed Tool Category (`System`, `Filesystem`) |
| Satellite / Moon | Individual Registered Tool Definition |
| Planetary Orbit | Category orbital path around Sun |
| Satellite Orbit | Tool orbital path around its parent Planet (independent of planet axial spin) |
| Galaxy Environment | Deep-space starfield & restrained nebula backdrop |

## 3. Scope Boundaries

### 3.1 In Scope
- System-managed Tool Catalog & category taxonomy (`System`, `Filesystem`; extensible for future categories without empty placeholder planets).
- 3 read-only System tools: `system_info`, `resource_monitor`, `process_inspector`.
- 4 read-only Filesystem tools: `directory_explorer`, `file_search`, `file_metadata`, `file_reader`.
- Full-bleed 3D Solar System navigation (`Solar Overview` -> `Planet Focus` -> `Tool Workbench Overlay`).
- Follow Camera, Adaptive Motion Controller (`Full`, `Balanced`, `Minimal`, reduced motion), Global Capability Search (`Ctrl+K`), Spatial Breadcrumb, and accessible keyboard navigation.
- Right-docked `ToolWorkbenchOverlay` with `Overview`, `Configuration`, and schema-driven `Test Playground` (no raw JSON editor) + sanitized recent test history.

### 3.2 Explicitly Out of Scope
- Agent tool assignment, Agent tool binding, LLM function calling, Python AI runtime changes, or modifying legacy `ToolExecutor` (`F08`).
- User creation, deletion, or definition editing of tools or categories; tool enable/disable switches.
- MCP Server integration/marketplace, Plugin marketplace, Task/Code/Git management, terminal/shell execution, or arbitrary filesystem write/delete.

## 4. Traceability

- **Feature ID**: `F-013` (`FEAT-013`)
- **ADR**: [`ADR-0020`](../../architecture/decisions/ADR-0020-solaris-tool-library-domain-separation.md)
- **Sub-Documents**: [`AUDIT.md`](AUDIT.md), [`USER-JOURNEYS.md`](USER-JOURNEYS.md), [`BUSINESS-RULES.md`](BUSINESS-RULES.md), [`ACCEPTANCE-CRITERIA.md`](ACCEPTANCE-CRITERIA.md), [`UX-INTERACTION-SPEC.md`](UX-INTERACTION-SPEC.md), [`SOLARIS-VISUAL-SPEC.md`](SOLARIS-VISUAL-SPEC.md), [`COMPONENT-SPECIFICATION.md`](COMPONENT-SPECIFICATION.md), [`ACCESSIBILITY-SPEC.md`](ACCESSIBILITY-SPEC.md), [`SYSTEM-ARCHITECTURE.md`](SYSTEM-ARCHITECTURE.md), [`DOMAIN-MODEL.md`](DOMAIN-MODEL.md), [`DATABASE-DESIGN.md`](DATABASE-DESIGN.md), [`API-CONTRACTS.md`](API-CONTRACTS.md), [`SOLAR-SIMULATION-SPEC.md`](SOLAR-SIMULATION-SPEC.md), [`ANIMATION-LIFECYCLE.md`](ANIMATION-LIFECYCLE.md), [`SECURITY-SPEC.md`](SECURITY-SPEC.md), [`TEST-PLAN.md`](TEST-PLAN.md), [`PERFORMANCE-TEST-PLAN.md`](PERFORMANCE-TEST-PLAN.md), [`MANUAL-ACCEPTANCE-CHECKLIST.md`](MANUAL-ACCEPTANCE-CHECKLIST.md)
