---
id: ARC-ACCE-P00
title: "ACCE P00 — Context Audit & Baseline"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P00 — Audit & Token Baseline Report

**Giai đoạn:** P00 (Audit & Token Baseline)  
**Nhánh:** `feat/acce-p00-p01`  
**Phạm vi:** Nerune Adaptive Context & Capability Engine (ACCE)

---

## 1. Truy vết luồng xử lý End-to-End (User Request → Model Response)

```mermaid
sequenceDiagram
    actor User
    participant ChatRoute as chat.routes.ts
    participant ConvSvc as ConversationService
    participant CtxComp as ContextComposerService
    participant ResSaver as ResourceSaverService
    participant Gateway as PythonSidecarGateway
    participant PyRunner as AgentRunner (Python)
    participant Provider as Provider Adapter

    User->>ChatRoute: POST /api/v1/chat/completions|stream
    ChatRoute->>ConvSvc: recordUserMessage() + getHistoryWindow(12)
    ChatRoute->>CtxComp: prepareContext(userId, agent, rawContent)
    CtxComp->>CtxComp: listRules() + resolveAgentSkills() + retrieval.retrieve() + resolveAgentToolDefinitions()
    CtxComp->>CtxComp: composeSystemPrompt() (gộp tất cả thành 1 chuỗi phẳng)
    ChatRoute->>ResSaver: optimizeChatContext(history, memories, attachments, params)
    ChatRoute->>Gateway: executeChatTurn(systemPrompt, history, rules, skills, memories, tools)
    Gateway->>PyRunner: NDJSON chat_request (gửi cả systemPrompt VÀ các mảng raw)
    PyRunner->>PyRunner: _node_prepare_context() -> compose_system_prompt()
    PyRunner->>Provider: invoke / stream (systemPrompt + messages + tools schema)
    Provider-->>PyRunner: Response + TokenUsage
    PyRunner-->>ChatRoute: chat_complete (usage)
    ChatRoute->>ChatRoute: ModelUsageService.recordUsage()
```

---

## 2. Context Inventory (Kiểm kê thành phần Context hiện tại)

| Thành phần | Nguồn tạo | Nơi nạp vào Model | Điều kiện nạp hiện tại |
|---|---|---|---|
| Core Persona & Role | `ContextComposerService.composeSystemPrompt` | `systemPrompt` | Luôn nạp mỗi lượt |
| Code Artifacts & Three.js Rules | Hardcoded string (~680 chars) | `systemPrompt` | **Luôn nạp mỗi lượt** (kể cả chào hỏi) |
| Agent Instructions | `agent.systemInstructions` | `systemPrompt` | Luôn nạp nếu có |
| Operational Rules | `companionRepo.listRules()` | `systemPrompt` + `req.rules` | Luôn nạp toàn bộ rules đang bật |
| Active Skills | `resolveAgentSkills()` | `systemPrompt` (full `content`) + `req.skills` | **Luôn nạp toàn bộ nội dung mọi skill** |
| Graph Memory Capsule | `AutonomousRetrievalService.retrieve()` | `systemPrompt` + `req.memories` | Truy xuất top-K (8), `maxChars=1900` |
| Tool Descriptions (Text) | `composeSystemPrompt()` | `systemPrompt` | **Nạp dạng text cho mọi tool** |
| Tool Schemas (JSON) | `resolveAgentToolDefinitions()` | `req.tools` → `functionDeclarations` | **Nạp song song với text ở trên** |
| Conversation History | `ConversationService.getHistoryWindow(12)` | `req.history` | Tối đa 12 lượt gần nhất |
| Attachments | `sanitizeIncomingAttachments()` | `req.attachments` | Theo lượt gửi |

---

## 3. Các điểm lãng phí & trùng lặp Token đã phát hiện

