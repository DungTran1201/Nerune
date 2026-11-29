---
id: QUAL-TEST-PLAN
title: Execution Test Plan & ID-Tagged Verification Matrix
domain: quality
status: verified
owner: test-engineer
last_verified: 2026-11-29
---

# Execution Test Plan & Test Case Registry (`QUAL-TEST-PLAN`)

## 1. Automated Verification Commands
```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
pnpm validate:governance
pnpm lint
pnpm typecheck
pnpm test
py -3.12 -m pytest services/ai-runtime/tests -v
pnpm build
pnpm test:smoke
pnpm test:guest
```
Detailed benchmark results & manual UI checklist live in [`reports/AI-RUNTIME-TEST-AND-BENCHMARK-PLAN.md`](reports/AI-RUNTIME-TEST-AND-BENCHMARK-PLAN.md).

## 2. Unit Test Registry (`UT-*` — Pure Logic, Codecs, Validators, Tokenizers)

| Test ID | Scope / Function | Condition & Strict Assertion | Source Suite |
|---|---|---|---|
| `UT-AI-CODEC-01` | `to_langchain_messages` (`langchain_codec.py`) | Assistant history containing `toolCalls=None` and `attachments=None` coerces safely to `[]` (no `TypeError: 'NoneType' object is not iterable`). | `services/ai-runtime/tests/test_multimodal_attachments.py` |
| `UT-AI-CODEC-02` | `to_langchain_messages` & `_infer_mime_type` | Image/audio attachments lacking explicit `mimeType` infer valid MIME (`image/png`, `audio/wav`, etc.) and produce `image_url` / `media` blocks cleanly. | `services/ai-runtime/tests/test_multimodal_attachments.py` |
| `UT-AI-CODEC-03` | `extract_visible_text` | Filters internal Gemini `{"type": "thinking", ...}` blocks so hidden reasoning never leaks into user chat replies. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `UT-AI-MEM-01` | `MemoryRetriever.rank_and_compress` | Scores lexical + semantic vector overlap (`strategy="hybrid"`), caps output strictly `<= maxChars`. | `services/ai-runtime/tests/test_agent_tool_calling_and_memory.py` |
| `UT-CHAT-TITLE-01` | `deriveConversationTitle` | Derives concise <= 52-char title from user prompt, or from attachment summary when prompt is blank. | `apps/desktop/tests/conversation-manager.spec.ts` |
| `UT-CHAT-LINK-01` | `tokenizeMessageLinks` (`ChatView.vue`) | Splits inline `http://` & `https://` links cleanly (stripping trailing punctuation `.,;:!?)`), ignores malformed URLs. | `apps/desktop/tests/conversation-manager.spec.ts` |
| `UT-ATT-CLASS-01` | `classifyAttachmentKind` | Accurately classifies text/code, images, audio files, and document edge cases within byte/char budgets. | `apps/desktop/tests/conversation-manager.spec.ts` |
| `UT-LOG-01` | `redact_sensitive` & `StructuredLogger` | Masks `apiKey`, `authorization`, `Bearer`, `sk-*`, `AIza*` as `[REDACTED]`, omits `dataBase64` lengths, respects `YCW_LOG_FORMAT=json` & `NO_COLOR`. | `services/ai-runtime/tests/test_protocol_and_redaction.py`, `apps/desktop/tests/provider-security-tool-loop.spec.ts` |
| `UT-VRM-01` | Blink, Pose & Stage Lifecycle state | Separates `stageVisible`, `animationPaused`, `clickThrough`; VRM 7-stage load disposes old avatar strictly after replacement succeeds. | `apps/desktop/tests/vrm-blink.spec.ts`, `apps/desktop/tests/vrm-pose.spec.ts`, `apps/desktop/tests/stage-lifecycle.spec.ts` |

## 3. Mock & Fault-Injection Test Registry (`MT-*` — MockTransport & Local HTTP/SSE Servers)

