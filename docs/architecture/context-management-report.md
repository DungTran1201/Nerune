---
id: ARC-CTX-MGT
title: "Context Management Engine Architecture Report"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# Báo Cáo Kiến Trúc & Triển Khai: Context Management trong Nerune

**Phiên bản:** 1.0  
**Nhánh triển khai:** `feat/context-management`  
**Trạng thái:** Đã triển khai & kiểm thử (Database, Backend, AI Runtime integration, Model Management UI, Migration & Tests)

---

## 1. Tổng quan kiến trúc

### Mục tiêu
Tính năng **Context Management** được tích hợp trực tiếp vào phân hệ **Model Management** của Nerune nhằm trích xuất, nén có cấu trúc, lưu trữ snapshot theo phiên bản và lắp ghép ngữ cảnh hội thoại theo ngân sách token trước khi gửi đến **AI Runtime** (`AIRuntimeGateway` / Python Sidecar), giúp giảm lượng token tiêu thụ mà vẫn bảo toàn các thông tin cốt lõi (**Goals**, **Decisions**, **Constraints**, **Facts**) cùng mã truy xuất nguồn (`sourceMessageIds`).

### Phạm vi
- **Trong phạm vi:**
  - Cấu hình Context Management tích hợp trong **Model Management** (`ConnectionsView.vue` + `ContextManagementPanel.vue`) với 3 tầng ưu tiên: `Conversation Override → Model Configuration → Global Default`.
  - Engine xử lý ngữ cảnh phía TypeScript Control Plane (`ContextManagementEngine`): Extractor, Compressor, Snapshot Storage, Assembler.
  - Lưu trữ cấu hình và snapshot trong SQLite (`vrm.db`) thông qua Migration `017_context_management`.
  - Tích hợp vào luồng xử lý chat (`chat.routes.ts`) với cơ chế bật/tắt an toàn và kiểm soát tổng token cùng `systemPrompt`, `tools` và **Graph Memory Networks**.
- **Ngoài phạm vi (theo nguyên tắc kiến trúc):**
  - Không triển khai dưới dạng một Agent Tool độc lập.
  - Không thay đổi, ghi đè hoặc xóa dữ liệu của `chat_messages` (lịch sử gốc) hay **Graph Memory Networks** (`AutonomousMemoryEngine`).

### Các thành phần và trách nhiệm

| Thành phần | Vị trí | Trách nhiệm |
|---|---|---|
| `ContextManagementPanel.vue` | Frontend (`workspace/components/`) | Giao diện cấu hình Master Toggle, Steps, Token Budget, Strategy, Incremental Compression, Preservation Rules và 3 tầng scope trong Model Management. |
| `useAppStore` | Frontend (`stores/store.ts`) | Quản lý state `contextManagement` và gọi API `/api/v1/models/context-config`. |
| `handleProvidersRoutes` | Backend (`routes/providers.routes.ts`) | Cung cấp REST API đọc/ghi/xóa cấu hình Context Management và xem/rebuild snapshot. |
| `ContextConfigService` | Backend (`services/context-management/`) | Lưu trữ cấu hình theo scope và phân giải cấu hình hiệu lực theo thứ tự ưu tiên. |
| `ConversationExtractorService` | Backend (`services/context-management/`) | Trích xuất `chat_messages` theo `conversationSteps` hoặc trích xuất tăng dần từ `last_message_id`. |
| `ContextCompressorService` | Backend (`services/context-management/`) | Trích xuất và nén ngữ cảnh thành `StructuredContextPayload` (Goals, Decisions, Constraints, Facts) kèm `sourceMessageIds`. |
| `ContextSnapshotService` | Backend (`services/context-management/`) | Lưu snapshot theo phiên bản trong SQLite, phát hiện snapshot lỗi thời (`is_stale`, `config_hash`), cập nhật tăng dần và khôi phục khi snapshot hỏng. |
| `ContextAssemblerService` | Backend (`services/context-management/`) | Tính toán ngân sách token tổng thể (System Prompt, Tools, Graph Memory, Context) và lắp ghép `AssembledContextPackage`. |
| `handleChatRoutes` | Backend (`routes/chat.routes.ts`) | Kiểm tra Master Toggle: bật thì dùng `ContextAssemblerService`, tắt thì quay về `ConversationService.getHistoryWindow(12)`. |

---

## 2. Sơ đồ kiến trúc (Component Diagram)

