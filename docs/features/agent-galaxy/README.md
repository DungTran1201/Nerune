---
id: FEAT-AGX-README
title: "SOLARIS — Andromeda Agent Galaxy Management System"
domain: features
status: verified
last_updated: 2026-12-11
---

# SOLARIS — Andromeda Agent Galaxy Management System

Unifies **Agent Profile (F05)**, **Tools (F08 / F13)**, **Skills (F04)**, and **Rules (F04)** into an interactive, SQLite-backed **Andromeda (M31)-inspired Spiral Galaxy** multi-agent management and conversational execution platform inside the Desktop Workspace (`Agent Galaxy`).

## Documentation Index

### Production Platform Architecture & Design
- [PRODUCTION-ANALYSIS.md](PRODUCTION-ANALYSIS.md) — P00 codebase audit & resolution of Issues A–E (per-agent Skill/Tool bindings, Role, Authorization).
- [PRODUCTION-ROADMAP.md](PRODUCTION-ROADMAP.md) — P00–P10 execution phases & dependency gates.
- [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) — Production module & migration blueprint.
- [FUNCTIONAL-REQUIREMENTS.md](FUNCTIONAL-REQUIREMENTS.md) — Production functional requirements (`FR-01` – `FR-13`).
- [DOMAIN-AND-DATA-MODEL.md](DOMAIN-AND-DATA-MODEL.md) — Unified Agent, Tool Binding, Skill Binding, Rule, Versioning & Template contracts.
- [DATABASE-MIGRATION-PLAN.md](DATABASE-MIGRATION-PLAN.md) — Additive SQLite schema Migration `014_agent_galaxy_production`.
- [API-CONTRACTS.md](API-CONTRACTS.md) — REST endpoints for Multi-Agent CRUD, Bindings, Effective Config, Versioning, Templates & Chat.
- [EFFECTIVE-AGENT-CONFIGURATION.md](EFFECTIVE-AGENT-CONFIGURATION.md) — Single-source `AgentRuntimeResolverService` shared with `ContextComposerService`.
- [CHAT-INTEGRATION.md](CHAT-INTEGRATION.md) — Decoupled Focused/Active/Conversation Agent lifecycle and F08 structured tool calling.
- [TOOL-AUTHORIZATION.md](TOOL-AUTHORIZATION.md) — 13-point `AgentToolAuthorizationService` security gate and ADR-0020 isolation.
- [UX-FLOWS.md](UX-FLOWS.md) — Agent Forge wizard, Workbench, Catalog Assignment, Markdown/Text Import & Inspector flows.

### Spatial 3D Architecture & Verification
- [ARCHITECTURE.md](ARCHITECTURE.md) — Layered architecture (`domain`, `application`, `catalog`, `engine`, `components`, `views`).
- [GALAXY-SPATIAL-ARCHITECTURE.md](GALAXY-SPATIAL-ARCHITECTURE.md) — Andromeda bounds, spiral arm slot placement, and inter-system spacing guarantees.
- [SPIRAL-ARM-GENERATION.md](SPIRAL-ARM-GENERATION.md) — Procedural Galactic Core, spiral arms, dust lanes, nebula, halo, and deep space layers.
- [GALACTIC-ROTATION.md](GALACTIC-ROTATION.md) — Differential rotation $\omega(r)$, `GalacticPositionAnchor` / `LocalStarSystemRoot` decoupling, and simulation clock.
- [CAMERA-AND-LOD.md](CAMERA-AND-LOD.md) — Dual spatial environments, Hyperspace Travel & Return state machines, origin rebasing, and 4-tier LOD.
- [RENDERING-PERFORMANCE.md](RENDERING-PERFORMANCE.md) — Quality tiers (`Performance`, `Balanced`, `Cinematic`), `InstancedMesh` belts, pooled lighting, and honest telemetry policy.
- [DATA-MAPPING.md](DATA-MAPPING.md) — Resource-to-celestial mapping, F08/F13 separation, and 10 Demo Star Systems (`Demo Mode` toggle).
- [3D-RENDERING.md](3D-RENDERING.md) — Keplerian orbital math ($M = E - e \sin E$) and per-system scene graph.
- [TEST-PLAN.md](TEST-PLAN.md) — Automated verification suites and manual acceptance checklist.
- [IMPLEMENTATION-REPORT.md](IMPLEMENTATION-REPORT.md) — Final completion report with verified commands and test results.