| Test ID | Target Component | Mock Scenario & Expected Status / Code | Source Suite |
|---|---|---|---|
| `MT-GEM-LC-01` | `GeminiProviderAdapter` (`ChatGoogleGenerativeAI`) | Live SSE deltas + native structured `functionCall` extraction + `x-goog-api-key` header only (zero `?key=` query param). | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `MT-GEM-SCHEMA-01` | `GeminiProviderAdapter` | Strips unsupported JSON Schema `"default"` from `functionDeclarations` parameters. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `MT-GEM-ERR-400` | `GeminiProviderAdapter.generate_chat` | Empty `model=""` raises `400 invalid_request` immediately (**zero hardcoded `2.5/2.0` fallback**); empty `/models` returns `[]`. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `MT-GEM-ERR-401` | `map_gemini_exception` & `GeminiAdapter` | Non-auth HTTP `400 INVALID_ARGUMENT` -> `400 invalid_request`; key error `400`/`401`/`403` -> `401 provider_auth_error`. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py`, `apps/desktop/tests/provider-security-tool-loop.spec.ts` |
| `MT-GEM-ERR-429` | `GeminiProviderAdapter.generate_chat` | HTTP `429 RESOURCE_EXHAUSTED` maps to `429 rate_limit_exceeded` (`retryable=True`). | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `MT-GEM-SIG-01` | `ChatGoogleGenerativeAI` + LangGraph `AgentRunner` | Multi-turn `functionCall` preserves `thoughtSignature` across Turn 1 SSE -> `AIMessage` -> `ToolMessage` -> Turn 2 JSON payload; skips `thought: true` text. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py`, `services/ai-runtime/tests/test_agent_tool_calling_and_memory.py` |
| `MT-GEM-MM-01` | `GeminiProviderAdapter` multimodal | Serializes `text`, `url`, `image/png` (`inlineData`), and `audio/wav` (`inlineData`) cleanly over `MockTransport`. | `services/ai-runtime/tests/test_multimodal_attachments.py` |
| `MT-LG-MM-01` | LangGraph `RuntimeManager` + `AgentRunner` | Streaming turn with prior `assistant` history (`toolCalls=None`, `attachments=None`) + image + URL attachment succeeds with zero `500/502` error. | `services/ai-runtime/tests/test_multimodal_attachments.py` |
| `MT-PY-TIMEOUT-01` | `RuntimeManager._run_isolated_request` | Provider exceeding `timeoutMs` aborts via `asyncio.wait_for` and emits NDJSON `error` (`code="provider_timeout", httpStatus=504`). | `services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py` |
| `MT-PY-CONC-01` | `RuntimeManager` concurrency & isolation | Enforces bounded `Semaphore` + queue (`503 runtime_overloaded`), cancels targeted `r1` (`499 request_cancelled`) without harming concurrent `r2`, isolates exceptions (`500 internal_error` -> `502`). | `services/ai-runtime/tests/test_runtime_lifecycle_and_concurrency.py` |
| `MT-OAI-STR-01` | `OpenAIProviderAdapter` SSE | Reassembles chunked `tool_calls` delta fragments and token usage accurately. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `MT-ANT-STR-01` | `AnthropicProviderAdapter` SSE | Accumulates `content_block_delta` `input_json_delta` tool arguments + text + usage. | `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |

## 4. Integration & End-to-End Test Registry (`IT-*`, `E2E-*`)

| Test ID | Scope / Workflow | Condition & Expected Behavior | Source Suite |
|---|---|---|---|
| `IT-CHAT-EMPTY-01` | `POST /api/v1/chat/completions` | Blank `message` with empty `attachments` rejected with `400 empty_message`. | `apps/desktop/tests/chat-streaming-tools.spec.ts` |
| `IT-CHAT-URL-01` | Inline prompt URL extraction (`chat.routes.ts`) | Prompt containing `https://...` auto-enriches webpage context (or silently skips SSRF-blocked `127.0.0.1` URLs) without failing chat turn (`200 OK`). | `apps/desktop/tests/chat-streaming-tools.spec.ts` |
| `IT-CHAT-SSE-01` | `/api/v1/chat/stream` + `cancel` | Streams `meta` -> `delta` -> `done` (`200 OK`); `/cancel` returns clean abort; queue saturation returns `503 runtime_overloaded`. | `apps/desktop/tests/chat-streaming-tools.spec.ts` |
| `IT-PROV-LIVE-01` | `CompanionRepository.listProviderSettings` | Stored live `/models` list is returned cleanly without re-injecting dead `gemini-2.5/2.0` defaults. | `apps/desktop/tests/provider-chat-runtime.spec.ts` |
| `IT-PY-E2E-01` | Node `PythonSidecarGateway` <-> OS subprocess | Real Python process handshake, SSE streaming, tool call mediation, `requiresConfirmation` block, cancellation, and automatic respawn after `SIGKILL` crash (`503` -> recovery). | `apps/desktop/tests/python-sidecar-integration.spec.ts`, `services/ai-runtime/tests/test_ndjson_e2e_process.py` |
| `IT-DB-PERSIST-01` | SQLite WAL & migrations | Conversations (`is_pinned`, `title_customized`), messages (`attachments_json`), agents, rules, skills, memories survive DB close & reopen. | `apps/desktop/tests/companion-storage.spec.ts` |
| `E2E-COMP-01` | Full Companion Lifecycle | Registration -> agent/rules/skills/memory setup -> chat turn -> multi-user isolation -> cascade account deletion. | `apps/desktop/tests/companion-e2e-flow.spec.ts` |
| `E2E-UI-CHAT-01` | Vue `ChatView` & `ChatConversationSidebar` | New conversation, auto-title, pin, rename, delete, inline URL detection, safe hyperlink rendering, unclipped provider model picker switch. | `apps/desktop/tests/conversation-manager.spec.ts` |

