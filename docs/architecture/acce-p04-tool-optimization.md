---
id: ARC-ACCE-P04
title: "ACCE P04 — Tool Execution Optimization & Projection"
domain: architecture
owner: ai-engineer
status: verified
last_verified: 2026-12-16
---

# ACCE P04 — Tool Execution Optimization

**Giai đoạn:** P04 (Execution Optimization)  
**Trạng thái:** Đã triển khai & kiểm thử

```mermaid
flowchart LR
    CALL["ToolExecutor.execute()\n(Sau bước Authorization/Confirmation)"] --> IDEM{"IdempotencyKey\nđã hoàn tất?"}
    IDEM -->|Yes| REPLAY["Trả về kết quả đã ghi nhận\n(idempotentReplays++)"]
    IDEM -->|No| CACHE{"Cache Policy\n(REQUEST/SESSION/TTL)\n& Version khớp?"}
    CACHE -->|Hit| HIT["Trả về Cache\n(cacheHits++)"]
    CACHE -->|Miss| SF{"SingleFlight\nđang chạy?"}
    SF -->|Yes| JOIN["Gộp Promise\n(singleFlightHits++)"]
    SF -->|No| EXEC["Thực thi Handler"]
    EXEC --> PROJ["Tool Result Projection\n(Phân trang / Rút gọn + fullRefId)"]
    PROJ --> RET["Ghi Cache (nếu read-only & success)\n+ Ledger + Telemetry"]
```

- **Module:** [tool-execution-optimizer.service.ts](../../apps/desktop/electron/server/services/context/tool-execution-optimizer.service.ts) tích hợp vào [tool-executor.ts](../../apps/desktop/electron/server/tool-executor.ts).
- **Bảo mật:** `authorizationService.authorize()` luôn chạy trước; lỗi phân quyền, xác nhận (`confirmation_required`) và lỗi thực thi không bao giờ được cache.
