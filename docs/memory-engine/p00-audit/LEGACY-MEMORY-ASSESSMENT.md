---
id: MEM-P00-LEGACY-ASSESSMENT
title: "P00 Legacy Memory Assessment — F07 Migration 003 & 004 Critique"
domain: architecture
owner: principal-system-architect
status: draft
last_updated: 2026-12-01
---

# P00 Legacy Memory Assessment

## 1. Dual-Schema Fragmentation (`memories` vs `memory_neurons`)

At baseline `8865a76`, F07 operates a split-brain persistence model inside `apps/desktop/electron/server/companion-repository.ts` (`lines 761-940`):

1. **`memories` table (`Migration 003`)**:
   - Schema carries only `id, user_id, agent_id, category, content, confidence, last_recalled_at, created_at, updated_at`.
   - Lacks privacy classification, `valid_from` / `valid_until`, provenance links, tombstone resistance, and graph identity.
2. **Dual-Write Synchronization Hacks**:
   - `createMemory` (`lines 824-866`) inserts into `memories` and calls `neuronService.createOrReinforce(..., { skipLegacySync: true })`.
   - `updateMemory` (`lines 868-913`) updates `memories` and calls `neuronService.updateNeuron(..., { skipLegacySync: true })`.
   - `deleteMemory` (`lines 915-933`) calls `lifecycleService.deleteNeuron(..., { hard: true, skipLegacySync: true })` and runs `DELETE FROM memories`.
   - Conversely, legacy `listMemories` and `searchRelevantMemories` continue serving `tool-executor.ts:183-207` and `context-composer.service.ts:144-157`.

**Verdict**: Dual writes create silent divergence risk whenever `memory_neurons` is mutated via `/api/v1/memory-graph/*` or backfill vs `/api/v1/memories/*`. In Migration `005`, `memories` must be **deprecated as a read/write source** and kept solely as a verified pre-migration backup snapshot (and optional read-only compatibility shim if needed during P04 transition, never written directly).

---

## 2. Critique of Static Regex Extraction

Both `apps/desktop/electron/server/memory/ingestion.service.ts` (`lines 33-100`) and `services/ai-runtime/src/ycw_runtime/memory/extractor.py` (`lines 11-100`) rely on hardcoded English/Vietnamese regex patterns (`LOCAL_EXTRACTION_RULES` / `EXTRACTION_RULES`):

- **False Positives**: Hypothetical questions (*"If my goal is X..."*), roleplay, pasted articles, or negated statements frequently match `I like`, `my goal is`, or `my favorite`.
- **No Conversational Pragmatics**: Regexes cannot detect small talk, jokes, sarcasm, task-local context (which belongs in TTL Working Memory, not long-term graph), or implicit updates/contradictions (*"I moved out of Hanoi last week"* vs *"I live in Hanoi"*).
- **Direct Write without Validation**: Matched regexes immediately execute graph writes synchronously in `chat.routes.ts:326-345` before an assistant reply is even generated.
- **No Source Epistemics**: A statement extracted from a URL document or model hallucination can look identical to confirmed user facts if callers bypass provenance checks.

---

## 3. Critique of Agent-Partitioned Scoping

In `apps/desktop/electron/server/memory/repositories.ts:178-186` and `companion-repository.ts:774-777`:

```sql
AND (agent_id IS NULL OR agent_id = ?)
```

- When a user teaches Agent A *"I am allergic to peanuts"*, `createMemory` or `ingest` attaches `agent_id = agentA.id`.
- When the user switches to Agent B, `(agent_id IS NULL OR agent_id = agentB.id)` **hides** the peanut allergy learned by Agent A.
- Switching between Gemini, OpenAI, or specialized personas under the same user breaks continuity—directly violating **ONE USER = ONE MEMORY GRAPH**.

**Target Fix**: Decouple **authorship provenance** (`learned_by_agent_id`) from **retrieval visibility** (`visibility_scope`: `user_global | agent_scoped | project_scoped | user_private`), making durable personal facts/constraints/preferences `user_global` by default.

---

## 4. Assessment of Reusable Migration `004` Foundations

Not everything in F07 should be discarded. The following components from Migration `004` (`ADR-0005` / `ADR-0006`) are structurally sound and should be **evolved rather than scrapped**:

| Existing Component | Strength to Preserve | Required Evolution in Redesign |
|---|---|---|
| `<memory_capsule trust="untrusted_data">` (`context-compiler.service.ts:13-72`) | Sanitizes prompt-injection delimiters, adds security preamble, enforces char budget (`280..12000`), deduplicates `contentHash`. | Incorporate `trust_state` badges, conflict warnings across Claims, Working Memory separation, and enforce usage across `memory_recall` too. |
| `memory_index_outbox` (`database.ts:487-502`) | Transactional outbox pattern guarantees eventual index consistency without corrupting authoritative rows on vector/FTS failures. | Extend pattern into **`memory_sync_outbox`** for Cloud-first multi-device replication and rebuildable vector/FTS projection workers. |
| Hybrid Scoring Formula (`retrieval.service.ts:15-100`) | Combines lexical + semantic + recency decay + bounded graph expansion + epistemic weighting. | Upgrade weighting to consume `trust_state` (`corroborated > unverified > contested`), `importance`, `salience`, and Topic->Claim->Synapse traversal. |
| Version Snapshots (`memory_neuron_versions`) | Tracks history of content/status changes with `change_reason`. | Promote to **`memory_claim_versions`** linked to `memory_learning_events` and rollback/audit history. |
