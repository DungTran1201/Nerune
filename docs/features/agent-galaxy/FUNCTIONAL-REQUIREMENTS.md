---
id: FEAT-AGX-FUNC-REQ
title: "SOLARIS Agent Galaxy — Functional Requirements (Production)"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Functional Requirements — Agent Galaxy Production Platform

## 1. Unified Lifecycle & Single Source of Truth
- **FR-01**: SQLite (`CompanionRepository`) is the single source of truth for Agents (`agents`), Skills (`skills`, `agent_skills`), Rules (`rules`), and Tools (`tools`, `agent_tools`).
- **FR-02**: `StarSystemDefinition` is generated on demand from saved Agent records and their bindings (`loadAgentGalaxy({ includeDemoSystems: false, ... })`).
- **FR-03**: Demo fixtures (`10` showcase systems) are completely excluded in Production mode by default and only rendered when `Demo Mode` is explicitly enabled (`#galaxy-demo-mode-toggle`).

## 2. Multi-Agent Management
- **FR-04**: Users can create multiple SQLite-backed Agents (`Create Agent` wizard) with name, flexible `role` text, description, personality, conversational style, system instructions, preferred provider/model, initial skills, initial tools, and behavior preferences.
- **FR-05**: Newly created Agents materialize immediately as incremental Andromeda Star Systems without full `GalaxyScene` teardown.
- **FR-06**: Users can edit Agent Profiles via the Central Star or Workbench `Profile` tab, clone existing Agents, save/apply `AgentTemplate` presets, snapshot/restore `AgentConfigVersion` history, archive/restore Agents, or delete non-last Agents with confirmation.

## 3. Resource Management & Per-Agent Bindings
- **FR-07**: **Tools (Planets & Satellites)** distinguish `f08-companion` (`READY` when handler is registered), metadata-only (`NOT_EXECUTABLE`), and isolated `f13-solaris` catalog entries. Only bound tools appear on an Agent's live Star System.
- **FR-08**: **Skills (Inner Asteroid Belt)** manage per-agent binding state (`enabled`, `priority`, `position`, `instructionOverride`) independently across Agents while keeping Skill definitions in a shared catalog.
- **FR-09**: **Rules (Outer Asteroid Belt)** support `global` (shared Resource ID across all saved systems) and `agent` scopes sorted deterministically by `priority ASC`. Scope transitions require explicit confirmation.
- **FR-10**: Markdown/Text import parsers (`parseMarkdownOrTextSkill`, `parseMarkdownOrTextRule`) parse frontmatter/headings into safe previews without code execution.

## 4. Runtime Resolution, Chat Integration & Authorization
- **FR-11**: **Focused Agent** (`focusedAgentId`), **Active Default Agent** (`activeAgentId`), and **Conversation Agent** (`conversation.agentId`) remain strictly decoupled.
- **FR-12**: `AgentRuntimeResolverService` and `ContextComposerService` share identical prompt composition so the Workbench `Config` preview matches Chat Runtime input.
- **FR-13**: `AgentToolAuthorizationService` enforces server-side user ownership, conversation-agent alignment, tool binding, active binding toggle, F08 handler readiness, and confirmation policies before `ToolExecutor.execute()` runs.
