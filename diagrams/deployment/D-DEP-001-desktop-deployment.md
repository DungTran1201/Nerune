---
id: D-DEP-001
title: Desktop Build, Governance & CI Deployment Pipeline
domain: deployment
type: deployment
status: verified
owner: devops-sre
related_docs:
  - docs/release/packaging.md
  - docs/operations/development-guide.md
related_features:
  - F11-SETTINGS
last_verified: 2026-11-29
---

# Desktop Build, Governance & CI Deployment Pipeline

## Purpose
Shows end-to-end validation, TypeScript/Vue compilation, Python runtime testing, and Electron installer packaging.

## Diagram

```mermaid
flowchart LR
    subgraph Sources["Repository Workspaces"]
        Desktop["apps/desktop"]
        Packages["packages/*"]
        PyRuntime["services/ai-runtime"]
        Schemas["schemas/ & docs/ & diagrams/"]
    end

    subgraph Gates["CI Quality & Governance Gates"]
        Gov["Governance Checks (Links, Mermaid, Schemas, Agent Pack)"]
        LintType["pnpm lint & pnpm typecheck"]
        TsTest["pnpm test (Vitest 31+ suites)"]
        PyTest["pytest services/ai-runtime/tests"]
        Build["pnpm build (Main + Preload + Renderer)"]
    end

    subgraph Targets["Distribution Artifacts"]
        WinPkg["Windows Portable / NSIS (electron-builder)"]
        PySide["Bundled / Configured Python >=3.11 Runtime"]
    end

    Desktop --> Gov
    Packages --> Gov
    PyRuntime --> PyTest
    Schemas --> Gov
    Gov --> LintType --> TsTest --> Build --> WinPkg
    PyTest --> PySide
```

## Components
- Governance Gates: Validate Markdown diagrams, relative links, JSON Schemas, and `.agents/` pack.
- Electron Builder: Produces Windows installer packaging desktop shell and bundled sample VRM assets.

## Traceability & Cross-References

### Related Features
- **`F-011`** (Settings, Diagnostics & Runtime Health) — [`FEAT-011` | `docs/features/F11-settings-diagnostics/SPEC.md`](../../docs/features/F11-settings-diagnostics/SPEC.md)

### Related Documents
- **`OPS-DEV-GUIDE`** (Local Development Guide) — [`docs/operations/development-guide.md`](../../docs/operations/development-guide.md)
- **`REL-PACK`** (Desktop & Sidecar Deployment Packaging) — [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md)

### Source Code & Tests
- **Code**: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
- **Code**: [`scripts/governance/validate_repo.py`](../../scripts/governance/validate_repo.py)
- **Code**: [`apps/desktop/package.json`](../../apps/desktop/package.json)
- **Test**: [`apps/desktop/tests/server-startup.spec.ts`](../../apps/desktop/tests/server-startup.spec.ts)
