---
id: DIAGRAMS-ROOT
title: YourCustomWaifu Diagrams Registry
domain: system
status: approved
owner: system-architect
last_verified: 2026-11-29
---

# System Diagrams Registry (`diagrams/`)

All architectural, sequence, state, data, security, and deployment diagrams are maintained **exclusively as standalone Markdown (`.md`) files** with YAML frontmatter and fenced `mermaid` blocks. Raw `.mmd` files are prohibited in active diagram directories.

---

## IDE Markdown Preview Setup

To render fenced ` ```mermaid ` diagrams cleanly inside your editor:
- **Visual Studio Code**: Install **Markdown Preview Mermaid Support** (`bierner.markdown-mermaid`) and open any `.md` diagram with `Ctrl+Shift+V`.
- **JetBrains IDEs (WebStorm / PyCharm / IntelliJ)**: Enable the bundled **Markdown** plugin and toggle Mermaid support under `Settings -> Languages & Frameworks -> Markdown`.
- **GitHub**: Natively renders ` ```mermaid ` blocks directly in repository view and pull requests.

---

## Diagram Catalog ([`catalog.yaml`](catalog.yaml))

| ID | File | Domain | Type | Status |
|---|---|---|---|---|
| `D-AI-001` | [`ai-runtime/D-AI-001-runtime-architecture.md`](ai-runtime/D-AI-001-runtime-architecture.md) | `ai-runtime` | `architecture` | `verified` |
| `D-AI-002` | [`ai-runtime/D-AI-002-node-python-communication.md`](ai-runtime/D-AI-002-node-python-communication.md) | `ai-runtime` | `sequence` | `verified` |
| `D-AI-003` | [`ai-runtime/D-AI-003-streaming-sequence.md`](ai-runtime/D-AI-003-streaming-sequence.md) | `ai-runtime` | `sequence` | `verified` |
| `D-AI-004` | [`ai-runtime/D-AI-004-runtime-lifecycle.md`](ai-runtime/D-AI-004-runtime-lifecycle.md) | `ai-runtime` | `state` | `verified` |
| `D-AI-005` | [`ai-runtime/D-AI-005-model-manager-and-local-fallback.md`](ai-runtime/D-AI-005-model-manager-and-local-fallback.md) | `ai-runtime` | `flowchart` | `verified` |
| `D-COM-001` | [`companion/D-COM-001-agent-lifecycle.md`](companion/D-COM-001-agent-lifecycle.md) | `companion` | `state` | `verified` |
| `D-COM-002` | [`companion/D-COM-002-prompt-composition.md`](companion/D-COM-002-prompt-composition.md) | `companion` | `flowchart` | `verified` |
| `D-COM-003` | [`companion/D-COM-003-chat-workflow.md`](companion/D-COM-003-chat-workflow.md) | `companion` | `sequence` | `verified` |
| `D-COM-004` | [`companion/D-COM-004-store-state-rollback.md`](companion/D-COM-004-store-state-rollback.md) | `companion` | `sequence` | `verified` |
| `D-COM-005` | [`companion/D-COM-005-chat-code-sandbox.md`](companion/D-COM-005-chat-code-sandbox.md) | `companion` | `sequence` | `verified` |
| `D-DATA-001` | [`data/D-DATA-001-companion-erd.md`](data/D-DATA-001-companion-erd.md) | `data` | `erd` | `verified` |
| `D-DATA-002` | [`data/D-DATA-002-memory-data-flow.md`](data/D-DATA-002-memory-data-flow.md) | `data` | `dataflow` | `verified` |
| `D-DATA-003` | [`data/D-DATA-003-persistence-flow.md`](data/D-DATA-003-persistence-flow.md) | `data` | `dataflow` | `verified` |
| `D-DEP-001` | [`deployment/D-DEP-001-desktop-deployment.md`](deployment/D-DEP-001-desktop-deployment.md) | `deployment` | `deployment` | `verified` |
| `D-DEP-002` | [`deployment/D-DEP-002-runtime-packaging.md`](deployment/D-DEP-002-runtime-packaging.md) | `deployment` | `deployment` | `verified` |
| `D-DES-001` | [`desktop/D-DES-001-electron-process-architecture.md`](desktop/D-DES-001-electron-process-architecture.md) | `desktop` | `architecture` | `verified` |
| `D-DES-002` | [`desktop/D-DES-002-window-lifecycle.md`](desktop/D-DES-002-window-lifecycle.md) | `desktop` | `state` | `verified` |
| `D-DES-003` | [`desktop/D-DES-003-ipc-communication.md`](desktop/D-DES-003-ipc-communication.md) | `desktop` | `sequence` | `verified` |
| `D-SEC-001` | [`security/D-SEC-001-trust-boundaries.md`](security/D-SEC-001-trust-boundaries.md) | `security` | `security` | `verified` |
| `D-SEC-002` | [`security/D-SEC-002-secret-vault-lifecycle.md`](security/D-SEC-002-secret-vault-lifecycle.md) | `security` | `sequence` | `verified` |
| `D-SEC-003` | [`security/D-SEC-003-tool-authorization.md`](security/D-SEC-003-tool-authorization.md) | `security` | `sequence` | `verified` |
| `D-SEC-004` | [`security/D-SEC-004-rate-limit-flow.md`](security/D-SEC-004-rate-limit-flow.md) | `security` | `flowchart` | `verified` |
| `D-SEC-005` | [`security/D-SEC-005-electron-login-sequence.md`](security/D-SEC-005-electron-login-sequence.md) | `security` | `sequence` | `verified` |
| `D-SEC-006` | [`security/D-SEC-006-registration-sequence.md`](security/D-SEC-006-registration-sequence.md) | `security` | `sequence` | `verified` |
| `D-SEC-007` | [`security/D-SEC-007-session-lifecycle-state.md`](security/D-SEC-007-session-lifecycle-state.md) | `security` | `state` | `verified` |
| `D-SEC-008` | [`security/D-SEC-008-account-management-sequence.md`](security/D-SEC-008-account-management-sequence.md) | `security` | `sequence` | `verified` |
| `D-SEC-009` | [`security/D-SEC-009-password-reset-sequence.md`](security/D-SEC-009-password-reset-sequence.md) | `security` | `sequence` | `verified` |
| `D-SEC-010` | [`security/D-SEC-010-reference-threat-boundaries.md`](security/D-SEC-010-reference-threat-boundaries.md) | `security` | `architecture` | `historical` |
| `D-SEC-011` | [`security/D-SEC-011-historical-web-login.md`](security/D-SEC-011-historical-web-login.md) | `security` | `sequence` | `historical` |
| `D-SYS-001` | [`system/D-SYS-001-system-context.md`](system/D-SYS-001-system-context.md) | `system` | `context` | `verified` |
| `D-SYS-002` | [`system/D-SYS-002-container-architecture.md`](system/D-SYS-002-container-architecture.md) | `system` | `container` | `verified` |
| `D-SYS-003` | [`system/D-SYS-003-component-overview.md`](system/D-SYS-003-component-overview.md) | `system` | `component` | `verified` |
| `D-SYS-004` | [`system/D-SYS-004-reference-auth-context.md`](system/D-SYS-004-reference-auth-context.md) | `system` | `context` | `historical` |
| `D-SYS-005` | [`system/D-SYS-005-reference-auth-containers.md`](system/D-SYS-005-reference-auth-containers.md) | `system` | `container` | `historical` |
| `D-SOL-001` | [`solaris/D-SOL-001-component-architecture.md`](solaris/D-SOL-001-component-architecture.md) | `solaris` | `architecture` | `approved` |
| `D-SOL-002` | [`solaris/D-SOL-002-scene-graph.md`](solaris/D-SOL-002-scene-graph.md) | `solaris` | `architecture` | `approved` |
| `D-SOL-003` | [`solaris/D-SOL-003-orbital-simulation.md`](solaris/D-SOL-003-orbital-simulation.md) | `solaris` | `flowchart` | `approved` |
| `D-SOL-004` | [`solaris/D-SOL-004-camera-follow-sequence.md`](solaris/D-SOL-004-camera-follow-sequence.md) | `solaris` | `sequence` | `approved` |
| `D-SOL-005` | [`solaris/D-SOL-005-adaptive-motion-state-machine.md`](solaris/D-SOL-005-adaptive-motion-state-machine.md) | `solaris` | `state` | `approved` |
| `D-SOL-006` | [`solaris/D-SOL-006-workbench-interaction.md`](solaris/D-SOL-006-workbench-interaction.md) | `solaris` | `sequence` | `approved` |
| `D-SOL-007` | [`solaris/D-SOL-007-domain-model.md`](solaris/D-SOL-007-domain-model.md) | `solaris` | `erd` | `approved` |
| `D-SOL-008` | [`solaris/D-SOL-008-tool-test-execution.md`](solaris/D-SOL-008-tool-test-execution.md) | `solaris` | `sequence` | `approved` |
| `D-SOL-009` | [`solaris/D-SOL-009-filesystem-security-boundary.md`](solaris/D-SOL-009-filesystem-security-boundary.md) | `solaris` | `security` | `approved` |
| `D-SOL-010` | [`solaris/D-SOL-010-resource-lifecycle.md`](solaris/D-SOL-010-resource-lifecycle.md) | `solaris` | `state` | `approved` |
