---
id: MEM-P03-NDJSON
title: "P03 NDJSON Protocol Contracts — Sidecar Attention Router & ChangeSet"
domain: architecture
owner: ai-engineer
status: accepted
last_updated: 2026-12-02
---

# P03 NDJSON Sidecar Contracts (Autonomous Memory Extension)

Full JSON Schema Draft 2020-12 contracts: [`protocol-envelope.schema.json`](../../../schemas/ai-runtime/protocol-envelope.schema.json) and [`autonomous-memory.schema.json`](../../../schemas/ai-runtime/autonomous-memory.schema.json).

## 1. Protocol Invariants (`ADR-0004`, `ADR-0012`, `ADR-0015`)

1. **Additive Envelope Compatibility**: `memory_route_request` and `memory_route_result` are registered inside `protocol-envelope.schema.json` (`protocolVersion: "1.0"`), preserving live `chat_request` streaming compatibility.
2. **Sidecar Read/Propose Isolation**: Python frames carry **NO SQLite connection strings, encryption keys, or direct mutation commands**. Python returns strictly typed proposals (`MemoryRouteResult`) which TS `ChangeSetValidator` validates before committing.
3. **Zero Blocking Hot Path**: `memory_route_request` is dispatched asynchronously by `LearningJobScheduler` after streaming completes.

---

## 2. Control Plane -> Python Request Frames

### `memory_route_request`
| Field | Type | Required | Description |
|---|---|---|---|
| `type` | `"memory_route_request"` | Yes | Frame discriminator |
| `requestId` | `string` | Yes | Unique correlation & idempotency ID |
| `userId` | `string` | Yes | Authenticated graph owner |
| `agentId` | `string \| null` | Yes | Attribution persona ID |
| `conversationId` | `string` | Yes | Active session ID |
| `messageId` | `string` | Yes | Triggering turn message ID |
| `provenanceSource` | `ProvenanceSource` | Yes | Pre-classified by TS Control Plane (`user_direct` ONLY for primary user bubble; `tool_or_document` for attachments/URLs) |
| `sensitiveMemoryPolicy` | `SensitiveMemoryPolicy` | Yes | Active user privacy gate (`block \| redact \| allow_with_consent`) |
| `userUtterance` | `string` | Yes | Turn user message |
| `assistantReply` | `string \| null` | No | Turn assistant response |
| `activeTopicsSummary` | `TopicHint[]` | Yes | Lightweight existing topic keys (`canonicalKey`, `label`) for reuse |

---

## 3. Python -> Control Plane Proposal Frames

### `memory_route_result`
Returns `decision`: `"discard" | "working_memory" | "changeset" | "conversational_forget"`:
- **`discard`**: Includes `discardReason` (`greeting_filler | low_salience | transient_chatter`).
- **`working_memory`**: Contains `workingMemoryProposals[]` (`scopeKind: "session" | "task_24h"`, `content`, `salienceScore`, `ttlSeconds <= 86400`).
- **`changeset`**: Contains `changeSet` (`changesetId`, `userId`, `idempotencyKey`, `claimOps[]` [`create | reinforce | supersede | contest | retract` with `topicCanonicalKey`, `topicLabel`, `domainKind`, `subjectSlot`, `statement`, `provenanceSource`, `proposedVisibilityScope`, `privacyClassification`, `confidence`, `importance`, `salienceScore`, `evidenceExcerpt`, `validUntil`], and `synapseOps[]`).
- **`conversational_forget`**: Emitted only as a hint (`forgetHint: { targetQuery, requestedMode: "soft" | "hard" }`). TS `ConversationalForgetGuard` rejects cleanly if TS-side `provenanceSource !== "user_direct"`.
