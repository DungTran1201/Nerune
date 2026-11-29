# Desktop Test Suite Taxonomy

All TypeScript Vitest suites in `apps/desktop/tests/` remain cleanly discoverable by `vitest.config.ts` and are categorized across seven engineering test disciplines:

| Category | Suites | Purpose |
|---|---|---|
| **Unit** | `vrm-blink.spec.ts`, `vrm-parsing.spec.ts`, `vrm-pose.spec.ts`, `workspace-contracts.spec.ts`, `store-rollback.spec.ts`, `fetch-resilience.spec.ts`, `guest-preview.spec.ts`, `menubar-notch.spec.ts` | Pure logic, state rollback, VRM math/parsing, geometry & contracts |
| **Integration** | `auth.spec.ts`, `chat-streaming-tools.spec.ts`, `companion-configuration.spec.ts`, `companion-memory.spec.ts`, `companion-storage.spec.ts`, `conversation-manager.spec.ts`, `provider-chat-runtime.spec.ts`, `provider-security-tool-loop.spec.ts`, `python-sidecar-integration.spec.ts`, `server-startup.spec.ts`, `tool-executor.spec.ts` | SQLite persistence, Conversation CRUD/pinning/multimodal attachments, HTTP/SSE routers, ToolExecutor, Python Sidecar bridge |
| **E2E / Flow** | `companion-e2e-flow.spec.ts`, `stage-lifecycle.spec.ts`, `ipc-contract.spec.ts`, `ai-runtime-contracts.spec.ts` | Cross-layer companion workflows, window lifecycle, schema conformance |
| **Security** | `crypto-security.spec.ts`, `security.spec.ts` | AES-256-GCM vault, PBKDF2/scrypt, Electron sender/CSP/sandbox guards |
| **Visual / UI** | `auth-ui.spec.ts`, `auth-3d-environment.spec.ts`, `companion-ui.spec.ts`, `tools-ui.spec.ts`, `entry-navigation.spec.ts`, `responsive-layout.spec.ts` | Vue component states, accessibility, frameless navigation, layout invariants |
| **AI Evaluation** | `ai-evaluation-suite.spec.ts` | Deterministic prompt, memory ranking, and structured tool evaluation |
| **Native Smoke / Performance** | `apps/desktop/scripts/smoke-launch.mjs`, `services/ai-runtime/tests/`, `services/ai-runtime/scripts/benchmark_sidecar.py` | Electron real window boot (`test:smoke`, `test:guest`), Python `pytest`, sidecar latency/RSS |

Run commands:
- `pnpm test` — all 31 TypeScript suites
- `py -3.12 -m pytest services/ai-runtime/tests -v` — Python Sidecar unit & protocol suites
- `pnpm test:smoke` / `pnpm test:guest` — real Electron native launch checks