1. **Nhân đôi chi phí Tool (`systemPrompt` text + `tools` JSON Schema):** `ContextComposerService.composeSystemPrompt()` liệt kê tên, mô tả, tham số của toàn bộ tool vào `systemPrompt`, đồng thời `PythonSidecarGateway` vẫn gửi `req.tools` để Provider Adapter chuyển thành `functionDeclarations`/`tools` schema.
2. **Nhân đôi dữ liệu qua NDJSON (`TS -> Python`):** `PythonSidecarGateway.executeChatTurn()` gửi đồng thời `systemPrompt` đã biên dịch **và** đầy đủ các mảng `rules`, `skills`, `memories`, `candidateMemories`.
3. **Hardcoded Domain Instructions trên mọi lượt:** Khối hướng dẫn `Code Artifacts` (~680 ký tự, ~170 token ước lượng) nằm cứng trong Core Prompt, tiêu tốn token ngay cả với hội thoại thông thường (`simple`).
4. **Nạp toàn bộ `skill.content` vô điều kiện:** Chưa tách `SkillMetadata` khỏi `SkillContent`; mọi skill gắn với Agent đều bị nhồi toàn bộ nội dung vào `systemPrompt` trên mọi lượt.
5. **Thiếu lớp (Layer) & thiếu bộ đếm chi phí theo thành phần:** Không có `ContextPlan`, không tách `CorePrompt` / `SafetyRules` / `AgentInstructions` / `DomainInstructions`, và `ModelUsageService` chỉ ghi nhận tổng `promptTokens` sau khi provider trả về.
6. **Chưa tách `ToolManifest`:** `ToolExecutor` gộp chung danh mục tool (catalog), sinh JSON schema, và thực thi (`execute`) trong cùng một lớp.

---

## 4. Token Baseline Report (Số liệu đo được vs Ước lượng)

> **Phân biệt phương pháp đo:**
> - **Đo được trực tiếp (Measured):** `promptChars`, `skillCount`, `toolCount`, `historyTurns` từ thực thi `ContextComposerService.prepareContext()` và `ConversationService.getHistoryWindow()` trên SQLite thật trong [acce-p00-baseline.spec.ts](../../apps/desktop/tests/acce-p00-baseline.spec.ts).
> - **Ước lượng (Estimated):** Số token quy đổi bằng hàm `estimateContextTokens()` (~4 ký tự/token ASCII, ~1.8 ký tự/token non-ASCII).

| Scenario | Prompt Chars (Measured) | System Prompt Est. Tokens | Tools Schema Est. Tokens | History Est. Tokens | Total Input Est. Tokens | Skills Loaded | Tools Loaded | History Turns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `simple` | 2,859 | 716 | 110 | 0 | **835** | 3 | 1 | 0 |
| `memory` | 2,859 | 716 | 110 | 51 | **888** | 3 | 1 | 2 |
| `skills` | 2,859 | 716 | 110 | 51 | **891** | 3 | 1 | 2 |
| `tools` | 2,859 | 716 | 110 | 51 | **891** | 3 | 1 | 2 |
| `multi_step` | 2,859 | 716 | 110 | 255 | **1,101** | 3 | 1 | 10 |

**Nhận xét baseline:**
- Với kịch bản `simple` (`"Chào bạn, hôm nay thế nào?"`), 100% chi phí `systemPrompt` (716 tokens) + `toolsSchema` (110 tokens) vẫn bị nạp đầy đủ dù không cần Skills, Tools hay Code/Three.js Domain Instructions.
- Khi tăng số lượng Skills/Tools thực tế (ví dụ 6–12 Solaris tools), chi phí cố định mỗi lượt tăng tuyến tính theo cả `systemPrompt` text lẫn `toolsSchema`.

---

## 5. Danh sách vấn đề cần xử lý ở P01

| ID | Vấn đề | Mục tiêu xử lý trong P01 |
|---|---|---|
| `P00-01` | System prompt gộp phẳng, trộn Core/Safety/Agent/Domain | Tách 4 lớp độc lập: `CorePrompt`, `SafetyRules`, `AgentInstructions`, `DomainInstructions` |
| `P00-02` | Skill nạp toàn bộ content vô điều kiện | Thiết kế `SkillManifest` tách `SkillMetadata` khỏi `SkillContent` |
| `P00-03` | Tool trộn Catalog, Schema và Execution; trùng text + schema | Thiết kế `ToolManifest` tách `ToolCatalogEntry`, `ToolSchemaSpec`, và `ToolExecutionHandler` |
| `P00-04` | `ContextComposerService` không nhận kế hoạch lắp ghép | Tái cấu trúc `ContextComposerService` nhận `ContextPlan` (vẫn giữ tương thích ngược 100%) |
| `P00-05` | Thiếu đo lường chi phí trước khi gọi model | Xây dựng `TokenEstimator` & `ContextCostBreakdown` theo từng thành phần |
| `P00-06` | Hợp đồng TS ↔ Python chưa chuẩn hóa cho `ContextPlan` & cost | Chuẩn hóa DTO trong `@vrm/platform-contracts` và `ycw_runtime/protocol/models.py` |
