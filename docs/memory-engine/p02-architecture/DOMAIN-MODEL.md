---
id: MEM-P02-DOMAIN-MODEL
title: "P02 Domain Model — 10-Domain Modular Monolith & Tri-Axis Epistemics"
domain: architecture
owner: data-architect
status: draft
last_updated: 2026-12-01
---

# P02 Domain Model — Bounded Domains & Core Aggregates

## 1. Ten-Domain Modular Monolith Map

| # | Bounded Domain | Owned Tables / Artifacts | Responsibilities |
|---|---|---|---|
| **D1** | **User Memory Identity & Policy** | `user_memory_profiles`, `agent_memory_policies` | 5-setting matrix, global/agent toggles, `sensitiveMemoryPolicy`, default visibility policy. |
| **D2** | **Canonical Knowledge Graph** | `memory_topics`, `memory_claims`, `memory_synapses` | Normalized Topics, atomic Claims, typed Synapses, `user_id` ownership, cross-agent visibility. |
| **D3** | **Provenance, Evidence & Versions** | `memory_evidence`, `memory_claim_versions` | Immutable source tracking, excerpts, learning history diffs, corroboration chains. |
| **D4** | **Working Memory (Short-Term)** | `working_memory_entries` | Session/task scoped ephemeral state with strict `ttl_expires_at` isolation. |
| **D5** | **Autonomous Learning Pipeline** | `memory_learning_jobs`, `memory_learning_events` | Post-turn async queue, Attention Router orchestration, idempotent event audit. |
| **D6** | **ChangeSet Validation & Commit** | `ChangeSetValidator` (Domain Service) | Sole mutation gate: schema check, policy filter, injection scrub, conflict resolution. |
| **D7** | **Retrieval & Context Compilation** | `memory_fts`, `memory_embeddings`, `MemoryCapsule` | Hybrid lexical+semantic+graph ranker, hardened `memory_recall`, untrusted boundary framing. |
| **D8** | **Governance, Forget & Tombstones** | `memory_tombstones`, Hard-Forget Coordinator | Hide/Exclude, Soft Forget (30d), 12-target Hard Forget purge, user-direct Conversational Forget. |
| **D9** | **Multi-Device Sync & Restore** | `memory_sync_state`, `memory_sync_outbox` | Outbox delta tracking, Verified Export/Restore HMAC validation, Tombstone convergence. |
| **D10** | **Observability & Admin Maintenance** | `memory_index_outbox` | 6-area Read-Only Observatory projections, diagnostics, privilege-separated `reconcile`. |

---

## 2. Diagram 4 — Modular Monolith Dependency Map

```mermaid
flowchart TB
    D1["D1: Profile & 5-Setting Policy"]
    D5["D5: Async Learning Queue"]
    D4["D4: Working Memory (TTL)"]
    D6["D6: ChangeSetValidator<br/>(Sole Durable Gate)"]
    D2["D2: Knowledge Graph<br/>(Topics, Claims, Synapses)"]
    D3["D3: Evidence & Versions"]
    D7["D7: Retrieval & Capsule<br/>(Context + memory_recall)"]
    D8["D8: Forget & Tombstones"]
    D9["D9: Sync Outbox & Restore"]
    D10["D10: Observatory & Admin Reconcile"]

    D1 --> D5 & D6 & D7
    D5 --> D6
    D5 --> D4
    D6 --> D2 & D3 & D8 & D9
    D8 --> D2 & D3 & D4 & D9 & D10
    D2 --> D7 & D10
    D3 --> D10
    D9 --> D8
```

---

## 3. Diagram 5 — Topic / Claim / Evidence / Synapse Aggregate Model

```mermaid
flowchart LR
    User["User (user_id)"]
    Topic["Topic<br/>(memory_topics)<br/>canonical_key, label, domain_kind"]
    Claim["Claim (Neuron)<br/>(memory_claims)<br/>statement, tri-axis state, visibility_scope,<br/>learned_by_agent_id (nullable attribution)"]
    Evidence["Evidence<br/>(memory_evidence)<br/>provenance_source, turn_id, excerpt, trust_delta"]
    Version["Claim Version<br/>(memory_claim_versions)<br/>version_no, diff, change_reason"]
    Syn["Synapse<br/>(memory_synapses)<br/>supports | contradicts | refines | temporal_next"]
    Agent["AgentProfile<br/>(Attribution Only; ON DELETE SET NULL)"]

    User --> Topic --> Claim
    Claim --> Evidence
    Claim --> Version
    Claim <--> Syn
    Agent -. "learned_by_agent_id" .-> Claim
```

---

## 4. Diagram 6 — Tri-Axis Epistemic Classification & Precedence

Unlike legacy `epistemic_status` (which mixed source and verification), Target F07 separates **three orthogonal axes**:

1. **`provenance_source`** (Immutable Origin): `user_direct | tool_or_document | model_generated | inferred_unverified`
2. **`trust_state`** (Epistemic Standing): `unverified | corroborated | contested | retracted | soft_forgotten`
3. **`lifecycle_state`** (Operational Residency): `active | superseded | archived | soft_forgotten | purged`

```mermaid
flowchart TD
    In["Candidate Fact Extracted"] --> Src{"Provenance Source?"}
    Src -->|"user_direct"| C1["Initial Trust: corroborated<br/>Weight Multiplier: 1.00"]
    Src -->|"inferred_unverified"| C2["Initial Trust: unverified<br/>Weight Multiplier: 0.65"]
    Src -->|"model_generated"| C3["Initial Trust: unverified<br/>Weight Multiplier: 0.55"]
    Src -->|"tool_or_document"| C4["Initial Trust: unverified<br/>Weight Multiplier: 0.45<br/>(Blocked from Conv-Forget)"]

    C2 & C3 & C4 --> Confirm{"User Feedback or<br/>Repeated User Corroboration?"}
    Confirm -->|"Yes (user_direct)"| C1
    C1 --> Contradict{"Conflicts with Active<br/>Slot Claim?"}
    Contradict -->|"Unambiguous update"| Retract["Prior Claim -> retracted<br/>+ contradicts Synapse"]
    Contradict -->|"Ambiguous mismatch"| Contest["Both -> contested<br/>Surfaced in Observatory"]
```
