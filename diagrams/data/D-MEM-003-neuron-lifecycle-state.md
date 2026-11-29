---
id: D-MEM-003
title: Neuron Epistemic & Lifecycle State Machine
domain: data
type: state
status: verified
owner: data-engineer
related_docs:
  - docs/features/F07-memory/NEURAL-MEMORY-REQUIREMENTS.md
  - docs/architecture/domains/NEURAL-MEMORY-ARCHITECTURE.md
related_features:
  - F07-MEMORY
last_verified: 2026-11-29
---

# Neuron Epistemic & Lifecycle State Machine (`D-MEM-003`)

## Purpose
Defines the valid state transitions for both **Epistemic Status** (preventing AI inferences from silently becoming confirmed truths) and **Storage Lifecycle Status** (active recall, superseding updates, archival, expiration, and deletion).

## Diagram

```mermaid
stateDiagram-v2
    [*] --> Candidate: AI heuristic / low-certainty extraction
    [*] --> Inferred: AI contextual synthesis
    [*] --> UserStated: Explicit first-person user statement
    [*] --> Confirmed: Manual Vault creation / Migration 004 backfill

    state "Epistemic Guardrail (Never Auto-Promoted)" as Epistemic {
        Candidate --> Confirmed: Explicit User Confirm action ONLY
        Inferred --> Confirmed: Explicit User Confirm action ONLY
        UserStated --> Confirmed: Explicit User Confirm / Edit action
    }

    Candidate --> Active: Validated & persisted
    Inferred --> Active: Validated & persisted
    UserStated --> Active: Validated & persisted
    Confirmed --> Active: Validated & persisted

    state "Storage Lifecycle" as Lifecycle {
        Active --> Active: Duplicate reinforcement / User edit (version + 1)
        Active --> Superseded: Newer neuron with 'supersedes' synapse on same subject_key
        Active --> Archived: User archives memory (excluded from default recall)
        Active --> Expired: valid_until < current timestamp
        Archived --> Active: User restores archived neuron
        Superseded --> Archived: Historical retention policy
        Active --> Deleted: User delete action (purges embeddings & active synapses)
        Superseded --> Deleted: User delete / clear vault
        Archived --> Deleted: User delete / clear vault
        Expired --> Deleted: User delete / retention cleanup
    }

    Deleted --> [*]
```

## Components
- **Epistemic Status (`candidate` | `inferred` | `user_stated` | `confirmed`)**: Governs ranking weight and `[inferred - unverified]` disclosure inside `MemoryCapsule`.
- **Lifecycle Status (`active` | `superseded` | `archived` | `expired` | `deleted`)**: Only `active` (and non-expired) neurons participate in automated chat retrieval; `superseded` and `archived` remain inspectable in the Vault UI with full version history.
