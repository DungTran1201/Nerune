---
id: ARC-ACCE-P02
title: "ACCE P02 — Intent & Task Router"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P02 — Intent & Task Router Architecture

**Giai đoạn:** P02 (Intent & Task Router)  
**Nhánh:** `feat/acce-p02-intent-router`  
**Trạng thái:** Đã triển khai & kiểm thử

---

## 1. Kiến trúc và vị trí tích hợp

`IntentRouterService` chạy tại **TypeScript Control Plane** ngay trước `ContextComposerService.prepareContext()` trong luồng `chat.routes.ts`:

```mermaid
flowchart LR
    REQ["User Message\n(chat.routes.ts)"] --> META["SkillMetadata[] +\nToolCatalogEntry[]\n(Không đọc content/schema)"]
    META --> ROUTER["IntentRouterService.route()\n(Deterministic-first)"]
    ROUTER -->|Confidence >= 0.65| PLAN["TaskPlan"]
    ROUTER -->|Ambiguous < 0.65| LLM{"Optional LLM\nClassifier\n(Bounded Timeout)"}
    LLM -->|OK >= 0.55| PLAN
    LLM -->|Timeout / Error / None| SAFE["Safe Fallback\n(DEFAULT_CONTEXT_PLAN)"]
    SAFE --> PLAN
    PLAN -->|taskPlanToContextPlan| COMP["ContextComposerService\n.prepareContext()"]
    COMP -->|memoryPolicy = full| MEM["AutonomousRetrievalService\n+ attention_router.py"]
    COMP --> GW["AIRuntimeGateway\n(NDJSON + ToolExecutor Gate)"]
```

- **Tại sao đặt ở TypeScript Control Plane trước `prepareContext()`:**
  1. Truy cập trực tiếp `SkillMetadata` và `ToolCatalogEntry` trong bộ nhớ/SQLite mà không tốn thêm round-trip IPC sang Python.
  2. Định tuyến tất định (<1ms) cho các trường hợp rõ ràng trước khi tốn chi phí truy vấn Graph Memory hoặc biên dịch Prompt.
  3. Không thay thế `attention_router.py` (Memory Attention Router vẫn giữ nguyên trách nhiệm post-turn memory routing) và không chạm vào cơ chế phân quyền/xác nhận của `ToolExecutor`.

---

## 2. Các loại Intent & nguyên tắc định tuyến

| Intent (`IntentCategory`) | Đặc điểm nhận diện | Chính sách Context & Capability |
|---|---|---|
| `casual_conversation` | Chào hỏi, cảm ơn, xã giao ngắn | `memoryPolicy = "skip"`, `requiredSkillIds = []`, `candidateToolIds = []`, `includeDomainInstructions = false`, `includeToolTextSummary = false` |
| `knowledge_query` | Hỏi đáp, giải thích, phân tích | `memoryPolicy = "minimal"`, chỉ bật `domain_instructions` nếu có từ khóa code/HTML/3D |
| `action_request` | Yêu cầu hành động, khớp từ khóa hoặc `ToolCatalogEntry` | `executionPolicy.allowTools = true`, `preserveConfirmationGate = true`, nạp `candidateToolIds` |
| `skill_assisted_task` | Yêu cầu chuyên môn khớp `SkillMetadata` | Nạp `requiredSkillIds` ở mức metadata |
| `memory_related` | Hỏi/ghi nhớ sở thích, thông tin cá nhân | `memoryPolicy = "full"` (ủy quyền cho `AutonomousRetrievalService` & `attention_router.py`) |
| `multi_intent_task` | Chứa ≥ 2 ý định thực chất khác nhau | Tách thành `subtasks[]` có thứ tự (`1..N`) và hợp nhất `requiredSkillIds` / `candidateToolIds` |

---

## 3. Hợp đồng `TaskPlan` & đồng bộ TS ↔ Python

- **TypeScript (`packages/platform-contracts/src/acce.ts`):** `IntentCategory`, `TaskRoutingSource`, `MemoryPolicyMode`, `TaskSubtask`, `TaskPlan`.
- **Shared Mapper (`packages/shared/src/token-estimator.ts`):** `taskPlanToContextPlan(taskPlan)` chuyển đổi `TaskPlan` thành `ContextPlan` cho `ContextComposerService`.
- **Python (`services/ai-runtime/src/ycw_runtime/protocol/models.py`):** `TaskSubtaskSpec`, `TaskPlanSpec`, và trường `taskPlan: TaskPlanSpec | None = None` trên `ChatRequestPayload`.

---

## 4. Tác động đến lượng Context cần nạp

- Với câu chào hỏi thông thường (`casual_conversation`, ví dụ `"Chào bạn, hôm nay thế nào?"`):
  - **Trước P02:** Nạp toàn bộ Skills, Tools, Tool Text Summary, Domain Instructions (`Code Artifacts`) và Memory Capsule.
  - **Sau P02:** `requiredSkillIds = []`, `candidateToolIds = []`, `memoryCapsule = null`, `domainInstructionsTokens = 0`, `toolsTextTokens = 0`, `skillsTokens = 0` — loại bỏ hoàn toàn phần Context dư thừa mà vẫn giữ nguyên `core_prompt`, `safety_rules`, và `agent_instructions`.
- Với yêu cầu phức tạp (`multi_intent_task`) hoặc mơ hồ (`safe_fallback`): giữ đầy đủ năng lực cần thiết, không cắt giảm làm suy giảm chất lượng xử lý.
