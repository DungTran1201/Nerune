---
id: ARC-ACCE-P07
title: "ACCE P07 — End-to-End Evaluation Report"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P07 — Evaluation & Optimization Report (P00–P07)

**Nhánh:** `feat/context-management`  
**Trạng thái:** Hoàn thành P00–P07

---

## 1. Kiến trúc ACCE tổng thể (P00–P07)

```mermaid
flowchart TB
    REQ["User Request (chat.routes.ts)"] --> IR["P02: IntentRouterService\n(Deterministic-first, LLM-fallback, Safe Fallback)"]
    IR --> TP["TaskPlan -> ContextPlan"]
    TP --> CCS["P01/P03: ContextComposerService"]
    CCS --> SL["DynamicSkillLoader\n(Available -> Selected -> Loaded Sections)"]
    CCS --> TL["DynamicToolLoader\n(Catalog -> Selected Schemas + Supplemental)"]
    CCS --> PC["P05: Stability Zones\n(Stable -> Capability -> Dynamic)"]
    CCS --> BM["P06: ContextBudgetManager\n(Dynamic Budget + Task-Aware Trim + Overflow Gate)"]
    BM --> GW["AIRuntimeGateway -> Python Sidecar"]
    GW --> PRV["OpenAI / Anthropic / Gemini / Local\n(Provider Prompt Caching & Usage)"]
    GW <--> TE["P04: ToolExecutor + ToolExecutionOptimizer\n(SingleFlight, Cache, Idempotency, Projection)"]
```

---

## 2. Kết quả Benchmark (P00 Baseline vs Full ACCE sau P06)

Đo trực tiếp từ [acce-p07-evaluation.spec.ts](../../apps/desktop/tests/acce-p07-evaluation.spec.ts) trên cùng SQLite schema, Agent, 3 Skills và Tool catalog:

| Nhóm tình huống | Intent khớp | P00 Baseline (Est. Tokens) | Full ACCE (Est. Tokens) | Giảm (%) | Skills Loaded | Tools Loaded |
|---|---|---:|---:|---:|---:|---:|
| `casual` | `true` | 513 | 55 | **89.3%** | 0 | 0 |
| `knowledge` | `true` | 550 | 94 | **82.9%** | 0 | 0 |
| `skill_assisted` | `true` | 553 | 299 | **45.9%** | 1 | 0 |
| `tool_assisted` | `true` | 552 | 173 | **68.7%** | 0 | 1 |
| `memory_related` | `true` | 553 | 97 | **82.5%** | 0 | 0 |
| `multi_intent` | `true` | 596 | 149 | **75.0%** | 1 | 0 |
| `long_context` | `false` | 950 | 516 | **45.7%** | 0 | 0 |
| `ambiguous` (safe fallback) | `true` | 513 | 514 | -0.2% | 3 | 1 |
| `failure_recovery` | `true` | 504 | 504 | 0.0% | 3 | 1 |

- **Intent Classification Accuracy:** `8/9` (`88.9%`) trên bộ 9 nhóm.
- **Ablation Check:** Khi tắt Intent Router trên câu `casual`, chi phí quay về mức baseline đầy đủ (`513` vs `55` est. tokens).
- **Tool Execution Optimization (P04):** `SingleFlight` gộp 2 lời gọi đọc đồng thời thành 1 lần thực thi; TTL cache hit phục vụ lời gọi lặp; `IdempotencyKey` chặn thực thi lặp mutating tool; `ToolResultProjection` phân trang mảng 500 phần tử (>64 KB) xuống 20 phần tử kèm `fullRefId`.
- **Prompt Caching (P05):** `Stable Context` đứng đầu `systemPrompt` với `stablePrefixHash` bất biến; `PromptCacheAnalyticsService` giữ `cacheHitRate = null` khi Provider không trả về dữ liệu cache và tính đúng `0.5` (`750/1500`) khi có `cachedPromptTokens`.

---

## 3. Hạn chế & Rủi ro còn tồn tại

1. Câu lệnh dài dạng mệnh lệnh tiếng Việt không có dấu hỏi (ví dụ `"Tổng hợp lại toàn bộ nội dung vừa trao đổi"`) rơi vào `safe_fallback` (`confidence = 0.45`) thay vì `knowledge_query` nếu chưa gắn `llmClassifier` live.
2. `PromptCacheAnalyticsService` và `ContextBudgetManagerService` đã có unit/integration tests đầy đủ nhưng chưa gắn UI dashboard riêng trong Model Management (ngoài `ContextManagementPanel.vue` đã có).
3. Chưa chạy live benchmark có API key thật lên OpenAI/Anthropic/Gemini để đo `Time to First Token` và `cacheReadInputTokens` thực địa từ cloud API.
