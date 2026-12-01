---
id: MEM-P03-PLATFORM-CONTRACTS
title: "P03 Platform Contracts Specification — TypeScript DTOs & IPC Boundaries"
domain: architecture
owner: backend-engineer
status: draft
last_updated: 2026-12-01
---

# P03 `@vrm/platform-contracts` & Electron IPC Spec

Target updates to `packages/platform-contracts/src/` (implemented starting **P04**; zero TypeScript edits performed in P00–P03):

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
  | "retracted"
  | "soft_forgotten";

export type ClaimLifecycleState =
  | "active"
  | "superseded"
  | "archived"
  | "soft_forgotten"
  | "purged";

export type VisibilityScope =
  | "user_global"
  | "agent_scoped"
  | "project_scoped"
  | "user_private";

export type SensitiveMemoryPolicy = "block" | "redact" | "allow_with_consent";

export interface UserMemoryProfileDTO {
  userId: string;
  globalLearningEnabled: boolean;
  globalMemoryUsageEnabled: boolean;
  sensitiveMemoryPolicy: SensitiveMemoryPolicy;
  softForgetRetentionDays: number;
}

export interface AgentMemoryPolicyDTO {
  agentId: string;
  memoryContextEnabled: boolean;
  memoryLearningEnabled: boolean;
  defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
}
```

## 2. Electron Preload / Renderer Boundary (`AGENTS.md` Invariant)

- Electron Main & Renderer communicate **strictly** via typed Preload invoke channels (`memory:overview`, `memory:policy:update`, `memory:forget`, `memory:restore`) or authenticated Fastify HTTP routes under `memory-observatory-api.yaml`.
- Legacy Pinia store CRUD methods (`addMemory`, `createGraphNeuron`, `updateGraphNeuron`, `confirmGraphNeuron`, `createGraphSynapse`, `deleteGraphSynapse`) are slated for removal in **P10** and replacement by read-only Observatory selectors + Governance dispatchers.
- Renderer processes **never** import `node:sqlite`, HMAC keys, or raw filesystem export paths directly.
