---
id: D-DEP-002
title: Desktop & Python Sidecar Runtime Resolution
domain: deployment
type: deployment
status: verified
owner: devops-sre
related_docs:
  - docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md
  - docs/release/packaging.md
related_features:
  - F02-PROVIDERS
  - F06-CHAT
last_verified: 2026-11-29
---

# Desktop & Python Sidecar Runtime Resolution

## Purpose
Illustrates how `python-interpreter.ts` resolves the Python >=3.11 sidecar vs clean in-process TypeScript fallback.

## Diagram

```mermaid
flowchart TD
    Start["AutoSelectAIRuntimeGateway.pick()"] --> Env{"YCW_PYTHON_BIN >= 3.11?"}
    Env -- Yes --> Spawn["Spawn PythonSidecarGateway (-u -m ycw_runtime.main)"]
    Env -- No --> Venv{"services/ai-runtime/.venv >= 3.11?"}
    Venv -- Yes --> Spawn
    Venv -- No --> Launcher{"py -3.12 / py -3.11 / python3 >= 3.11?"}
    Launcher -- Yes --> Spawn
    Launcher -- No --> Fallback["LocalTSRuntimeGateway (in-process TS fallback)"]
```

## Components
- `resolvePythonRuntimeSpec()`: Caches validated Python >=3.11 binary path per session.
- `LocalTSRuntimeGateway`: Ensures zero-regression operation when Python >=3.11 is not installed.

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
