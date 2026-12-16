---
id: ARC-ACCE-P06
title: "ACCE P06 — Context & Token Budget Manager"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P06 — Context Budget Manager

**Giai đoạn:** P06 (Context Budget Manager)  
**Trạng thái:** Đã triển khai & kiểm thử

```mermaid
flowchart TD
    CALC["AvailableInputBudget =\nModelContextWindow - OutputBudget - ReservedBudget"] --> EST["Đo tổng ước lượng\n(đã hiệu chỉnh theo Provider/Model)"]
    EST --> CHK{"total <= AvailableInputBudget?"}
    CHK -->|Yes| OK["Cho phép gửi Provider\n+ ContextBudgetAllocationReport"]
    CHK -->|No| TRIM["Cắt giảm theo TaskPlan Priority:\n- memory_related: attachments -> history -> memories\n- khác: history -> attachments -> memories\n(Không cắt Safety Rules & Tool Schemas)"]
    TRIM --> CHK2{"Vẫn vượt ngưỡng?"}
    CHK2 -->|No| OK
    CHK2 -->|Yes| OVF["Trả về allowed=false, overflow=true\n(Xử lý lỗi có kiểm soát)"]
```

- **Module:** [context-budget-manager.service.ts](../../apps/desktop/electron/server/services/context/context-budget-manager.service.ts).