```mermaid
flowchart TB
    subgraph UI["Frontend (Vue 3 + Pinia)"]
        MM["ConnectionsView.vue\n(Model Management)"]
        CMP["ContextManagementPanel.vue"]
        STORE["useAppStore\n(stores/store.ts)"]
        MM --> CMP
        CMP --> STORE
    end

    subgraph CP["TypeScript Control Plane (Electron Server)"]
        PR["providers.routes.ts\n(/api/v1/models/context-*)"]
        CR["chat.routes.ts\n(/api/v1/chat/completions|stream)"]
        CC["ContextComposerService\n(System Prompt + Tools)"]
        CS["ConversationService\n(getHistoryWindow)"]

        subgraph CME["ContextManagementEngine"]
            CFG["ContextConfigService"]
            EXT["ConversationExtractorService"]
            COMP["ContextCompressorService"]
            SNAP["ContextSnapshotService"]
            ASM["ContextAssemblerService"]
            ASM --> EXT
            ASM --> COMP
            ASM --> SNAP
        end

        GMN["AutonomousMemoryEngine\n(Graph Memory Networks)"]
    end

    subgraph DB["SQLite (vrm.db - WAL)"]
        T1["chat_messages\n(Raw History - Read Only)"]
        T2["context_management_configs"]
        T3["conversation_context_snapshots"]
        T4["memory_claims / memory_neurons\n(Graph Memory)"]
    end

    subgraph RT["AI Runtime"]
        GW["AIRuntimeGateway\n(Python Sidecar / Adapters)"]
    end

    STORE -->|HTTP + CSRF| PR
    PR --> CFG
    PR --> SNAP
    CR --> CFG
    CR --> CC
    CC -->|Read Only| GMN
    GMN --> T4
    CR -->|Enabled = true| ASM
    CR -->|Enabled = false| CS
    CS --> T1
    CFG --> T2
    EXT --> T1
    SNAP --> T3
    CR --> GW
```

---

## 3. Luồng xử lý

### 3.1. Data Flow Diagram (Trích xuất → Nén → Lưu Snapshot → Lắp ghép)

```mermaid
flowchart LR
    RAW[("chat_messages\n(Raw History)")] --> EXT["ConversationExtractorService\n(Steps / Incremental Delta)"]
    EXT --> COMP["ContextCompressorService\n(Goals, Decisions, Constraints, Facts)"]
    COMP --> SNAP[("conversation_context_snapshots\n(Versioned + sourceMessageIds)")]
    SNAP --> ASM["ContextAssemblerService\n(Token Budget + Priority)"]
    SYS["System Prompt + Tools"] --> ASM
    MEM["Graph Memory Capsule\n(Read-only)"] --> ASM
    ASM --> PKG["AssembledContextPackage\n(systemPrompt + history)"]
    PKG --> MODEL["AI Runtime / Model"]
```

### 3.2. Sequence Diagram (Một lượt Chat với Context Management)

```mermaid
sequenceDiagram
    actor User
    participant ChatRoute as chat.routes.ts
    participant ConvSvc as ConversationService
    participant CtxComposer as ContextComposerService
    participant CtxCfg as ContextConfigService
    participant CtxAsm as ContextAssemblerService
    participant CtxSnap as ContextSnapshotService
    participant Runtime as AIRuntimeGateway

    User->>ChatRoute: POST /api/v1/chat/completions
    ChatRoute->>ConvSvc: recordUserMessage()
    ChatRoute->>ConvSvc: getHistoryWindow(12)
    ChatRoute->>CtxComposer: prepareContext() (System Prompt, Tools, Graph Memory)
    ChatRoute->>CtxCfg: resolveEffectiveConfig(userId, provider, model, conversationId)

    alt Master Toggle = OFF
        ChatRoute->>Runtime: executeChatTurn(prepared.systemPrompt, chatHistory)
    else Master Toggle = ON
        ChatRoute->>CtxAsm: assembleForTurn(config, systemPrompt, tools, memoryCapsule)
        alt Strategy = raw
            CtxAsm->>CtxAsm: Trích xuất N steps & cắt theo tokenBudget
        else Strategy = structured | adaptive
            CtxAsm->>CtxSnap: getOrUpdateSnapshot()
            CtxSnap-->>CtxAsm: Snapshot (tăng dần hoặc rebuild)
            CtxAsm->>CtxAsm: Lắp ghép theo ưu tiên & tokenBudget
        end
        CtxAsm-->>ChatRoute: AssembledContextPackage + ContextTurnMetadata
        ChatRoute->>Runtime: executeChatTurn(assembled.systemPrompt, assembled.history)
    end

    Runtime-->>ChatRoute: Model Response + Usage
    ChatRoute-->>User: 200 OK / SSE done (kèm contextManagement metadata)
```

