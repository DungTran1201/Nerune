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

Detailed authentication threat analysis: [`identity-and-account-management/08-threat-model.md`](identity-and-account-management/08-threat-model.md).
