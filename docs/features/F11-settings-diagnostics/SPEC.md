---
id: FEAT-011
title: "F11 — Application Settings and Diagnostics"
domain: features
owner: application-developer
status: verified
last_updated: 2026-11-29
---

# F11 — Application Settings and Diagnostics

## 1. Functional Scope & Purpose
F11 provides application configuration persistence (themes, window bounds, overrides), platform diagnostics, system tray management, and safe logging.

## 2. Current Implementation
- **Configuration Persistence:** `userData/waifu-stage-config.json` stores `avatarConfig`, `workspaceBounds`, and per-avatar model presentation overrides (`avatarOverrides`).
- **Diagnostics API:** `GET_DIAGNOSTICS` IPC channel returns platform (`electron` vs `web`), version, environment, capabilities, OS architecture, and runtime details.
- **Safe Logging:** Telemetry and debug logs strip any potential credential substrings.

## 3. Requirements & Acceptance Criteria
- AC-01: Window bounds must be sanitized against current screen dimensions to prevent off-screen rendering.
- AC-02: Diagnostics must accurately reflect platform capabilities.
- AC-03: Configuration reset must restore defaults safely without destroying the database.

## Traceability & Cross-References

- **Feature ID**: `F-011` — **Settings, Diagnostics & Runtime Health**

### Related Diagrams
- **`D-AI-004`** (Python Sidecar Process Lifecycle & Crash Recovery) — [`diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md`](../../../diagrams/ai-runtime/D-AI-004-runtime-lifecycle.md)
- **`D-DEP-002`** (Desktop & Python Sidecar Runtime Resolution) — [`diagrams/deployment/D-DEP-002-runtime-packaging.md`](../../../diagrams/deployment/D-DEP-002-runtime-packaging.md)
- **`D-SYS-003`** (Monorepo Workspace Component Overview) — [`diagrams/system/D-SYS-003-component-overview.md`](../../../diagrams/system/D-SYS-003-component-overview.md)

### Related Documents
- **`OPS-RUNTIME`** (Runtime Lifecycle & Sidecar Management) — [`docs/operations/runtime-management.md`](../../operations/runtime-management.md)
- **`OPS-TROUBLESHOOT`** (Troubleshooting Guide) — [`docs/operations/troubleshooting.md`](../../operations/troubleshooting.md)
- **`ARCH-COMP-DEPLOY`** (Component & Deployment Architecture) — [`docs/architecture/system/COMPONENT-AND-DEPLOYMENT.md`](../../architecture/system/COMPONENT-AND-DEPLOYMENT.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/routes/runtime.routes.ts`](../../../apps/desktop/electron/server/routes/runtime.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/health-assets.routes.ts`](../../../apps/desktop/electron/server/routes/health-assets.routes.ts)
- **Code**: [`apps/desktop/electron/server/services/logger.ts`](../../../apps/desktop/electron/server/services/logger.ts)
- **Code**: [`services/ai-runtime/src/ycw_runtime/logging_setup.py`](../../../services/ai-runtime/src/ycw_runtime/logging_setup.py)
- **Code**: [`apps/desktop/src/workspace/views/SettingsView.vue`](../../../apps/desktop/src/workspace/views/SettingsView.vue)
- **Code**: [`apps/desktop/src/workspace/views/DiagnosticsView.vue`](../../../apps/desktop/src/workspace/views/DiagnosticsView.vue)
- **Test**: [`apps/desktop/tests/server-startup.spec.ts`](../../../apps/desktop/tests/server-startup.spec.ts)
- **Test**: [`apps/desktop/tests/workspace-contracts.spec.ts`](../../../apps/desktop/tests/workspace-contracts.spec.ts)
- **Test**: [`apps/desktop/tests/ipc-contract.spec.ts`](../../../apps/desktop/tests/ipc-contract.spec.ts)
