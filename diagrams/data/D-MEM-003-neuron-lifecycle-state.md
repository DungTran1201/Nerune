---
id: D-MEM-003
title: "Claim Trust, Lifecycle, Soft Forget Grace & Hard Forget State Machine"
domain: memory
owner: ai-engineer
status: verified
last_updated: 2026-12-02
---

# Claim Trust, Lifecycle, Soft Forget Grace & Hard Forget State Machine

> Dual state model (`trust_state` and `lifecycle_state`) governing corroboration, contradictions, retraction, 30-day Soft Forget grace recovery, and 12-target Hard Forget + anti-resurrection Tombstone enforcement.

```mermaid
stateDiagram-v2
    [*] --> ActiveUnverified: "inferred / tool_or_document"
    [*] --> ActiveCorroborated: "user_direct / user_confirmed"

    ActiveUnverified --> ActiveCorroborated: "User Confirm Feedback or Corroborating Turn"
    ActiveUnverified --> ActiveContested: "Conflicting Evidence Detected"
    ActiveCorroborated --> ActiveContested: "Contradictory Evidence Proposal"
    ActiveContested --> ActiveCorroborated: "User Feedback: Confirm Claim"
    ActiveContested --> ArchivedRetracted: "User Feedback: Retract / Correct"
    ActiveCorroborated --> Superseded: "New Claim Replaces Same Subject Slot"
    ActiveCorroborated --> ArchivedRetracted: "Explicit Retraction"

    ActiveCorroborated --> SoftForgotten: "Soft Forget (Removes FTS5 immediately)"
    ActiveUnverified --> SoftForgotten: "Soft Forget"
    ActiveContested --> SoftForgotten: "Soft Forget"

    SoftForgotten --> ActiveCorroborated: "Restore within Retention Window -> Outbox Re-Index"
    SoftForgotten --> PurgedTombstoned: "Retention Expired (GC Worker)"

    ActiveCorroborated --> PurgedTombstoned: "Hard Forget (confirmIrreversible=true)"
    SoftForgotten --> PurgedTombstoned: "Hard Forget (confirmIrreversible=true)"

    note right of PurgedTombstoned
        12-Target Purge:
        claims, versions, evidence, synapses,
        orphan topics, FTS5, embeddings, working memory,
        redacted events/jobs/audit_logs, outbox,
        VACUUM + WAL truncate + SHA-256 tombstone.
    end note
```