---

## 4. Thiết kế Database (SQLite)

### 4.1. Entity Relationship Diagram

```mermaid
erDiagram
    users ||--o{ conversations : owns
    users ||--o{ context_management_configs : configures
    conversations ||--o{ chat_messages : contains
    conversations ||--o{ conversation_context_snapshots : caches

    users {
        TEXT id PK
        TEXT email
    }
    conversations {
        TEXT id PK
        TEXT user_id FK
        TEXT title
    }
    chat_messages {
        TEXT id PK
        TEXT conversation_id FK
        TEXT user_id FK
        TEXT role
        TEXT content
        TEXT created_at
    }
    context_management_configs {
        TEXT id PK
        TEXT user_id FK
        TEXT scope
        TEXT target_key
        INTEGER enabled
        INTEGER conversation_steps
        INTEGER token_budget
        TEXT compression_strategy
        INTEGER incremental_compression
        INTEGER preserve_goals
        INTEGER preserve_decisions
        INTEGER preserve_constraints
        INTEGER preserve_facts
        TEXT created_at
        TEXT updated_at
    }
    conversation_context_snapshots {
        TEXT id PK
        TEXT user_id FK
        TEXT conversation_id FK
        INTEGER version
        TEXT strategy
        TEXT config_hash
        TEXT last_message_id
        TEXT last_message_created_at
        INTEGER message_count
        TEXT source_message_ids_json
        TEXT structured_context_json
        TEXT compressed_text
        INTEGER token_count
        INTEGER is_stale
        TEXT created_at
        TEXT updated_at
    }
```

### 4.2. Chi tiết bảng `context_management_configs`
- **Mục đích:** Lưu cấu hình mặc định toàn hệ thống (`global`) và các bản ghi ghi đè (`model`, `conversation`). Các cột có giá trị `NULL` ở tầng override sẽ kế thừa từ tầng thấp hơn.
- **Khóa chính:** `id TEXT PRIMARY KEY`
- **Khóa ngoại:** `user_id` tham chiếu `users(id) ON DELETE CASCADE`
- **Ràng buộc duy nhất:** `UNIQUE(user_id, scope, target_key)`
- **Index:** `idx_context_mgmt_configs_lookup ON context_management_configs(user_id, scope, target_key)`

| Cột | Kiểu SQLite | Nullable | Mô tả |
|---|---|---|---|
| `id` | `TEXT` | NO | Khóa chính (`ctx_cfg_<uuid>`) |
| `user_id` | `TEXT` | NO | ID người dùng sở hữu cấu hình |
| `scope` | `TEXT` | NO | `'global' \| 'model' \| 'conversation'` |
| `target_key` | `TEXT` | NO | `'default'`, `'<provider>:<modelId>'`, hoặc `conversationId` |
| `enabled` | `INTEGER` | YES | Master Toggle (`0` hoặc `1`, `NULL` = kế thừa) |
| `conversation_steps` | `INTEGER` | YES | Số lượt trích xuất (`1..200`) |
| `token_budget` | `INTEGER` | YES | Ngân sách token (`256..128000`) |
| `compression_strategy` | `TEXT` | YES | `'raw' \| 'structured' \| 'adaptive'` |
| `incremental_compression` | `INTEGER` | YES | Bật/tắt nén tăng dần (`0` hoặc `1`) |
| `preserve_goals` | `INTEGER` | YES | Bảo toàn Goals (`0` hoặc `1`) |
| `preserve_decisions` | `INTEGER` | YES | Bảo toàn Decisions (`0` hoặc `1`) |
| `preserve_constraints` | `INTEGER` | YES | Bảo toàn Constraints (`0` hoặc `1`) |
| `preserve_facts` | `INTEGER` | YES | Bảo toàn Facts (`0` hoặc `1`) |
| `created_at` | `TEXT` | NO | ISO-8601 timestamp tạo bản ghi |
| `updated_at` | `TEXT` | NO | ISO-8601 timestamp cập nhật gần nhất |

