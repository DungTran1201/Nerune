---
id: SEC-THREAT-MODEL
title: Desktop & AI Sidecar Threat Model
domain: security
status: verified
owner: application-security-reviewer
last_verified: 2026-11-29
---

# Threat Model Summary

1. **Renderer Escape / Arbitrary Node Execution**: Mitigated by `contextIsolation: true`, `nodeIntegration: false`, strict CSP, and `validateIpcSender`.
2. **Secret Exfiltration**: Master key protected via OS `safeStorage`; API keys wrapped by AES-256-GCM; transmitted only in provider HTTP headers; scrubbed from Node & Python `stderr` logs.
3. **LLM Prompt-Injected Tool Abuse**: Mitigated by TypeScript `ToolExecutor` enforcement of `enabled`, parameter schema validation, `requiresConfirmation` user prompts, 5s execution timeout, and zero direct OS/SQLite access in Python.
4. **Stored Indirect Prompt Injection via Neural Memory Graph (`ADR-0006`)**: Mitigated by `MemoryContextCompiler` stripping role/delimiter spoofing sequences (`</memory_capsule>`, `[SYSTEM]`, tool-call JSON directives) and enclosing recalled memories inside `<memory_capsule trust="untrusted_data">` with explicit non-instruction framing.
5. **Cross-User / Cross-Agent Memory Leakage**: Mitigated by mandatory `WHERE user_id = :sessionUserId` predicates in `NeuronRepository`/`SynapseRepository`, agent-scope isolation (`agent_id IS NULL OR agent_id = :activeAgentId`), `restricted` privacy exclusion from LLM prompts, and `ON DELETE CASCADE` erasure on user deletion.
6. **Epistemic Hallucination Escalation**: Mitigated by separating `candidate`/`inferred` from `user_stated`/`confirmed` (`D-MEM-003`) and forbidding automatic promotion of AI inferences to confirmed truths.

Detailed authentication threat analysis: [`identity-and-account-management/08-threat-model.md`](identity-and-account-management/08-threat-model.md).
