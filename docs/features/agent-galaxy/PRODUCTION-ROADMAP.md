---
id: FEAT-AGX-PROD-ROADMAP
title: "SOLARIS Agent Galaxy — Production Roadmap (P00–P10)"
domain: features
owner: principal-architect
status: active
last_updated: 2026-12-11
---

# Agent Galaxy Production Roadmap

| Phase | Goal | Completion Gate |
|---|---|---|
| **P00** | Repository & Architecture Audit | `PRODUCTION-ANALYSIS.md`, `PRODUCTION-ROADMAP.md`, `IMPLEMENTATION-PLAN.md` + baseline tests green |
| **P01** | Unified Domain Model | Shared TypeScript contracts in `@vrm/platform-contracts` (`role`, `AgentToolBinding`, `AgentSkillBinding`, `EffectiveAgentConfiguration`, `AgentAuditEvent`, `GalaxyLayoutMetadata`) |
| **P02** | Persistence, Migration & API | Additive SQLite Migration `014`, `CompanionRepository` transactional bindings + ownership validation, `AgentManagementService`, REST endpoints for agent CRUD, bindings, rules, effective-config, and audit |
| **P04** | Effective Agent Configuration | `AgentRuntimeResolverService` shared by Preview API and Chat Runtime; `ContextComposerService` uses per-agent bindings, handler-verified tools, and deterministic rule ordering |
| **P06** | Tool Execution Security & Governance | `AgentToolAuthorizationService`, F08 `ToolExecutor` agent-scoped execution gate, `not_executable` rejection, confirmation policy enforcement, audit logging, ADR-0020 F13 isolation preserved |
| **P05** | Chat Runtime Integration | `Focused` vs `Active Default` vs `Conversation` agent separation, `Start Conversation` from Star System, conversation agent locking, chat header role/model & tool execution/error/confirmation UX |
| **P03 & P08** | Complete Galaxy Management UI & UX | Production-first Overview (search, filters, Demo Mode toggle), Create Agent Wizard, Central Star Profile Editor, Planet Category Workbench, Satellite Tool Inspector (with authorized F08 test flow), Inner Belt Skill Manager (assign/unassign/per-agent toggle/CRUD), Outer Belt Rule Manager (global vs agent scope/priority), Resource Catalog Panel, Effective Config + Prompt Preview tab, incremental Three.js scene sync |
| **P07** | Advanced Resource Management | Skill/Rule Markdown & Text Import with preview/conflict check, Agent Clone & Templates, Configuration Versioning & Snapshot Restore |
| **P09 & P10** | Quality, Regression, Performance & Docs | Unit, integration, security, UI, regression suites; typecheck, prettier lint, production build, Electron smoke test; updated docs & `IMPLEMENTATION-REPORT.md` |

## Dependency Ordering Rules
1. P01 & P02 complete before P04 & P06.
2. P04 & P06 complete before P05 (no chat tool loop without server-side authorization gate).
3. P03 & P08 consume real P02/P04/P05 APIs (no fake CRUD).
4. P07 starts only after core CRUD, bindings, effective config, and chat integration pass verification.
5. F13 SOLARIS remains strictly isolated per ADR-0020.