### 4.3. Chi tiết bảng `conversation_context_snapshots`
- **Mục đích:** Lưu trữ bản nén ngữ cảnh theo từng phiên bản (`version`) cho mỗi hội thoại, kèm metadata phát hiện lỗi thời và danh sách `sourceMessageIds`.
- **Khóa chính:** `id TEXT PRIMARY KEY`
- **Khóa ngoại:** `user_id -> users(id) ON DELETE CASCADE`, `conversation_id -> conversations(id) ON DELETE CASCADE`
- **Indexes:**
  - `idx_context_snapshots_conv_ver ON conversation_context_snapshots(user_id, conversation_id, version DESC)`
  - `idx_context_snapshots_stale ON conversation_context_snapshots(conversation_id, is_stale)`

| Cột | Kiểu SQLite | Nullable | Mô tả |
|---|---|---|---|
| `id` | `TEXT` | NO | Khóa chính (`ctx_snap_<uuid>`) |
| `user_id` | `TEXT` | NO | ID người dùng |
| `conversation_id` | `TEXT` | NO | ID hội thoại |
| `version` | `INTEGER` | NO | Số phiên bản tăng dần (`1, 2, 3...`) |
| `strategy` | `TEXT` | NO | Chiến lược nén tạo ra snapshot |
| `config_hash` | `TEXT` | NO | SHA-256 rút gọn (16 ký tự) của cấu hình nén |
| `last_message_id` | `TEXT` | YES | ID của `chat_messages` mới nhất trong snapshot |
| `last_message_created_at` | `TEXT` | YES | Thời gian của tin nhắn neo cuối cùng |
| `message_count` | `INTEGER` | NO | Tổng số tin nhắn tại thời điểm tạo snapshot |
| `source_message_ids_json` | `TEXT` | NO | Mảng JSON các `message.id` nguồn |
| `structured_context_json` | `TEXT` | NO | JSON `StructuredContextPayload` |
| `compressed_text` | `TEXT` | NO | Văn bản ngữ cảnh đã định dạng |
| `token_count` | `INTEGER` | NO | Ước lượng token của `compressed_text` |
| `is_stale` | `INTEGER` | NO | Cờ đánh dấu snapshot lỗi thời (`0` / `1`) |
| `created_at` | `TEXT` | NO | ISO-8601 timestamp |
| `updated_at` | `TEXT` | NO | ISO-8601 timestamp |

---

## 5. Thiết kế Backend

Thư mục: `apps/desktop/electron/server/services/context-management/`

1. **`ContextConfigService` (`context-config.service.ts`):**
   - `getGlobalConfig(userId)`, `getScopedRecord(userId, scope, targetKey)`, `listScopedOverrides(userId, scope)`
   - `upsertConfig(userId, scope, targetKey, rawConfig)`: chuẩn hóa bằng `sanitizeContextManagementConfig` / `sanitizeContextManagementOverride` trước khi lưu SQLite.
   - `deleteOverride(userId, scope, targetKey)`: xóa bản ghi override ở tầng `model` hoặc `conversation`.
   - `resolveEffectiveConfig(userId, provider, modelId, conversationId)`: hợp nhất theo thứ tự `Global Default <- Model Configuration <- Conversation Override`.
2. **`ConversationExtractorService` (`conversation-extractor.service.ts`):**
   - `extractRecentSteps(userId, conversationId, steps)`: đọc `LIMIT steps` bản ghi mới nhất từ `chat_messages` theo thứ tự thời gian.
   - `extractIncremental(userId, conversationId, anchorMessageId)`: kiểm tra sự tồn tại của `anchorMessageId`; nếu hợp lệ chỉ trả về các tin nhắn mới hơn `(created_at, rowid)`.
   - `countMessages(userId, conversationId)`: đếm tổng tin nhắn phục vụ phát hiện thay đổi lịch sử.
3. **`ContextCompressorService` (`context-compressor.service.ts`):**
   - `compressMessages(messages, config, baseContext?)`: phân tách mệnh đề, phân loại song ngữ (Anh/Việt) vào `goals`, `decisions`, `constraints`, `facts`, gắn `sourceMessageIds` và gộp tăng dần (`mergeItemLists`) có khử trùng lặp.
   - `computeConfigHash(config)`: băm cấu hình (`steps`, `strategy`, 4 cờ `preserve*`) để phát hiện thay đổi cấu hình.
   - `formatStructuredText(structured, config)`: xuất văn bản nén kèm thẻ `[src:id1,id2]`.
