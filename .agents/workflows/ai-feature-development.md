# Workflow — AI Feature Development Lifecycle

**Primary Owner:** AI Engineer

## Stages
1. Define NDJSON frame & JSON Schema contract updates (`schemas/ai-runtime/` + `packages/platform-contracts/`).
2. Implement Control Plane gateway & `ToolExecutor` permission boundaries (`application-developer`, `security-engineer`).
3. Implement Python Sidecar runner/provider/memory handler (`services/ai-runtime/`) & fallback adapter (`LocalTSRuntimeGateway`).
4. Validate cancellation, timeouts, and secret redaction (`test-engineer`, `performance-engineer`).
5. Run both Vitest & `pytest services/ai-runtime/tests` + update `docs/ai/` & `diagrams/ai-runtime/`.

## Exit Gate
Requires green CI checks and conformance with [DEFINITION-OF-READY-AND-DONE.md](DEFINITION-OF-READY-AND-DONE.md).
