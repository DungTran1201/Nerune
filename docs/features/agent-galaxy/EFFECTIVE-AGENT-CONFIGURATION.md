---
id: FEAT-AGX-EFFECTIVE-CONFIG
title: "SOLARIS Agent Galaxy — Effective Agent Configuration Resolution"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Effective Agent Configuration Resolution

Implemented in `apps/desktop/electron/server/services/agent-runtime-resolver.service.ts` and displayed in `apps/desktop/src/workspace/components/galaxy/EffectiveConfigInspector.vue`.

## Design Principle: One Resolution Path
`AgentRuntimeResolverService` invokes `ContextComposerService.composeSystemPrompt()` directly with the exact filtered resources used during live chat turns:
1. **Profile**: Name, `role`, personality, conversational style, and `systemInstructions`.
2. **Skills**: `activeSkills` filtered by `AgentSkillBinding.enabled === true` (and library enabled), with optional per-agent `instructionOverride` applied cleanly.
3. **Rules**: `effectiveRules` ordered deterministically by `priority ASC, scope ('global' first), created_at ASC, id ASC`, including all active `global` rules and active `agent` rules matching `agent.id`.
4. **Tools**:
   - `allowedTools`: Bound tools where `binding.enabled`, `tool.enabled`, `tool.status === "ready"`, `executionSource === "f08-companion"`, and `toolExecutor.hasHandler(tool.id)` is true.
   - `ineligibleTools`: Bound tools excluded from Chat (`binding_disabled`, `tool_disabled`, `not_executable`, `needs_config`, `restricted`) surfaced transparently in UI with remediation reasons.
5. **Provider & Validation**: Evaluates connected cloud providers / local GGUF readiness via `AuthService` and `LocalModelManagerService`, emitting structured `validationErrors` / `warnings` when offline or unconfigured.