4. **`ContextSnapshotService` (`context-snapshot.service.ts`):**
   - `getLatestValidSnapshot(userId, conversationId)`: đọc tối đa 5 phiên bản gần nhất; nếu JSON hỏng sẽ đánh dấu `is_stale = 1` và tự động lùi về phiên bản hợp lệ trước đó.
   - `getOrUpdateSnapshot(...)`: điều phối cache hit, nén tăng dần (`incrementalUsed = true`) hoặc rebuild toàn bộ (`rebuilt = true`) khi thiếu snapshot, `configHash` lệch, hoặc tin nhắn neo bị xóa.
5. **`ContextAssemblerService` (`context-assembler.service.ts`):**
   - `assembleForTurn(input)`: tính toán token cố định (`systemPromptTokens`, `toolsTokens`, `graphMemoryTokens`, `reservedHeadroom`), giới hạn `budgetAllocated = min(config.tokenBudget, availableForContext)`, và lắp ghép theo chiến lược `raw` / `structured` / `adaptive`.
6. **`ContextManagementEngine` (`index.ts`):**
   - Facade gom 5 service trên, được khởi tạo một lần trong `createServer()` (`server.ts`).

---

## 6. API Specification

Tất cả endpoint yêu cầu phiên đăng nhập hợp lệ (`sessionUser`) và CSRF token với các phương thức ghi (`PUT`, `POST`, `DELETE`).

### 6.1. `GET /api/v1/models/context-config`
- **Query params (tùy chọn):** `provider`, `modelId`, `conversationId`
- **Response `200 OK`:**
  ```json
  {
    "global": { "enabled": false, "conversationSteps": 12, "tokenBudget": 2048, "compressionStrategy": "adaptive", "incrementalCompression": true, "preserveGoals": true, "preserveDecisions": true, "preserveConstraints": true, "preserveFacts": true },
    "modelOverride": null,
    "conversationOverride": null,
    "resolved": { "effective": { "...": "..." }, "activeSource": "global", "hasModelOverride": false, "hasConversationOverride": false },
    "modelOverrides": [],
    "conversationOverrides": []
  }
  ```
- **Mã lỗi:** `400 invalid_provider`, `503 context_management_unavailable`.

### 6.2. `PUT /api/v1/models/context-config`
- **Request body:**
  ```json
  {
    "scope": "global | model | conversation",
    "provider": "gemini",
    "modelId": "gemini-2.5-flash",
    "conversationId": "conv_...",
    "config": { "enabled": true, "tokenBudget": 1500, "compressionStrategy": "adaptive" }
  }
  ```
- **Response `200 OK`:** `{ "saved": ContextManagementScopedRecord, "resolved": ResolvedContextManagementConfig }`
- **Mã lỗi:** `400 invalid_scope`, `400 invalid_payload`, `400 invalid_target`, `503 context_management_unavailable`.

### 6.3. `DELETE /api/v1/models/context-config`
- **Query params:** `scope` (`model` | `conversation`), `targetKey`
- **Response `200 OK`:** `{ "deleted": true }`
- **Mã lỗi:** `400 invalid_scope`, `400 invalid_target`.

### 6.4. `GET /api/v1/models/context-snapshots`
- **Query params:** `conversationId` (bắt buộc)
- **Response `200 OK`:** `{ "latest": ContextSnapshotRecord | null, "versions": ContextSnapshotRecord[] }`

### 6.5. `POST /api/v1/models/context-snapshots/rebuild`
- **Request body:** `{ "conversationId": "...", "provider": "...", "modelId": "..." }`
- **Response `200 OK`:** `{ "snapshot": ContextSnapshotRecord, "rebuilt": true }`

---

## 7. Cơ chế bật/tắt & Thứ tự ưu tiên cấu hình

```mermaid
flowchart TD
    START["resolveEffectiveConfig(userId, provider, modelId, conversationId)"] --> MERGE["Hợp nhất:\nGlobal Default -> Model Override -> Conversation Override"]
    MERGE --> SAN["sanitizeContextManagementConfig()\nÉp kiểu & kiểm tra ràng buộc"]
    SAN --> CHECK_EN{"effective.enabled == true?"}
    CHECK_EN -->|No| FALLBACK["Bỏ qua Context Management\nDùng ConversationService.getHistoryWindow(12)\nGiữ nguyên raw history & snapshots"]
    CHECK_EN -->|Yes| CHECK_STRAT{"compressionStrategy"}
    CHECK_STRAT -->|raw| RAW_MODE["Tắt incrementalCompression\nKhông nén cấu trúc\nChỉ trích xuất steps + cắt theo tokenBudget"]
    CHECK_STRAT -->|structured| STR_MODE["Dùng Snapshot có cấu trúc\n(Goals/Decisions/Constraints/Facts)\n+ 1 lượt gần nhất"]
    CHECK_STRAT -->|adaptive| ADP_MODE["Kết hợp 4 lượt raw gần nhất\n+ Snapshot có cấu trúc cho phần cũ hơn"]
```

