---
id: MEM-P02-STATE-MACHINES
title: "P02 Memory State Machines — Trust, Lifecycle, Learning Jobs & Sync Outbox"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# P02 Formal State Machines

## 1. Diagram 14 — Claim `trust_state` State Machine

Tracks epistemic credibility independently from storage lifecycle and source provenance (`BR-MEM-07`, `BR-MEM-11`):

```mermaid
stateDiagram-v2
    [*] --> unverified: "tool_or_document / model_generated / inferred_unverified"
    [*] --> corroborated: "user_direct high-confidence statement"

    unverified --> corroborated: "User confirmation or repeat user_direct evidence"
    unverified --> contested: "Conflicting corroborated/unverified evidence"
    unverified --> retracted: "Explicit user correction / contradiction"
    unverified --> soft_forgotten: "User Soft Forget"

    corroborated --> contested: "Ambiguous conflicting signal arrives"
    corroborated --> retracted: "Direct user update supersedes claim"
    corroborated --> soft_forgotten: "User Soft Forget / Conversational Forget"

    contested --> corroborated: "User resolves conflict preferring this claim"
    contested --> retracted: "User resolves conflict rejecting this claim"
    contested --> soft_forgotten: "User Soft Forget"

    retracted --> corroborated: "Explicit reversal (user returns to prior preference)"
    retracted --> soft_forgotten: "User Soft Forget"

    soft_forgotten --> corroborated: "Restore within 30d grace (if previously corroborated)"
    soft_forgotten --> unverified: "Restore within 30d grace (if previously unverified)"
    soft_forgotten --> [*]: "30d expiry GC or Hard Forget -> Tombstone"
```

---

## 2. Diagram 15 — Claim `lifecycle_state` State Machine

Tracks operational residency and retrieval eligibility across indexes and garbage collection:

```mermaid
stateDiagram-v2
    [*] --> active: "ChangeSetValidator commit"

    active --> superseded: "Replaced by newer slot version (kept for history)"
    active --> archived: "Consolidation worker demotes stale low-salience fact"
    active --> soft_forgotten: "User Soft Forget (purge_after_at = now + 30d)"
    active --> purged: "User confirmed Hard Forget (12-target wipe + Tombstone)"

    archived --> active: "New evidence / recall reinforcement"
    archived --> soft_forgotten: "User Soft Forget"
    archived --> purged: "User Hard Forget"

    superseded --> purged: "User Hard Forget"

    soft_forgotten --> active: "Restore from Trash within 30d (FTS/Vector re-indexed)"
    soft_forgotten --> purged: "now >= purge_after_at OR immediate Trash Purge"

    purged --> [*]: "Zero plaintext remains; Tombstone prevents resurrection"
```

---

## 3. Diagram 16 — `memory_learning_jobs` Queue State Machine

Ensures crash-resilient, idempotent post-turn asynchronous execution (`NFR-MEM-02`):

```mermaid
stateDiagram-v2
    [*] --> pending: "Post-turn enqueue (unique idempotency_key)"

    pending --> processing: "Worker claims batch lease (locked_until)"
    pending --> cancelled: "User Hard-Forgotten turn / Vault wiped"

    processing --> completed: "Discard, WorkingMemory, or ChangeSetValidator commit OK"
    processing --> pending: "Transient sidecar timeout / crash (attempts < max_attempts, backoff)"
    processing --> dead_letter: "attempts >= max_attempts OR fatal schema mismatch"

    dead_letter --> pending: "Admin/maintenance retry or recovery pass"
    dead_letter --> purged: "Turn source Hard Forgotten"
```

---

## 4. Diagram 17 — `memory_sync_outbox` & Offline Tombstone Convergence State Machine

Governs multi-device durability across Phase A (Local Bridge) and Phase B (Cloud Sync Authority):

```mermaid
stateDiagram-v2
    [*] --> queued: "Atomic TX appends delta (claim_upsert | tombstone_emit | profile_update)"

    queued --> in_flight: "Sync worker leases ordered batch (sync_version asc)"
    queued --> redacted_tombstoned: "Hard Forget overwrites queued plaintext ops with Tombstone"

    in_flight --> acked: "Cloud / Peer confirms monotonic sync_version accepted"
    in_flight --> conflict_tombstoned: "Remote holds Tombstone -> Local runs 12-target purge"
    in_flight --> queued: "Network timeout / backoff retry"

    conflict_tombstoned --> acked: "Local purge & tombstone persisted"
    redacted_tombstoned --> in_flight: "Propagate tombstone to other devices"
```
