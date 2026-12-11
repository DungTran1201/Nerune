---
id: D-SOL-007
title: "Solaris Tool Catalog Domain Model"
domain: solaris
type: erd
status: approved
owner: system-architect
---

# Solaris Tool Catalog Domain Model

```mermaid
erDiagram
    TOOL_CATEGORY_DEFINITION ||--|{ TOOL_CATALOG_DEFINITION : contains
    TOOL_CATALOG_DEFINITION ||--o{ TOOL_CONFIGURATION : configures
    TOOL_CATALOG_DEFINITION ||--o{ TOOL_TEST_RUN : records
    DIRECTORY_GRANT ||--o{ TOOL_TEST_RUN : authorizes

    TOOL_CATEGORY_DEFINITION {
        string id PK
        string displayName
        string description
        json planetPresentation
        json orbitConfig
        json rotationConfig
    }
    TOOL_CATALOG_DEFINITION {
        string id PK
        string categoryId FK
        string name
        string version
        string permissionScope
        json inputSchema
        json configSchema
        json uiHints
        json satelliteOrbit
    }
    TOOL_CONFIGURATION {
        string userId PK
        string toolId PK
        json values
        int schemaVersion
        string updatedAt
    }
    TOOL_TEST_RUN {
        string id PK
        string userId
        string toolId FK
        string status
        int durationMs
        json inputSummary
        json resultSummary
        string executedAt
    }
    DIRECTORY_GRANT {
        string grantId PK
        string kind
        string label
        string rootRealPath
        string createdAt
    }
```