---

## 8. Chiến lược Token Budget

```mermaid
flowchart TD
    IN["Đầu vào: modelContextLimit, config.tokenBudget,\nsystemPrompt, tools, memoryCapsule"] --> CALC["Tính chi phí cố định:\n- systemPromptTokens\n- toolsTokens\n- graphMemoryTokens\n- reservedHeadroom = min(1024, 15% * modelContextLimit)"]
    CALC --> AVAIL["availableForContext = max(256, modelContextLimit - fixed - headroom)"]
    AVAIL --> BUDGET["budgetAllocated = min(config.tokenBudget, availableForContext)"]
    BUDGET --> ALLOC{"Chiến lược"}
    ALLOC -->|raw| TRIM_RAW["Lấy từ tin nhắn mới nhất ngược về cũ\nDừng khi vượt budgetAllocated"]
    ALLOC -->|structured / adaptive| SPLIT["Dành <=45% (adaptive) hoặc <=25% (structured)\ncho raw turns gần nhất"]
    SPLIT --> PRIO["Phần ngân sách còn lại nạp theo thứ tự ưu tiên:\n1. Constraints\n2. Goals\n3. Decisions\n4. Facts\n5. Summary"]
    PRIO --> OUT["Xuất ContextTokenBreakdown\n(budgetUsed <= budgetAllocated, truncated flag)"]
```

- **Đếm token:** Hàm `estimateContextTokens(text)` trong `packages/shared/src/context-management.ts` ước lượng ~4 ký tự/token cho ASCII và ~1.8 ký tự/token cho ký tự đa byte (tiếng Việt có dấu, CJK) để tránh vượt ngưỡng thực tế khi dùng nội dung tiếng Việt.
- **Bảo vệ Graph Memory:** `graphMemoryTokens` được tính từ `memoryCapsule.tokenEstimate` trước khi phân bổ `availableForContext`, đảm bảo Context Management không làm tràn context window cũng như không cắt xén hay thay đổi dữ liệu Graph Memory.

---

## 9. Cơ chế Snapshot (Versioning, Incremental Update & Recovery)

1. **Versioning:** Mỗi lần nén tạo một bản ghi mới trong `conversation_context_snapshots` với `version = MAX(version) + 1`.
2. **Phát hiện lỗi thời (`Stale Detection`):**
   - `is_stale = 1`: snapshot bị đánh dấu lỗi thời thủ công hoặc do lỗi parse JSON.
   - `config_hash` khác với cấu hình hiện tại (thay đổi `conversationSteps`, `compressionStrategy`, hoặc các cờ `preserve*`).
   - `totalCount < snapshot.messageCount` hoặc `last_message_id` không còn tồn tại trong `chat_messages` (người dùng xóa/clear lịch sử).
3. **Nén tăng dần (`Incremental Compression`):** Khi snapshot hợp lệ và `incrementalCompression = true` (ở mode `structured` hoặc `adaptive`), `ConversationExtractorService.extractIncremental` chỉ đọc các tin nhắn phát sinh sau `(last_message_created_at, rowid)`. Nếu không có tin nhắn mới, hệ thống tái sử dụng snapshot hiện tại mà không tạo version mới.
4. **Khôi phục khi lỗi (`Recovery`):** `ContextSnapshotService.getLatestValidSnapshot` duyệt tối đa 5 version gần nhất theo thứ tự giảm dần; nếu gặp bản ghi JSON lỗi sẽ tự động đánh dấu `is_stale = 1` và lùi về version hợp lệ liền trước hoặc rebuild từ `chat_messages`.

---

## 10. Thiết kế Frontend (Model Management)

- **Vị trí:** Tích hợp trực tiếp vào `apps/desktop/src/workspace/views/ConnectionsView.vue` thông qua component `apps/desktop/src/workspace/components/ContextManagementPanel.vue`.
- **Trạng thái trong `useAppStore` (`apps/desktop/src/stores/store.ts`):**
  - `contextManagement: ContextManagementSnapshotResponse | null`
  - `contextManagementLoading: boolean`
  - `contextManagementError: string | null`
  - Actions: `fetchContextManagementConfig`, `saveContextManagementConfig`, `deleteContextManagementOverride`.
