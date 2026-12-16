---
id: FEAT-AGX-DOMAIN
title: "SOLARIS Agent Galaxy — Unified Domain & Binding Model"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Unified Domain & Binding Model

Defined in `packages/platform-contracts/src/index.ts` and mapped to Three.js presentation structures in `apps/desktop/src/workspace/galaxy/domain/`.

## Core Entities

1. **`AgentProfile`**
   - Flexible `role: string` (defaulting safely when absent; never hardcoded `"Active Companion (Repository)"`).
   - Lifecycle fields: `status` (`"active" | "archived"`), `archivedAt`, `isActive`, `galaxyLayout?: AgentGalaxyLayoutMetadata`.
   - Detailed bindings: `skillBindings?: AgentSkillBinding[]`, `toolBindings?: AgentToolBinding[]` alongside compatibility IDs (`associatedSkillIds`, `associatedToolIds`, `associatedRuleIds`).

2. **`AgentToolBinding`**
   - `{ id, agentId, toolId, enabled, priority, confirmationPolicy: "inherit" | "always", createdAt, updatedAt }`
   - Enables per-agent tool enablement and stricter confirmation escalation without altering or duplicating `ToolItem`.

3. **`AgentSkillBinding`**
   - `{ id, agentId, skillId, enabled, priority, position, instructionOverride?, createdAt, updatedAt }`
   - Separates shared `SkillItem` definitions (`source`, `version`, `globalLibraryStatus`) from per-agent activation state.

4. **`ToolItem` Execution Classification**
   - Distinguishes `executionSource`: `"f08-companion" | "f13-solaris" | "plugin-mcp" | "metadata-only"`.
   - `handlerAvailable: boolean` and `status`: `"ready" | "needs-config" | "disabled" | "not_executable" | "restricted"`.

5. **`RuleItem`**
   - `scope: "global" | "agent"` with `applicableAgentId` cleared (`NULL`) for Global Rules.
   - Deterministic sorting: `priority ASC, CASE WHEN scope = 'global' THEN 0 ELSE 1 END ASC, created_at ASC, id ASC`.

6. **Versioning, Templates & Audit**
   - `AgentConfigVersion`, `AgentTemplate`, and `AgentAuditEvent` track snapshots, reusable blueprints, and security/lifecycle audit records.
