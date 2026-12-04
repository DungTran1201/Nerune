---
id: MEM-P02-SYS-ARCH
title: "P02 System Architecture — Modular Monolith & Cloud-First Memory Topology"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# P02 System Architecture — Autonomous Companion Memory Engine

## 1. Architectural Style Decision: Modular Monolith Over Microservices

Because `YourCustomWaifu` runs primarily as a desktop-first Electron application paired with an optional/target Cloud Sync service (`ADR-0007`), the TypeScript Control Plane implements memory as a **Modular Monolith** split into **10 explicit bounded domains** sharing an atomic SQLite WAL transaction coordinator while exposing narrow asynchronous queues and versioned REST/NDJSON contracts.

---

## 2. Diagram 1 — System Context & Process Container Topology

```mermaid
flowchart TB
    User["Authenticated User<br/>(Desktop Workspace & Stage)"]
    ExtAI["External LLM Providers<br/>(Gemini | OpenAI | Anthropic | Local)"]
    CloudAuth["Future Cloud Memory Sync<br/>(Phase B Authoritative Store)"]

    subgraph ElectronDesktop ["Electron Desktop App"]
        UI["Vue 3 Renderer<br/>6-Area Read-Only Observatory<br/>+ Chat Workspace"]
        Preload["Context-Isolated Preload<br/>(ipcBridge Allowlist)"]
        TS["TypeScript Fastify Control Plane<br/>(Sole Durable Writer & Policy Gate)"]
        SQLite[("Local SQLite WAL<br/>16 Tables / 3 Tiers<br/>+ FTS5 + Embeddings Cache")]
        Py["Python AI Sidecar<br/>(Sandboxed Process / NDJSON v1.1)<br/>MemoryAttentionRouter Only"]
    end

    User --> UI
    UI --> Preload --> TS
    TS <--> SQLite
    TS <--> |"NDJSON stdin/stdout<br/>(Proposal Only, Zero DB Access)"| Py
    Py <--> ExtAI
    TS -. "Phase B Sync Envelope<br/>(sync_version + Tombstones)" .-> CloudAuth
```

---

## 3. Diagram 2 — Strict Authority Boundary (AI Sidecar vs Control Plane)

```mermaid
flowchart LR
    subgraph Sidecar ["Untrusted Proposal Zone: Python AI Sidecar"]
        Router["MemoryAttentionRouter"]
        Extractor["Claim & Synapse Extractor"]
        ConvForget["Conversational Forget Classifier"]
        Proposal["MemoryChangeSet JSON<br/>(Schema Validated, Read-Only)"]
        Router --> Extractor & ConvForget --> Proposal
    end

    subgraph ControlPlane ["Authoritative Governance Zone: TS Control Plane"]
        Val["ChangeSetValidator"]
        Pol["5-Setting & Sensitive Policy Gate"]
        Tomb["Tombstone & Idempotency Guard"]
        ForgetGuard["User-Direct Provenance Guard"]
        Commit["SQLite Atomic TX + Sync Outbox"]
        Val --> Pol --> Tomb --> ForgetGuard --> Commit
    end

    Proposal --> |"No SQL Handle"| Val
```

---

## 4. Diagram 3 — Cloud-First Authoritative Dual-Phase Transition Topology

| Decision Dimension | Choice | Rationale |
|---|---|---|
| **Vendor Coupling** | Vendor-neutral HTTP Sync API + Standard Delta Envelope | Baseline `8865a76` (`auth-service.ts`) contains zero Cloud DB; hardcoding Firebase/Supabase now would block local development and violate lock-in neutrality. |
| **Phase A (P04–P12 Local Bridge)** | Local SQLite executes authoritative commits and logs immutable `memory_sync_outbox` deltas + `memory_tombstones`. | Desktop works 100% offline/locally while generating real multi-device sync envelopes and exercising tombstone conflict rules in tests. |
| **Phase B (Cloud Authority Rollout)** | Dedicated Sync Gateway reconciles `device_id`, `sync_version`, CRDT/LWW claim trust ordering, and non-resurrection Tombstones across devices. | Zero desktop schema rewrite required (`sync_version`, `last_synced_at`, `device_id`, `memory_sync_state`, `memory_sync_outbox` already built in Migration `005`). |

```mermaid
flowchart LR
    DevA["Device A: Desktop SQLite<br/>WAL + Outbox + Tombstones"]
    DevB["Device B: Laptop SQLite<br/>WAL + Outbox + Tombstones"]
    Sync["Cloud Sync Gateway<br/>(Phase B Authority)"]
    Reconciler["Conflict & Tombstone Resolver<br/>(Tombstone Wins Always)"]

    DevA --> |"Push deltas + tombstones"| Sync
    DevB --> |"Push deltas + tombstones"| Sync
    Sync --> Reconciler
    Reconciler --> |"Ordered snapshot / delta pull"| DevA
    Reconciler --> |"Ordered snapshot / delta pull"| DevB
```

---

## 5. Multi-Window & Lifecycle Invariants (`AGENTS.md` Compliance)

1. Closing **Workspace** (`BrowserWindow`) never interrupts pending async `memory_learning_jobs` or WAL checkpoint flushes running in the shared Control Plane process until explicit app Quit (`before-quit` drains in-flight TXs cleanly within timeout).
2. Hiding **Avatar Stage** never clears user credentials, working memory, or graph state.
3. Neither Workspace nor Stage renderer holds direct Node.js or SQLite handles; all calls cross strict Preload IPC or CSRF-authenticated Fastify HTTP (`localhost` loopback token).
