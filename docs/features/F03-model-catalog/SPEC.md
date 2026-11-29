---
id: FEAT-003
title: "F03 — Model Catalog and Parameters"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F03 — Model Catalog and Parameters

## 1. Functional Scope & Purpose
F03 maintains the catalog of supported AI models per provider, verifies model availability via live connection tests, and enables instant per-agent and in-chat model selection.

## 2. Supported Provider Catalog & Discovery
- **Google Gemini**: `gemini-2.5-flash` (default), `gemini-2.5-pro`, `gemini-2.5-flash-lite`, `gemini-2.0-flash`.
- **OpenAI GPT**: `gpt-4o` (default), `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o3`, `o4-mini`.
- **Anthropic Claude**: `claude-3-7-sonnet-latest`, `claude-3-5-sonnet-20241022` (default), `claude-3-5-haiku-20241022`, `claude-3-5-sonnet`.
- **Dynamic Discovery**: When `POST /api/v1/providers/test` succeeds, models returned by the provider's models API are merged with curated defaults and persisted in `user_provider_settings.available_models`.
- **Chat Panel Integration**: Chat header renders provider-grouped model picker displaying provider status (`Key Linked` / `No Key`), search/filter support, and native select fallback.

## 3. Requirements & Acceptance Criteria
- AC-01: Default curated models load immediately for both authenticated and Guest Preview sessions.
- AC-02: Selecting any supported model in Chat updates the active model & provider preference cleanly.
- AC-03: Live provider discovery merges dynamically returned models without dropping fallback defaults.

## Traceability & Cross-References

- **Feature ID**: `F-003` — **Model Catalog & Chat Switcher**

### Related Diagrams
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-COM-003`** (Companion Chat Request & Closed-Loop Tool Execution) — [`diagrams/companion/D-COM-003-chat-workflow.md`](../../../diagrams/companion/D-COM-003-chat-workflow.md)

### Related Documents
- **`FEAT-002`** (F02 — Provider Connections and API Keys) — [`docs/features/F02-provider-connections/SPEC.md`](../F02-provider-connections/SPEC.md)
- **`FEAT-006`** (F06 — Chat and Conversation Manager) — [`docs/features/F06-chat-conversation/SPEC.md`](../F06-chat-conversation/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/src/stores/store.ts`](../../../apps/desktop/src/stores/store.ts)
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../../apps/desktop/src/workspace/views/ChatView.vue)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/companion-ui.spec.ts`](../../../apps/desktop/tests/companion-ui.spec.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../../apps/desktop/tests/conversation-manager.spec.ts)
