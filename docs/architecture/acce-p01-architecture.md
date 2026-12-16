---
id: ARC-ACCE-P01
title: "ACCE P01 — Adaptive Context & Capability Architecture"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P01 — Context Architecture Refactoring

**Giai đoạn:** P01 (Context Architecture Refactoring)  
**Nhánh:** `feat/acce-p00-p01`  
**Trạng thái:** Đã triển khai & kiểm thử

---

## 1. Kiến trúc mới sau P01

```mermaid
flowchart TB
    subgraph Shared["Shared Contracts & Token Estimator"]
        ACCE["@vrm/platform-contracts\n(acce.ts: PromptLayerSpec, SkillManifest,\nToolManifest, ContextPlan, ContextCostBreakdown)"]
        EST["@vrm/shared\n(token-estimator.ts: estimateTokens,\nestimateContextCost, createContextPlan)"]
    end

    subgraph TS["TypeScript Control Plane"]
        PLAN["ContextPlan\n(Default hoặc từ caller)"]
        CCS["ContextComposerService\n(prepareContext)"]
        PL["prompt-layers.ts\n(core_prompt, safety_rules,\nagent_instructions, domain_instructions)"]
        SM["skill-manifest.ts\n(SkillMetadata vs SkillContent)"]
        TM["tool-manifest.ts\n(ToolCatalogEntry vs ToolSchemaSpec)"]
        TE["ToolExecutor / SolarisBridge\n(Execution tách biệt)"]
        GW["PythonSidecarGateway"]

        PLAN --> CCS
        CCS --> PL
        CCS --> SM
        CCS --> TM
        TM -.-> TE
        CCS --> EST
        CCS --> GW
    end

    subgraph PY["Python AI Runtime (services/ai-runtime)"]
        MOD["protocol/models.py\n(ContextPlanSpec, ContextCostBreakdownSpec)"]
        CTX["orchestration/context.py\n(compose_system_prompt tôn trọng ContextPlan)"]
        AR["AgentRunner"]
        GW -->|NDJSON v1.0| MOD
        MOD --> CTX --> AR
    end
```

---

## 2. Các phân tách cốt lõi trong P01

1. **Tách 4 lớp Prompt độc lập (`prompt-layers.ts`):**
   - `core_prompt`: Danh tính Agent, vai trò, tính cách, phong cách hội thoại.
   - `safety_rules`: Operational Rules từ `companionRepo.listRules()`.
   - `agent_instructions`: `agent.systemInstructions`.
   - `domain_instructions`: Khối hướng dẫn `Code Artifacts` / Three.js (đã tách khỏi `core_prompt` để P02 có thể bật/tắt theo ngữ cảnh).
2. **Skill Manifest (`skill-manifest.ts`):**
   - Tách `SkillMetadata` (`id`, `name`, `category`, `description`, `scope`, `priority`, `contentTokensEst`) khỏi `SkillContent` (`content`, `contentLoaded`).
   - Hỗ trợ lọc theo `ContextPlan.skillIds` mà không làm thay đổi cấu hình binding của Agent.
3. **Tool Manifest (`tool-manifest.ts`):**
   - Tách `ToolCatalogEntry` (`id`, `name`, `canonicalName`, `description`, `category`, `permissionLevel`, `requiresConfirmation`, `executionSource`) khỏi `ToolSchemaSpec` (`name`, `description`, `parameters`, `schemaTokensEst`) và giữ nguyên phần thực thi trong `ToolExecutor` / `AgentSolarisBridgeService`.
   - Hỗ trợ lọc theo `ContextPlan.toolNames` và bật/tắt `includeToolTextSummary` để chuẩn bị loại bỏ trùng lặp text + schema ở P02.
4. **Token Estimator & Cost Attribution (`token-estimator.ts`):**
   - Đo lường chi phí ước lượng theo 10 thành phần trong `ContextCostBreakdown` trước khi gọi model.
5. **Chuẩn hóa hợp đồng TS ↔ Python:**
   - Truyền `contextPlan` và `costBreakdown` qua `ChatGatewayInput` → NDJSON `chat_request` → `ChatRequestPayload` (`ContextPlanSpec`, `ContextCostBreakdownSpec`).

---

## 3. Điều kiện sẵn sàng cho P02 (Intent Router & Dynamic Loading)

- `ContextComposerService.prepareContext()` đã nhận `contextPlan?: Partial<ContextPlan>` làm điểm điều phối duy nhất.
- `SkillManifest` và `ToolManifest` đã có metadata + `contentTokensEst` / `schemaTokensEst` sẵn sàng cho bộ chọn động (Dynamic Skill/Tool Loading) ở P02.
- `domain_instructions` và `includeToolTextSummary` đã có cờ bật/tắt độc lập, cho phép P02 cắt giảm ngay ~170+ tokens ở lượt chat thông thường (`simple`) khi tích hợp Intent Router.