- **Các điều khiển trên UI:**
  - **Master Toggle (`#ctx-master-toggle`):** Bật/tắt toàn bộ Context Management. Khi tắt, toàn bộ lưới điều khiển pipeline bị vô hiệu hóa (`disabled`).
  - **Scope Tabs:** Chuyển đổi giữa `Global Default`, `Model Override` (chọn model từ `modelConnections` & `localModels`), và `Conversation Override` (chọn hội thoại từ `store.state.conversations`). Có nút `Reset Override` khi scope đang có bản ghi ghi đè.
  - **Tham số:** `Conversation Steps` (`1..200`), `Token Budget` (`256..128000`), `Compression Strategy` (`raw` | `structured` | `adaptive`), `Incremental Compression`, và 4 tùy chọn bảo toàn (`Goals`, `Decisions`, `Constraints`, `Facts`). Khi chọn `raw`, `Incremental Compression` và 4 tùy chọn bảo toàn tự động bị vô hiệu hóa để tránh cấu hình sai pipeline.

---

## 11. Database Migration và khả năng tương thích

- **Migration `017_context_management`** trong `apps/desktop/electron/server/database.ts`:
  - Sử dụng transaction `BEGIN IMMEDIATE ... COMMIT` (tự động `ROLLBACK` nếu lỗi) và `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`.
  - Hoàn toàn mang tính **bổ sung (additive)**: không sửa cấu trúc hay dữ liệu của `conversations`, `chat_messages`, `user_model_configs` hoặc các bảng Graph Memory.
  - Người dùng nâng cấp từ database cũ (v16 trở về trước) giữ nguyên 100% lịch sử hội thoại; mặc định `enabled = false` nên hành vi chat cũ được bảo toàn tuyệt đối cho đến khi người dùng bật tính năng.
  - **Rollback:** Có thể rollback an toàn bằng cách xóa 2 bảng mới (`DROP TABLE IF EXISTS conversation_context_snapshots; DROP TABLE IF EXISTS context_management_configs; DELETE FROM schema_migrations WHERE version = 17;`) mà không ảnh hưởng dữ liệu gốc.

---

## 12. Kiểm thử và đánh giá

### Kết quả kiểm thử đã thực thi trên nhánh `feat/context-management`
1. **Typecheck toàn monorepo (`pnpm typecheck`):** Đạt (exit code `0`, kiểm tra `@vrm/platform-contracts`, `@vrm/shared`, `tsconfig.node.json`, `vue-tsc`).
2. **Test Context Management (`npx vitest run apps/desktop/tests/context-management.spec.ts`):** Đạt **4/4** test cases:
   - Migration `017_context_management` và thứ tự ưu tiên `Conversation → Model → Global` + xóa override quay về tầng cha + ép `incrementalCompression = false` ở chế độ `raw`.
   - Trích xuất `Goals`, `Decisions`, `Constraints`, `Facts` kèm `sourceMessageIds`, cập nhật tăng dần (`v1 -> v2`), khôi phục khi snapshot `v2` bị hỏng JSON (lùi về `v1`), và phát hiện snapshot lỗi thời khi xóa tin nhắn neo để rebuild `v3`.
   - Tích hợp AI Runtime qua `POST /api/v1/chat/completions`: kiểm soát `tokenBreakdown.budgetUsed <= 800`, bật/tắt Master Toggle giữ nguyên 6 tin nhắn gốc trong `chat_messages` và snapshot đã tạo, đồng thời khôi phục đầy đủ cấu hình & snapshot sau khi mô phỏng khởi động lại server + SQLite.
   - Kiểm thử giao diện `ContextManagementPanel.vue`: khóa pipeline khi Master Toggle tắt và khóa `incrementalCompression` / `preserve*` khi chọn chiến lược `raw`.
3. **Regression Test Graph Memory (`npx vitest run apps/desktop/tests/neural-memory-foundation.spec.ts apps/desktop/tests/neural-memory-e2e.spec.ts`):** Đạt **7/7** test cases.

---

## 13. Cấu trúc thư mục (Files mới & chỉnh sửa)