## 5. Security & Vulnerability Test Registry (`SEC-*`)

| Test ID | Attack Vector / Vulnerability Guard | Strict Assertion | Source Suite |
|---|---|---|---|
| `SEC-XSS-01` | `javascript:` / `data:` URL injection in chat bubble | `tokenizeMessageLinks` only upgrades `http://` & `https://`; `javascript:alert(1)` never renders an `<a>` tag and `v-html` is never used. | `apps/desktop/tests/conversation-manager.spec.ts` |
| `SEC-SSRF-01` | Localhost / Loopback / Cloud Metadata URL (`127.0.0.1`, `::1`, `169.254.169.254`, `10.0.0.1`, `file://`) | `validatePublicHttpUrl` & `POST /api/v1/chat/fetch-url` block request (`400 url_fetch_failed`); inline prompt SSRF attempts never probe internal ports. | `apps/desktop/tests/conversation-manager.spec.ts`, `apps/desktop/tests/chat-streaming-tools.spec.ts` |
| `SEC-CSRF-01` | Unauthenticated (`401`) or missing/invalid `X-CSRF-Token` (`403`) | Protected mutating endpoints reject requests before accessing DB or decrypting API keys. | `apps/desktop/tests/auth.spec.ts`, `docs/security/identity-and-account-management/09-test-plan.md` |
| `SEC-KEY-01` | API Key Vault & Log / URL Leakage | AES-256-GCM + `safeStorage`; keys sent exclusively in headers (never `?key=`); `YCW_LOG_FORMAT=json` & pretty stderr scrub all secrets; `YcwProviderChatModel` clears ephemeral `_api_key` in `finally`. | `apps/desktop/tests/crypto-security.spec.ts`, `services/ai-runtime/tests/test_protocol_and_redaction.py`, `services/ai-runtime/tests/test_provider_adapters_and_streaming.py` |
| `SEC-TOOL-01` | Unauthorized / Confiscated Tool Execution from LLM/Python | Unknown tools (`unknown_tool`), disabled tools (`tool_disabled`), schema mismatch (`invalid_arguments`), unconfirmed `requiresConfirmation` (`confirmation_required`), 5s `execution_timeout`, and 64KB output truncation are strictly enforced by TS `ToolExecutor`. | `apps/desktop/tests/tool-executor.spec.ts`, `apps/desktop/tests/provider-security-tool-loop.spec.ts`, `apps/desktop/tests/python-sidecar-integration.spec.ts` |

## Traceability & Cross-References
- **Master Catalog**: [`DOC-TRACE-MASTER`](../TRACEABILITY-INDEX.md)
- **Taxonomy**: [`QA-TEST-TAXONOMY`](TEST-TAXONOMY.md)
- **Security Test Plan**: [`SEC-IAM-09`](../security/identity-and-account-management/09-test-plan.md)
- **Related Diagrams**: [`D-AI-001`](../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md), [`D-AI-002`](../../diagrams/ai-runtime/D-AI-002-node-python-communication.md), [`D-AI-003`](../../diagrams/ai-runtime/D-AI-003-streaming-sequence.md), [`D-COM-003`](../../diagrams/companion/D-COM-003-chat-workflow.md)
