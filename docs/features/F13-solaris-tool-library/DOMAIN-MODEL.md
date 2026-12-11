---
id: FEAT-013-DOMAIN
title: "F13 Solaris — Domain Model"
domain: features
owner: system-architect
status: approved
last_updated: 2026-12-10
---

# Solaris — Domain Model

See [`D-SOL-007`](../../../diagrams/solaris/D-SOL-007-domain-model.md).

## Entities

1. **`ToolCategoryDefinition`** (System-Managed, Immutable):
   - `id` (`"system" | "filesystem"`), `displayName`, `description`, `planetPresentation` (palette, materialStyle, atmosphereColor, hasRings, radius), `orbitConfig` (`semiMajorAxis`, `eccentricity`, `inclination`, `ascendingNode`, `orbitalSpeed`, `initialPhase`), `rotationConfig` (`axialTilt`, `rotationSpeed`, `rotationDirection`).
2. **`ToolCatalogDefinition`** (System-Managed, Immutable):
   - `id`, `name`, `shortDescription`, `purpose`, `categoryId`, `capabilities[]`, `tags[]`, `version`, `sourceType` (`"builtin-system" | "builtin-filesystem"`), `permissionScope` (`"read-only"`), `availability` (`"available" | "limited" | "unavailable"`), `constraints[]`, `inputSchema` (typed fields + validation rules), `outputSchema` (structured field descriptions), `configSchema` (configurable field definitions), `uiHints`, `presets[]`, `satelliteOrbit` (`radius`, `inclination`, `speed`, `initialPhase`, `colorHex`).
3. **`ToolConfiguration`** (User-Scoped, Mutable):
   - `toolId`, `userId`, `values` (validated against `configSchema`), `schemaVersion`, `updatedAt`. Never mutates `ToolCatalogDefinition`.
4. **`ToolTestRun`** (User-Scoped, Sanitized History):
   - `id`, `toolId`, `userId`, `status` (`"success" | "error"`), `durationMs`, `inputSummary`, `resultSummary`, `errorCode`, `errorMessage`, `executedAt`. Never persists raw large file contents.
5. **`DirectoryGrant`** (Security Authorization Token):
   - `grantId`, `kind` (`"directory" | "file"`), `label`, `rootRealPath` (server/main internal only, never trusted from arbitrary renderer input), `createdAt`.
6. **Future Agent Binding Extension Seam (Not Implemented)**:
   - Future releases may map `ToolCatalogDefinition.id` -> `AgentToolBinding` via an explicit read-only adapter without altering `ToolCatalogDefinition` or `ToolConfiguration`.
