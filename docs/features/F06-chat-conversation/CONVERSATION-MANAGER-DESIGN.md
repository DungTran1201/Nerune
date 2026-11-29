---
id: FEAT-006-CONV-DESIGN
title: "F06 Design & Implementation Plan — Conversation Manager & Multimodal Chat"
domain: features
owner: system-architect
status: approved
last_updated: 2026-11-29
---

# Conversation Manager — Architecture, SOLID Patterns & Implementation Plan

## 1. Architecture & Design Patterns (SOLID / KISS)
1. **Repository Pattern (`CompanionRepository`)**: Encapsulates SQLite CRUD for `conversations` (`id`, `user_id`, `agent_id`, `title`, `is_pinned`, `title_customized`, `created_at`, `updated_at`) and `chat_messages` (`attachments_json`). Uses additive `ALTER TABLE` startup migrations so existing user DBs upgrade seamlessly with zero data loss, and returns live provider model lists strictly without merging defunct Gemini `2.5/2.0` defaults.
2. **Service / Domain Ownership (`ConversationService` + `UrlContextService`)**:
   - `ConversationService`: Encapsulates `deriveConversationTitle()` (KISS pure function extracting clean title from user prompt or attachment names) and `autoTitleIfDefault()` (only updates when `title_customized === false`).
   - `UrlContextService`: Encapsulates URL normalization, DNS/IP SSRF blocking (IPv4/IPv6 loopback, link-local, RFC1918 private blocks), HTTP timeout, HTML tag stripping, and excerpt truncation.
3. **Strategy / Adapter Pattern (`Attachment` -> Multimodal Provider Serialization)**:
   - Shared `Attachment` processor module (`apps/desktop/src/workspace/chat/attachment-processor.ts`) separates File/DragDrop/Audio/Image/Text normalization from Vue view rendering.
   - `services/ai-runtime/src/ycw_runtime/protocol/langchain_codec.py`, `providers/gemini.py` (`ChatGoogleGenerativeAI`), and `apps/desktop/electron/server/provider-adapters.ts` map `ChatAttachment[]` uniformly with null-safe `toolCalls`/`attachments` coercion and inferred MIME fallbacks.
4. **Component Decomposition (Vue 3)**:
   - `ChatConversationSidebar.vue`: Dedicated collapsible Menubar drawer (New Chat button, Pinned list, Conversations list, inline Rename input, Pin/Unpin toggle, Delete confirmation).
   - `ChatView.vue`: Orchestrates header toggle + expanded Provider Model Picker, drag-and-drop zone, attachment chips (`text`, `image`, `audio`, `url`), live inline prompt URL detection (`#chat-detected-links`), and safe clickable hyperlinks (`tokenizeMessageLinks`, blocking `javascript:`/`data:`) without requiring a separate URL attach popover.

## 2. Database & Contract Migration Steps
1. `packages/platform-contracts/src/index.ts`: Add `ChatAttachmentKind`, `ChatAttachment`, `ConversationSummary`, `ConversationListResponse`; extend `ChatMessage.attachments?` and `StructuredToolCall.thoughtSignature?`.
2. `schemas/ai-runtime/chat-turn.schema.json`: Add `ChatAttachment` schema and `attachments` array on `ChatMessageItem` & `ChatRequestPayload`.
3. `apps/desktop/electron/server/database.ts`: Add idempotent column migrations (`conversations.is_pinned`, `conversations.title_customized`, `chat_messages.attachments_json`).
4. `apps/desktop/electron/server/companion-repository.ts`: Implement `listConversations`, `createConversation`, `updateConversation`, `deleteConversation`, `autoTitleConversation`, extended `listMessages` / `addMessage`.
5. `apps/desktop/electron/server/services/url-context.service.ts` + `routes/conversations.routes.ts` + `routes/chat.routes.ts` (auto-enriches inline `http(s)://` URLs directly from prompts) + `server.ts`.
6. `services/ai-runtime/src/ycw_runtime/` (`protocol/langchain_codec.py`, `protocol/models.py`, `orchestration/agent_runner.py`, `providers/gemini.py`, `openai.py`, `anthropic.py`) + `apps/desktop/electron/server/provider-adapters.ts`, `runtime/python-sidecar-gateway.ts`, `runtime/local-ts-runtime-gateway.ts`.
7. `apps/desktop/src/stores/store.ts` + `AppIcon.vue` + `ChatConversationSidebar.vue` + `ChatView.vue` (direct prompt link auto-detection & safe hyperlink tokenizer) + `attachment-processor.ts`.

## 3. Verification Plan
- **TypeScript Unit & Integration**:
  - Conversation CRUD, pinning, auto-title, delete cascade, DB migration persistence.
  - SSRF URL validation, inline prompt URL auto-extraction & graceful degradation, safe hyperlink XSS tests.
  - Vue UI component tests for `ChatView` & `ChatConversationSidebar` (new chat, rename, pin, delete, file/drag-drop/inline URL link preview, clickable hyperlinks, model selector).
- **Python Sidecar Tests**:
  - Multimodal payload mapping (Gemini inline image/audio via `ChatGoogleGenerativeAI`, OpenAI `image_url`, Anthropic base64 image), `toolCalls=None` + `attachments=None` coercion, and `400`/`401`/`429`/`499`/`504` status normalization.
- **Full Repo Gates**:
  - `pnpm validate:governance`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `py -3.12 -m pytest services/ai-runtime/tests -v`, `pnpm build`, `pnpm test:smoke`, `pnpm test:guest`.
