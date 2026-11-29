---
id: D-SEC-003
title: Tool Authorization & User Confirmation Sequence
domain: security
type: sequence
status: verified
owner: application-security-reviewer
related_docs:
  - docs/features/F08-tools-permissions/SPEC.md
  - docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md
related_features:
  - F08-TOOLS
  - F06-CHAT
last_verified: 2026-11-29
---

# Tool Authorization & User Confirmation Sequence

## Purpose
Illustrates how `ToolExecutor` enforces enablement, schema types, and explicit user confirmation whenever Python proposes a tool call.

## Diagram

```mermaid
sequenceDiagram
    autonumber
    participant Py as Python AI Sidecar
    participant TS as ToolExecutor (TypeScript)
    participant DB as SQLite tools table
    participant UI as ChatView Confirm Banner

    Py->>TS: NDJSON tool_call_request { callId, toolNameOrId, arguments, confirmed: false }
    TS->>DB: Lookup user tool record
    alt Unknown or Disabled
        TS-->>Py: tool_call_result { success: false, error: unknown_tool | tool_disabled }
    else requiresConfirmation == true and !confirmed
        TS-->>Py: tool_call_result { success: false, error: confirmation_required }
        Py-->>UI: finishReason = tool_confirmation_required + pendingConfirmations
        UI-->>TS: User clicks Allow -> re-submit confirmedToolCallIds: [callId]
    else Authorized & Schema Valid
        TS->>TS: validateParameters() + 5s timeout + 64KB cap
        TS-->>Py: tool_call_result { success: true, result }
    end
```

## Components
- ToolExecutor: Single authoritative enforcement point across HTTP `/tools/:id/execute` and AI loop.

## Related Documents
- [`docs/features/F08-tools-permissions/SPEC.md`](../../docs/features/F08-tools-permissions/SPEC.md)
- [`docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md`](../../docs/architecture/integration/TYPESCRIPT-PYTHON-PROTOCOL.md)
