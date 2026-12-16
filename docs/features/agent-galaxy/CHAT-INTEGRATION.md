---
id: FEAT-AGX-CHAT
title: "SOLARIS Agent Galaxy — Chat Runtime Integration"
domain: features
status: implemented
last_updated: 2026-12-11
owner: system-architect
---

# Chat Runtime Integration

Integrated across `store.ts`, `ChatView.vue`, `ConversationService`, `ContextComposerService`, and `chat.routes.ts` without introducing a duplicate chat loop.

## State Separation
- **Focused Agent (`store.state.focusedAgentId`)**: Tracks whichever saved Star System the user is inspecting in Agent Galaxy. Selecting or focusing a system NEVER mutates `activeAgentId` or an open conversation's agent.
- **Active Default Agent (`store.state.activeAgentId`)**: Used only when starting a generic new conversation without specifying an explicit agent.
- **Conversation Agent (`conversation.agentId`)**: Persisted per conversation in SQLite. Locked against mid-thread reassignment (`PATCH /api/v1/conversations/:id` rejects reassignment with HTTP `409 conversation_agent_locked`).

## Start Conversation Flow
1. Clicking `Start Conversation` in Star System Workbench, Profile Inspector, or Overview opens/creates a conversation bound to that exact `agentId` (`store.startConversationWithAgent(agentId)`) and switches to Chat.
2. `ChatView.vue` header renders the active Conversation Agent (`name`, `role`, `preferredProvider / preferredModel`).
3. `POST /api/v1/chat` resolves `{ conversationId, agent }` on the backend (`ConversationService.resolveConversationAndAgent`), builds effective context using `ContextComposerService`, executes bound F08 structured tool calls under `AgentToolAuthorizationService` (`requireAgentBinding: true`), and records structured `toolExecutions` on `ChatMessage`.
4. Demo fixtures are strictly excluded from SQLite, `ContextComposerService`, and `ToolExecutor`.
