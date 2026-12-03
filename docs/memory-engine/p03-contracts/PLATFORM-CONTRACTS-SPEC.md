---
id: MEM-P03-PLATFORM-CONTRACTS
title: "P03 Platform Contracts Specification — TypeScript DTOs & IPC Boundaries"
domain: architecture
owner: backend-engineer
status: accepted
last_updated: 2026-12-02
---

# P03 `@vrm/platform-contracts` & Electron IPC Spec

Implemented in [`packages/platform-contracts/src/autonomous-memory.ts`](../../../packages/platform-contracts/src/autonomous-memory.ts) and exported from [`packages/platform-contracts/src/index.ts`](../../../packages/platform-contracts/src/index.ts).

## 1. Canonical TypeScript Union Types & DTOs

```typescript
export type ProvenanceSource =
  | "user_direct"
  | "tool_or_document"
  | "model_generated"
  | "inferred_unverified";

export type TrustState =
  | "unverified"
  | "corroborated"
  | "contested"
  | "retracted";

export type ClaimLifecycleState =
  | "active"
  | "superseded"
  | "archived"
  | "soft_forgotten"
  | "purged";

export type VisibilityScope = "user_global" | "agent_scoped" | "user_private";

export type PrivacyClassification =
  | "public_profile"
  | "standard"
  | "sensitive"
  | "restricted";

export type SensitiveMemoryPolicy = "block" | "redact" | "allow_with_consent";
```

## 2. Electron Preload / Renderer Boundary (`AGENTS.md` Invariant)

- Electron Main & Renderer communicate **strictly** via typed Preload invoke channels or authenticated Fastify HTTP routes under `memory-observatory-api.yaml`.
- Legacy Pinia store CRUD methods (`addMemory`, `createGraphNeuron`, `updateGraphNeuron`, `confirmGraphNeuron`, `createGraphSynapse`, `deleteGraphSynapse`) remain bridged until `AMEM-10` Observatory UI cutover.
- Renderer processes **never** import `node:sqlite` or access `vrm.db` directly.