| Trạng thái | Đường dẫn | Vai trò |
|---|---|---|
| **Mới** | `packages/platform-contracts/src/context-management.ts` | Định nghĩa TypeScript contracts cho cấu hình, snapshot, token breakdown và API DTO. |
| **Sửa** | `packages/platform-contracts/src/index.ts` | Export contracts Context Management. |
| **Mới** | `packages/shared/src/context-management.ts` | Giá trị mặc định, hàm sanitize/ràng buộc phụ thuộc và `estimateContextTokens`. |
| **Sửa** | `packages/shared/src/index.ts` | Export helpers Context Management. |
| **Sửa** | `apps/desktop/electron/server/database.ts` | Bổ sung `runMigration017` (`017_context_management`). |
| **Mới** | `apps/desktop/electron/server/services/context-management/context-config.service.ts` | Quản lý và phân giải cấu hình 3 tầng. |
| **Mới** | `apps/desktop/electron/server/services/context-management/conversation-extractor.service.ts` | Trích xuất `chat_messages` theo steps và incremental delta. |
| **Mới** | `apps/desktop/electron/server/services/context-management/context-compressor.service.ts` | Nén cấu trúc và giữ `sourceMessageIds`. |
| **Mới** | `apps/desktop/electron/server/services/context-management/context-snapshot.service.ts` | Lưu trữ, versioning, stale detection và khôi phục snapshot. |
| **Mới** | `apps/desktop/electron/server/services/context-management/context-assembler.service.ts` | Phân bổ token budget và lắp ghép context package. |
| **Mới** | `apps/desktop/electron/server/services/context-management/index.ts` | Facade `ContextManagementEngine`. |
| **Sửa** | `apps/desktop/electron/server/server.ts` | Khởi tạo `ContextManagementEngine` và truyền vào routes. |
| **Sửa** | `apps/desktop/electron/server/routes/providers.routes.ts` | Thêm endpoints `/api/v1/models/context-config` và `/api/v1/models/context-snapshots*`. |
| **Sửa** | `apps/desktop/electron/server/routes/chat.routes.ts` | Tích hợp `ContextManagementEngine` vào luồng chat completion/stream. |
| **Sửa** | `apps/desktop/src/stores/store.ts` | Thêm state và actions quản lý Context Management. |
| **Mới** | `apps/desktop/src/workspace/components/ContextManagementPanel.vue` | Giao diện cấu hình Context Management trong Model Management. |
| **Sửa** | `apps/desktop/src/workspace/views/ConnectionsView.vue` | Nhúng `ContextManagementPanel` vào trang Model Management. |
| **Mới** | `apps/desktop/tests/context-management.spec.ts` | Bộ unit, integration, restart & UI tests cho Context Management. |
| **Mới** | `docs/architecture/context-management-report.md` | Tài liệu báo cáo kiến trúc & triển khai bằng tiếng Việt. |

---

## 14. Hạn chế và hướng phát triển

### Hạn chế hiện tại
- **Bộ nén `ContextCompressorService` dùng heuristic/rule-based:** Phân loại Goals/Decisions/Constraints/Facts hiện sử dụng biểu thức chính quy song ngữ (Anh/Việt) để đảm bảo độ trễ thấp (~1ms), không tốn thêm chi phí gọi LLM phụ, và hoạt động cả khi offline. Tuy nhiên, với các câu diễn đạt ẩn ý phức tạp, độ phủ ngữ nghĩa có thể thấp hơn việc tóm tắt bằng LLM chuyên dụng.
- **Ước lượng token (`estimateContextTokens`):** Dùng công thức dựa trên độ dài ký tự ASCII/non-ASCII thay vì tokenizer chính xác của từng họ model (`tiktoken`, `sentencepiece`), nên có sai số nhỏ (~5–10%) so với bộ đếm của provider.
- **Chưa tích hợp LLM-based background compaction:** Chưa tự động gọi model cục bộ/cloud chạy nền để tóm tắt lại các đoạn hội thoại rất dài (>100 lượt).

### Đề xuất cải tiến tương lai
1. Bổ sung tùy chọn **LLM-assisted Compaction** chạy bất đồng bộ (tương tự cơ chế background scheduler của Graph Memory) khi số lượt chưa nén vượt ngưỡng.
2. Cho phép người dùng xem trực tiếp lịch sử các snapshot và truy vết ngược `sourceMessageIds` sang tin nhắn gốc ngay trong ngăn chi tiết của Model Management hoặc Conversation Drawer.
3. Hiệu chỉnh hệ số ước lượng token dựa trên `usage.promptTokens` thực tế do provider trả về sau mỗi lượt chat.
