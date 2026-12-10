---
id: FEAT-013-RULES
title: "F13 Solaris — Business Rules"
domain: features
owner: business-analyst
status: approved
last_updated: 2026-12-10
---

# Solaris — Business Rules

1. **BR-SOL-01 (System-Managed Immutability)**: Tool definitions and categories are registered strictly in code by `ToolDefinitionRegistry`. Users cannot create, edit, rename, delete, or enable/disable tools or categories.
2. **BR-SOL-02 (No Empty Placeholder Planets)**: Only categories with at least one registered operational tool are rendered in the Solar System (`System`, `Filesystem`).
3. **BR-SOL-03 (Sun Role)**: The Sun is strictly a central navigation anchor returning to Solar Overview; it never holds tools or acts as a category.
4. **BR-SOL-04 (Satellite Visibility Rule)**: Satellites are hidden in Solar Overview; focusing a planet reveals only that planet's satellites.
5. **BR-SOL-05 (Configuration Isolation)**: Saving user `ToolConfiguration` overrides never mutates the underlying `ToolCatalogDefinition` or legacy `tools` table.
6. **BR-SOL-06 (Explicit Test Execution)**: Tools execute in Test Playground only when the user explicitly clicks **Run Test**. Opening Workbench never triggers silent execution.
7. **BR-SOL-07 (Read-Only Filesystem Scope)**: All Filesystem tools are read-only and require a valid `DirectoryGrant` issued via native dialog (or test grant registry in tests) plus canonical `realpath` containment and denylist enforcement.
8. **BR-SOL-08 (Truthful Telemetry)**: System tools must never fabricate unavailable metrics (e.g., GPU utilization when `nvidia-smi` is absent, or PDF parsing when no PDF extractor exists).
9. **BR-SOL-09 (Legacy Independence)**: Legacy `ToolExecutor`, `/api/v1/tools*`, `tools`, `agent_tools`, and Python `ToolBridge` remain completely isolated and functional.
