---
id: D-COM-005
title: Chat Code Artifact Side Pane & Isolated Compilation
domain: companion
type: sequence
status: verified
owner: system-architect
related_docs:
  - docs/features/F06-chat-conversation/SPEC.md
  - docs/architecture/decisions/ADR-0017-chat-code-sandbox-and-memory-budget.md
related_features:
  - F06-CHAT
last_verified: 2026-12-06
---

# Chat Code Artifact Side Pane & Isolated Compilation

## Purpose
Illustrates how fenced `html`/`svg`/`javascript`/`python` code blocks in assistant replies open the lazy single-instance right-side Code Pane and compile/run in strict isolation with zero idle RAM retention.

## Diagram

```mermaid
sequenceDiagram
  autonumber
  participant Stream as SSE Stream / Chat Store
  participant Parser as code-artifact-parser.ts (LRU Cache)
  participant ChatUI as ChatView.vue
  participant Pane as ChatCodeSandboxPane.vue
  participant Server as code-sandbox.routes.ts
  participant Sandbox as CodeSandboxService
  participant Frame as Isolated iframe (sandbox="allow-scripts")
  participant PyProc as Ephemeral python -I -B

  Stream-->>ChatUI: Assistant message completes with fenced code block
  ChatUI->>Parser: parseMessageContent(content)
  Parser-->>ChatUI: Text segments + runnable CodeArtifactBlock[]
  ChatUI->>Pane: Mount single right-side pane (v-if) with active artifact

  alt Language is HTML / SVG / JavaScript
    Pane->>Server: POST /api/v1/code/preview { language, code }
    Server->>Sandbox: createPreview(userId, language, code) (1 per user, <= 128 KB)
    Sandbox-->>Pane: { previewId, previewPath }
    Pane->>Frame: Load src=/api/v1/code/preview/:id (subFrame CSP connect-src 'none')
    Frame-->>Pane: postMessage bounded console logs (<= 100 entries)
  else Language is Python
    Pane->>Server: POST /api/v1/code/execute { language: "python", code, mode }
    Server->>Sandbox: executePython(userId, code, mode, timeoutMs)
    Sandbox->>PyProc: Spawn isolated python -I -B -u in ephemeral tmpDir
    PyProc->>PyProc: compile() syntax check + bounded exec() + tracemalloc
    PyProc-->>Sandbox: stdout/stderr (<= 64 KB) + exitCode + peakMemoryKb
    Sandbox->>Sandbox: Cleanup tmpDir immediately (0 MB idle RAM)
    Sandbox-->>Pane: CodeExecutionResult JSON
  end

  Pane->>Server: DELETE /api/v1/code/preview/:id (on close / switch / unmount)
```

## Components
- `code-artifact-parser.ts`: Pure fenced-code parser with bounded LRU cache (`200` entries).
- `ChatCodeSandboxPane.vue`: Lazy right-hand split pane supporting code editing, live HTML preview, console ring buffer, and Python compile/run.
- `code-sandbox.service.ts`: Ephemeral preview cache + isolated one-shot Python runner.
