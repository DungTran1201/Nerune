---
id: ARC-ACCE-P05
title: "ACCE P05 — Prompt Prefix Stability & Cache Analytics"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P05 — Provider Prompt Caching & Cache Analytics

**Giai đoạn:** P05 (Provider Prompt Caching)  
**Trạng thái:** Đã triển khai & kiểm thử

```mermaid
flowchart LR
    SYS["System Prompt Ordering"] --> S1["1. Stable Context\n(core_prompt + safety_rules + domain_instructions)"]
    S1 --> S2["2. Capability Context\n(agent_instructions + Skills + toolsText)"]
    S2 --> S3["3. Dynamic Context\n(Memory Capsule)"]

    S1 -->|stablePromptPrefix| PY["Python Provider Adapters"]
    PY -->|OpenAI| OA["Tự động prefix cache\nĐọc usage.prompt_tokens_details.cached_tokens"]
    PY -->|Anthropic| AN["Đặt cache_control: ephemeral khi >=1024 chars\nĐọc cache_read_input_tokens & cache_creation_input_tokens"]
    PY -->|Gemini| GM["Đọc input_token_details.cache_read / cached_content_token_count"]
```

- **Nguyên tắc trung thực dữ liệu:** Các trường `cachedPromptTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens` giữ nguyên `undefined`/`None` nếu Provider không trả về; `PromptCacheAnalyticsService.cacheHitRate` trả về `null` khi chưa có dữ liệu cache thực tế từ Provider.
