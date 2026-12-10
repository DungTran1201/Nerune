---
id: D-SOL-009
title: "Solaris Filesystem Security Boundary"
domain: solaris
type: security
status: approved
owner: security-engineer
---

# Solaris Filesystem Security Boundary

```mermaid
flowchart TD
    Req["Test Request (grantId, relativePath)"] --> CheckGrant{"Active Grant in\nSolarisDirectoryGrantRegistry?"}
    CheckGrant -->|No / Ungranted Path| Deny1["403 path_not_granted"]
    CheckGrant -->|Yes| CheckHygiene{"Null bytes / UNC /\nWindows Device Name?"}
    CheckHygiene -->|Yes| Deny2["403 invalid_path_syntax"]
    CheckHygiene -->|No| RealPath["Resolve lstatSync & fs.realpathSync"]
    RealPath --> Contain{"isPathContained(\nrootRealPath, targetRealPath)?"}
    Contain -->|No / Symlink Escape| Deny3["403 symlink_escape / path_traversal_blocked"]
    Contain -->|Yes| Denylist{"Blocked Dir (.git/.ssh/Windows)\nor Sensitive File (.env/.key/.db)?"}
    Denylist -->|Yes| Deny4["403 sensitive_path_blocked"]
    Denylist -->|No| Limits{"Extension Allowed &\nSize <= Max &\nNot Binary?"}
    Limits -->|No| Deny5["400 / 413 Validation Error"]
    Limits -->|Yes| ReadOnly["Execute Scoped Read-Only Operation"]
```
