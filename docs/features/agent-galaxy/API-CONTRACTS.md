---
id: FEAT-AGX-API
title: "SOLARIS Agent Galaxy — Backend API Contracts"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Backend API Contracts

Registered across `apps/desktop/electron/server/routes/{companion,tools,conversations,chat}.routes.ts`. All routes enforce session authentication and `userId` scoping.

## Agents & Lifecycle
- `GET /api/v1/agents` — Lists non-archived agents (or all when `?includeArchived=true`) with full `skillBindings` and `toolBindings`.
- `POST /api/v1/agents` — Validates & creates an Agent with `role` and initial bindings (verifies owned resource IDs).
- `PATCH /api/v1/agents/:agentId` — Updates profile fields (`role`, `name`, instructions, model, preferences, `galaxyLayout`) and optionally syncs bindings.
- `POST /api/v1/agents/:agentId/active` — Sets `activeAgentId` (Default Agent only).
- `POST /api/v1/agents/:agentId/clone` — Clones profile, bindings, and agent-specific rules without duplicating global rules or catalog definitions.
- `POST /api/v1/agents/:agentId/archive` / `POST /api/v1/agents/:agentId/restore` — Soft lifecycle transitions.
- `DELETE /api/v1/agents/:agentId` — Deletes Agent while blocking deletion of the user's last active agent and preserving shared definitions.

## Effective Configuration, Bindings, Versioning & Audit
- `GET /api/v1/agents/:agentId/effective-config` — Computes `EffectiveAgentConfiguration` via `AgentRuntimeResolverService`.
- `GET|POST /api/v1/agents/:agentId/tools`, `PATCH|DELETE /api/v1/agents/:agentId/tools/:toolId` — Manages `AgentToolBinding`.
- `GET|POST /api/v1/agents/:agentId/skills`, `PATCH|DELETE /api/v1/agents/:agentId/skills/:skillId` — Manages `AgentSkillBinding`.
- `GET|POST /api/v1/agents/:agentId/versions`, `POST /api/v1/agents/:agentId/versions/:versionId/restore` — Configuration snapshots.
- `GET /api/v1/agents/:agentId/audit` — Agent audit trail (`AgentAuditEvent[]`).
- `GET|POST /api/v1/agent-templates`, `DELETE /api/v1/agent-templates/:templateId` — Reusable agent templates.

## Conversations, Tools & Chat Safety
- `PATCH /api/v1/conversations/:id` — Returns HTTP `409 conversation_agent_locked` if attempting to reassign an existing conversation's `agentId`.
- `POST /api/v1/chat` — Uses `ConversationService.resolveConversationAndAgent()` (`409 conversation_agent_mismatch` on cross-agent attempts) and invokes F08 tools with `{ agentId, conversationId }` under `requireAgentBinding: true`.
- `POST /api/v1/tools/execute` — Enforces `AgentToolAuthorizationService` whenever `agentId`/`conversationId` is supplied or binding is required.
