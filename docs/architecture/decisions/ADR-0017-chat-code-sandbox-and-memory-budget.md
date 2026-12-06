---
id: ADR-0017
title: "ADR-0017: Chat Code Sandbox Side Pane & Zero-Idle-RAM Execution Budget"
domain: architecture
owner: system-architect
status: accepted
last_updated: 2026-12-06
---

# ADR-0017: Chat Code Sandbox Side Pane & Zero-Idle-RAM Execution Budget

## Status
Accepted (2026-12-06) — Extends [ADR-0004](ADR-0004-hybrid-ts-python-ai-runtime.md) and [`FEAT-006`](../../features/F06-chat-conversation/SPEC.md).

## Context
Users chatting with their AI companion frequently request lightweight HTML/CSS/JS widgets or simple Python scripts. Previously, code returned by the agent appeared only as plain text inside chat bubbles with no split preview/editor drawer and no way to compile or run snippets directly.

Adding an interactive code side pane inside a desktop Electron + Vue app introduces two critical risks:
1. **RAM & Bundle Bloat**: Bundling Monaco/CodeMirror (~10–50 MB), Pyodide WASM (~40–120 MB), or keeping a second persistent Python interpreter or hidden iframes alive would inflate baseline RAM.
2. **Renderer Security**: The main Workspace enforces `script-src 'self'` without `'unsafe-eval'` (`apps/desktop/electron/main/security.ts`). Running untrusted HTML/JS directly in the Workspace DOM or weakening the main CSP would expose `window.desktopAPI`, session cookies, and CSRF tokens.

## Decision
1. **Lazy Single-Instance Right-Side Pane (`ChatCodeSandboxPane.vue`)**:
   - Mounted conditionally with `v-if` inside `ChatView.vue` only when an active code artifact is selected or auto-opened on completion of an assistant turn containing runnable code (`html`, `svg`, `javascript`, `python`).
   - Uses zero third-party editor/WASM dependencies (lightweight native `<pre>` / `<textarea>` with bounded LRU markdown code-block parsing in `code-artifact-parser.ts`).
2. **Isolated HTML/SVG/JS Preview (`<iframe sandbox="allow-scripts">`)**:
   - Never uses `allow-same-origin` (enforces opaque `null` origin).
   - Main Control Plane stores at most 1 ephemeral preview per user (max 8 server-wide, 128 KB max, 5 min TTL) behind a 192-bit cryptographic token (`POST /api/v1/code/preview` -> `GET /api/v1/code/preview/:token`), evicted immediately on `DELETE`.
   - `security.ts` serves a dedicated strict subFrame CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none';`) solely for `/api/v1/code/preview/:token`, leaving the Workspace `CSP_HEADER` strict (`script-src 'self'`).
   - Falls back to `srcdoc` in unit-test / offline web environments without an embedded HTTP server.
3. **Ephemeral One-Shot Isolated Python Runner (`CodeSandboxService`)**:
   - Executes on-demand via `python -I -B -u` (`compile()` syntax validation + `exec()`), holding **0 MB idle RAM** when unused and letting the OS reclaim 100% of memory immediately on exit.
   - Enforces single-flight per user (supersedes any prior active run), scrubbed environment (zero API keys/secrets), ephemeral temp directory deleted in `finally`, 5s default timeout (`15s` max) with process-tree kill, and 64 KB stdout/stderr caps.
4. **No Destructive SQLite Migration**: Code artifacts remain parsed directly from `chat_messages.content` Markdown fences, avoiding duplicate blob storage.

## Options considered
- **Option A — In-browser Pyodide WASM + Monaco Editor**: Rejected due to +80–170 MB RAM footprint, large bundle size, and slow startup.
- **Option B — Execute snippets inside the persistent `ai-runtime` LangGraph sidecar**: Rejected because sidecar state pollution, memory leaks across user snippets, and security isolation between user code and AI provider keys would be compromised.
- **Option C — Lazy single-pane UI + subFrame-isolated HTML preview + ephemeral `python -I -B` runner (Chosen)**: Achieves 0 MB idle RAM, zero new dependencies, strict CSP isolation, and fast deterministic execution.

## Consequences
- Main Workspace keeps strict `script-src 'self'` CSP and passes all existing Electron security invariants.
- Requires local Python 3 (`>= 3.9`) on host for Python execution; reports explicit `503 python_unavailable` if absent rather than faking results.
- Console output in HTML sandbox (`<= 100` entries) and Python stdout/stderr (`<= 64 KB`) are bounded to prevent memory exhaustion.

## Verification
- `apps/desktop/tests/chat-code-sandbox.spec.ts` (parser LRU cache, isolated Python compile/run/syntax-error/timeout/output-cap/env-scrub, ephemeral preview lifecycle & eviction, Vue UI auto-open, edit, compile/run, and unmount cleanup).
- `apps/desktop/tests/security.spec.ts` (strict main CSP preserved).
