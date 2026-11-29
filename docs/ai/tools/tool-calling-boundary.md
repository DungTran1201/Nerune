---
id: AI-TOOLS
title: Structured Tool Calling Security Boundary
domain: ai
status: verified
owner: application-security-reviewer
last_verified: 2026-11-29
---

# Tool Calling Boundary

Python never executes OS, Electron, filesystem, or SQLite tools directly. Every model-requested tool call traverses `tool_call_request` -> Node `ToolExecutor.execute(userId, ...)` -> parameter schema check + `enabled` + `requiresConfirmation` user gate -> `tool_call_result`.
