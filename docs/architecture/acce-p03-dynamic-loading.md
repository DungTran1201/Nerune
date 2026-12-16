---
id: ARC-ACCE-P03
title: "ACCE P03 — Dynamic Skill & Tool Schema Loading"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P03 — Dynamic Capability Loading Architecture

**Giai đoạn:** P03 (Dynamic Capability Loading)  
**Nhánh:** `feat/acce-p03-dynamic-loading`  
**Trạng thái:** Đã triển khai & kiểm thử

---

## 1. Kiến trúc Dynamic Skill Loading & Dynamic Tool Schema Loading

```mermaid
flowchart TB
    TP["TaskPlan (từ P02 IntentRouterService)"] --> CP["ContextPlan\n(skillIds, toolNames, includeSkillSections,\nmaxToolSchemas, maxCapabilityTokens)"]

    subgraph SKILL["DynamicSkillLoaderService"]
        S_AV["Available: SkillMetadata[]\n(Chỉ metadata + directives)"]
        S_SEL["Selected: Topological Sort\n(Dependencies + Cycle Guard)"]
        S_LOAD["Loaded: Sectioned Content\n(Core -> Overview -> Workflow -> Examples -> Refs)"]
        S_AV --> S_SEL --> S_LOAD
    end

    subgraph TOOL["DynamicToolLoaderService"]
        T_CAT["Tool Catalog: ToolCatalogEntry[]\n(Metadata only)"]
        T_LOAD["Tool Schema Loader\n(Chỉ tải Schema của TaskPlan + Skill.requiredTools)"]
        T_SUP["Supplemental Discovery\n(Tải delta khi phát sinh nhu cầu mới)"]
        T_CAT --> T_LOAD
        T_CAT --> T_SUP
    end

    CP --> SKILL
    S_LOAD -->|requiredTools| T_LOAD
    CP --> TOOL
    S_LOAD --> CCS["ContextComposerService\n(systemPrompt + tools + capabilityTelemetry)"]
    T_LOAD --> CCS
    CCS -->|Tool Call| TE["ToolExecutor (Giữ nguyên Auth, Binding, Confirmation)"]
```

---

## 2. Vòng đời Skill & Cấu trúc Manifest

- **3 trạng thái vòng đời (`SkillLifecycleState`):**
  1. `available`: Đã đăng ký và bind cho Agent; chỉ giữ `SkillMetadata`.
  2. `selected`: Được `TaskPlan` lựa chọn và giải quyết `dependencies` theo thứ tự topo.
  3. `loaded`: Nạp các phần (`SkillSectionKind`: `overview`, `core_instructions`, `workflow`, `examples`, `references`) theo mức ưu tiên và ngân sách `maxCapabilityTokens`.
- **Tách biệt Tool:** `ToolCatalogEntry` (metadata tìm kiếm) ↔ `ToolSchemaSpec` (JSON Schema) ↔ `ToolExecutor` (thực thi & xác nhận). Khi Schema được truyền cho Provider, `taskPlanToContextPlan()` tắt `includeToolTextSummary` để không lặp lại danh sách tool trong `systemPrompt`.

---

## 3. So sánh Context trước và sau P03

- **Câu chào hỏi thông thường (`simple` / `casual_conversation`):**
  - **P00 Baseline:** `systemPrompt` ~773 est. tokens + `toolsSchema` ~110 est. tokens (tổng `892` est. tokens; nạp toàn bộ 3 Skills + Tool text + Code Artifacts + Tool Schema).
  - **P03 với `TaskPlan` + Dynamic Loading:** `skillsLoaded = 0`, `toolSchemasLoaded = 0`, `memoryCapsule = null`, `domainInstructionsTokens = 0`, `toolsTextTokens = 0`, `totalCapabilityTokensEst = 0`. Chỉ giữ lại `core_prompt`, `safety_rules`, `agent_instructions`.
- **Nhiệm vụ chuyên môn (`skill_assisted_task`):** Chỉ nạp Skill được chọn + dependency trực tiếp của nó, chỉ nạp các section cần thiết (`overview`, `core_instructions`, `workflow`) và tự động nạp `requiredTools` tương ứng.
