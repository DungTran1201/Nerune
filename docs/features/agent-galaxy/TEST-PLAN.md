---
id: FEAT-AGX-TESTS
title: "SOLARIS Agent Galaxy Production — Test Plan & Acceptance Matrix"
domain: features
status: verified
last_updated: 2026-12-11
owner: system-architect
---

# Agent Galaxy Production Test Plan & Acceptance Matrix

## 1. Automated Verification Suites

| Suite | Scope | Key Assertions Verified |
|---|---|---|
| `apps/desktop/tests/agent-galaxy-production.spec.ts` | P01–P07 Backend Domain, Persistence, Effective Config, AuthZ & Versioning | Flexible `role`, `cloneAgent`, `archiveAgent`/`restoreAgent`, last-agent deletion guard, per-agent `AgentSkillBinding` enable/disable without affecting siblings, `unbindSkill` catalog preservation, Global vs Agent-specific Rules + deterministic priority, byte-for-byte `AgentRuntimeResolverService` === `ContextComposerService` parity, `AgentToolAuthorizationService` blocking `not_executable`/`tool_not_bound`/`tool_disabled`/`confirmation_required`/`permission_denied` (spoofed `conversationId`), `ConversationAgentMismatchError`, cross-user isolation, `AgentConfigVersion` snapshot/restore, and `AgentTemplate` CRUD. |
| `apps/desktop/tests/galaxy-domain-mapping.spec.ts` | Spatial Mapping, Production Mode, Safe Import Parsing | Default `includeDemoSystems: false` excludes DEMO systems, empty `associatedSkillIds` yields `0` skills, catalog tools stay excluded until bound, `Demo Mode` renders `10+` distinct Star Systems cleanly, Markdown/Text import parses safely with conflict detection. |
| `apps/desktop/tests/galaxy-ui.spec.ts` | Unified UI, Production vs Demo Toggle, Focus vs Active Isolation | Consolidated `#nav-tab-galaxy`, Production Overview (`#galaxy-create-agent-btn`, search/filter, `#galaxy-demo-mode-toggle`), Demo toggle reveals 10 read-only systems cleanly, `Focused Agent` never mutates `Active Default Agent`, Effective Config tab (`#galaxy-effective-config`), and live Skill sync without duplicate asteroids. |
| `apps/desktop/tests/galaxy-simulation-sync.spec.ts` | Andromeda Rendering, Dual Environment, Hyperspace, Incremental Scene Sync | Quality tiers, Hyperspace FSM, Local rebasing, `InstancedMesh` sync. |
| Backend Regression (`companion-*`, `tool-executor`, `provider-security-tool-loop`, `chat-streaming-tools`, `conversation-manager`, `solaris-*`, `model-manager`, `migration-*`) | End-to-End Companion, Migrations 001–014, F08 Security & F13 Isolation | Migration `014_agent_galaxy_production` compatibility, F08/F13 ADR-0020 isolation, streaming tool execution, and conversation locks. |

## 2. Manual Desktop Verification Checklist
- [ ] Launch full Electron desktop window (`pnpm dev`), sign in, create an Agent via `#galaxy-create-agent-btn`, inspect its newly spawned Star System in Andromeda, and start a conversation (`#workbench-start-chat-btn`).
- [ ] Trigger an F08 tool requiring confirmation inside `ChatView` and verify confirmation / completion UX.
