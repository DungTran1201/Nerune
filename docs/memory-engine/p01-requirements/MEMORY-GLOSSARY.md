---
id: MEM-P01-GLOSSARY
title: "P01 Domain Glossary — Autonomous Companion Memory Engine"
domain: requirements
owner: business-analyst
status: draft
last_updated: 2026-12-01
---

# P01 Canonical Domain Glossary

| Term (EN) | Thuật ngữ (VI) | Precise Definition |
|---|---|---|
| **Topic** | Chủ đề tri thức (`memory_topics`) | Canonical entity or concept node organizing related Claims (e.g., `dietary_constraints`, `identity.location`, `tech_stack.preferences`). Replaces conflated topic fields on `memory_neurons`. |
| **Claim (Memory Neuron)** | Mệnh đề trí nhớ (`memory_claims`) | Normalized, atomic propositional statement asserted within a Topic (e.g., *"User is allergic to peanuts"*), carrying independent Provenance, Trust, and Lifecycle state. |
| **Evidence** | Bằng chứng nguồn (`memory_evidence`) | Immutable provenance slice (turn excerpt, timestamp, `conversation_id`, `message_id`, `learned_by_agent_id`, `provenance_source`) justifying why a Claim exists or changed. |
| **Synapse** | Liên kết ngữ nghĩa (`memory_synapses`) | Directed typed edge linking Topic<->Topic, Claim<->Claim, or Claim<->Topic (`supports`, `contradicts`, `refines`, `temporal_next`, `belongs_to`, `co_occurs`). |
| **Working Memory** | Trí nhớ làm việc tạm thời (`working_memory_entries`) | Short-TTL task/session buffer holding immediate instructions or context without polluting the permanent Graph. Expires automatically at `ttl_expires_at`. |
| **MemoryAttentionRouter** | Bộ định tuyến chú ý trí nhớ | Python Sidecar AI component classifying post-turn dialog into: `discard` (noise), `working_memory` (ephemeral), or `MemoryChangeSet` proposal (durable knowledge / contradiction / conversational forget intent). |
| **MemoryChangeSet** | Gói đề xuất thay đổi trí nhớ | Structured, schema-validated JSON proposal emitted by Python Sidecar (never directly written to DB) for atomic evaluation by TypeScript `ChangeSetValidator`. |
| **ChangeSetValidator** | Bộ thẩm định & ghi Control Plane | Sole TypeScript gateway permitted to validate policy, sensitive classification, tombstones, and commit mutations into SQLite & `memory_sync_outbox`. |
| **Tri-Axis Epistemics** | Mô hình nhận thức 3 trục | Independent tracking of **Provenance Source** (`user_direct \| tool_or_document \| model_generated \| inferred_unverified`), **Trust State** (`unverified \| corroborated \| contested \| retracted \| soft_forgotten`), and **Lifecycle State**. |
| **Visibility Scope** | Phạm vi hiển thị | Controls *who* can recall a Claim inside ONE USER's graph: `user_global` (all agents), `agent_scoped`, `project_scoped`, or `user_private` (Hidden/Excluded). |
| **Memory Capsule** | Hộp ngữ cảnh trí nhớ (`<memory_capsule>`) | Provider-independent compiled text block wrapped in `trust="untrusted_data"` security framing injected into Prompts and `memory_recall` responses. |
| **Hide / Exclude** | Ẩn khỏi ngữ cảnh | Non-destructive user governance action moving a Claim to `user_private` so agents stop recalling it while remaining inspectable in Observatory. |
| **Soft Forget** | Quên tạm thời (30 ngày) | Reversible governance action marking a Claim `soft_forgotten`, stripping it from all indexes immediately, and scheduling `Hard Forget` after the 30-day grace window unless restored. |
| **Hard Forget** | Quên vĩnh viễn (12 mục tiêu) | Irreversible purge deleting Claim plaintext across all **12 storage/index/log/outbox targets** and emitting a zero-plaintext Signed Tombstone. |
| **Conversational Forget** | Quên qua hội thoại | Natural-language forget directive accepted **strictly** from `user_direct` messages and routed through governed Forget execution. |
| **Signed Tombstone** | Bia mộ xóa ký số (`memory_tombstones`) | Cryptographic digest (`claim_id` + `content_hash_hmac` + `hmac_signature`) blocking old backups or offline devices from resurrecting a Hard-Forgotten memory. |
| **Memory Observatory** | Đài quan sát trí nhớ | The 6-area read-only Vue UI replacing legacy CRUD screens so users can audit, trace evidence, toggle the 5-setting matrix, and issue Forget/Hide/Restore governance actions. |
| **Verified Restore** | Khôi phục có xác thực | Backup import flow requiring authentication, JSON Schema conformance, SHA-256/HMAC verification, and Tombstone suppression filtering. |
