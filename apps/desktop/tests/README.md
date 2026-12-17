# Desktop Test Suite Taxonomy

All **73 TypeScript Vitest suites** in `apps/desktop/tests/` are split across Vitest 4 `node` (49 pure Node/`node:sqlite`/contract/sidecar suites) and `jsdom` (24 Vue/DOM suites) projects in `vitest.config.ts` and `apps/desktop/vitest.config.ts`:

| Category | Representative Suites | Purpose |
|---|---|---|
| **Unit & Contracts** | `vrm-blink.spec.ts`, `vrm-parsing.spec.ts`, `vrm-pose.spec.ts`, `workspace-contracts.spec.ts`, `store-rollback.spec.ts`, `fetch-resilience.spec.ts`, `guest-preview.spec.ts`, `menubar-notch.spec.ts`, `spatial-graph-layout.spec.ts`, `galaxy-domain-mapping.spec.ts`, `galaxy-simulation-sync.spec.ts`, `solaris-simulation.spec.ts` | Pure logic, state rollback, VRM math/parsing, geometry, galaxy/Solaris physics & contracts |
| **ACCE & Context Management** | `acce-p00-baseline.spec.ts` – `acce-p07-evaluation.spec.ts`, `context-management.spec.ts` | Intent routing, metadata-first dynamic skill/tool loading, tool execution optimizer, prompt cache stability, budget manager, snapshot compression |
| **Neural & Autonomous Memory** | `hierarchical-tree-memory.spec.ts`, `autonomous-memory-engine.spec.ts`, `autonomous-memory-migration.spec.ts`, `autonomous-memory-retrieval-cutover.spec.ts`, `amem-11-regression-audit.spec.ts`, `migration-006.spec.ts`, `document-ingestion-pipeline.spec.ts`, `source-forget-tombstone.spec.ts`, `cross-conversation-memory-recall.spec.ts`, `neural-memory-*.spec.ts` | SQLite Migrations `004`–`019`, 3-level Beam Tree routing, cross-branch synapse lazy hydration, auto-split (>64 claims), 12-target Hard Forget, ingestion pipeline, crash recovery |
| **Integration & Runtime** | `auth.spec.ts`, `account-profile-security.spec.ts`, `chat-streaming-tools.spec.ts`, `chat-code-sandbox.spec.ts`, `code-sandbox-packages.spec.ts`, `companion-*.spec.ts`, `conversation-manager.spec.ts`, `model-manager.spec.ts`, `model-usage-dashboard.spec.ts`, `provider-chat-runtime.spec.ts`, `python-sidecar-integration.spec.ts`, `agent-vision.spec.ts`, `agent-galaxy-production.spec.ts`, `solaris-tool-domain.spec.ts`, `solaris-memory-and-agent-bridge.spec.ts`, `server-startup.spec.ts`, `tool-executor.spec.ts` | SQLite persistence, HTTP/SSE routers, ToolExecutor, Solaris F13 bridge, Agent Vision YOLO ONNX, Python Sidecar NDJSON |
| **E2E / Flow** | `companion-e2e-flow.spec.ts`, `stage-lifecycle.spec.ts`, `ipc-contract.spec.ts`, `ai-runtime-contracts.spec.ts` | Cross-layer companion workflows, window lifecycle, schema conformance |
| **Security** | `crypto-security.spec.ts`, `security.spec.ts`, `document-ingestion-security.spec.ts`, `provider-security-tool-loop.spec.ts`, `solaris-filesystem-security.spec.ts` | AES-256-GCM vault, PBKDF2/scrypt, Electron sender/CSP/sandbox guards, SSRF/path traversal gates |
| **Visual / UI** | `auth-ui.spec.ts`, `auth-3d-environment.spec.ts`, `account-profile-ui.spec.ts`, `companion-ui.spec.ts`, `galaxy-ui.spec.ts`, `solaris-ui.spec.ts`, `memory-graph-ui.spec.ts`, `memory-ingest-ui.spec.ts`, `tools-ui.spec.ts`, `entry-navigation.spec.ts`, `responsive-layout.spec.ts` | Vue component states, accessibility, frameless navigation, layout invariants |
| **AI Evaluation** | `ai-evaluation-suite.spec.ts` | Deterministic prompt, memory ranking, and structured tool evaluation |
| **Native Smoke / Performance** | `apps/desktop/scripts/electron-smoke.cjs`, `apps/desktop/scripts/guest-smoke.cjs`, `apps/desktop/scripts/benchmark-neural-memory.mjs`, `services/ai-runtime/tests/`, `services/ai-runtime/scripts/benchmark_sidecar.py` | Electron real window boot (`test:smoke`, `test:guest`), Neural Memory 5k-claim benchmark, Python `pytest` (11 files, 46 tests), sidecar latency/RSS |

Run commands:
- `pnpm test` — builds workspace packages and runs all 73 TypeScript Vitest suites
- `py -3.12 -m pytest services/ai-runtime/tests -v` — Python Sidecar unit, capability & protocol suites (46 tests)
- `pnpm --filter @vrm/desktop bench:memory` — 5,000-claim / 14,750-synapse Neural Memory benchmark
- `pnpm --filter @vrm/desktop bench:memory:compare` — 1k / 5k / 15k head-to-head Tree-Hybrid vs Flat-Legacy benchmark
- `pnpm test:smoke` / `pnpm test:guest` — real Electron native launch checks
