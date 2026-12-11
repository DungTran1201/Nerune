---
id: D-SOL-008
title: "Solaris Tool Test Execution Sequence"
domain: solaris
type: sequence
status: approved
owner: application-developer
---

# Solaris Tool Test Execution Sequence

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant WB as ToolWorkbenchOverlay
    participant Route as tool-library.routes.ts
    participant TestSvc as ToolTestService
    participant Reg as ToolDefinitionRegistry
    participant Grant as DirectoryGrantService
    participant Handler as Read-Only Tool Handler
    participant Repo as ToolLibraryRepository

    User->>WB: Click "Run Test"
    WB->>Route: POST /api/v1/tool-library/tools/:id/test (CSRF + Bearer)
    Route->>TestSvc: executeTest(userId, toolId, args)
    TestSvc->>Reg: getToolDefinition(toolId)
    TestSvc->>Repo: getConfiguration(userId, toolId)
    TestSvc->>TestSvc: Validate args against inputSchema & config bounds
    alt Filesystem Tool
        TestSvc->>Grant: resolveAndAuthorize(grantId, relativePath)
        Grant-->>TestSvc: Canonical realPath or 403 error
    end
    TestSvc->>Handler: Run with Promise.race(timeoutMs) & output size cap
    Handler-->>TestSvc: Structured read-only result
    TestSvc->>Repo: saveSanitizedTestRun(summary)
    TestSvc-->>WB: SolarisToolTestResult
```
