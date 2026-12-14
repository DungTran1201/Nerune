# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.0] - 2026-12-14

### Added — Nerune v1.0.0 Public Desktop Release & Self-Contained Runtime
- **Zero-Prerequisite Windows Installer & Portable Bundle**:
  - Packaged Electron desktop application (`Nerune-Setup-1.0.0.exe` NSIS installer & `Nerune-1.0.0-Portable.exe`) with embedded Node.js runtime, bundled standalone Python 3.12 AI Sidecar (`resources/ai-runtime`), and pre-bundled `AvatarSample_B.vrm` 3D avatar.
  - Relocated packaged SQLite database storage (`vrm.db`) to writable OS `userData` directory and added packaged resource resolution for bundled assets and icons.
- **SOLARIS Agent Galaxy, Adaptive Context & Compression Engine (ACCE) & Local Models**:
  - Multi-agent 3D SOLARIS galaxy workbench with tool authorization bridge and plugin skill linking.
  - Adaptive Context & Compression Engine (ACCE P00–P07) with deterministic-first intent routing, dynamic skill/tool loading, prompt caching analytics, and token budget management.
  - Local offline GGUF (`llama-cpp-python`) and `.safetensors` model management with HuggingFace downloader and hardware evaluation.
- **Exclusive Nerune Branding & Dual-Repository Sync**:
  - Added exclusive Nerune app emblem, vector banner, multi-resolution Windows `.ico` / `.png` icons, and updated `README.md`.
  - Configured dual public/private repository governance and bidirectional sync tooling.

## [0.5.0] - 2026-11-29

### Added — Neural Memory Graph, Hybrid Retrieval, Sandboxed MemoryCapsule & Engineering Governance
- **Neural Memory Graph Foundation (`P01`–`P03`, Migration `004_neural_memory_graph`)**:
  - Added typed `Neuron` and `Synapse` domain models (10 categories, 8 relationship types: `related_to`, `supports`, `contradicts`, `depends_on`, `derived_from`, `supersedes`, `part_of`, `associated_with`), 15-stage lifecycle, provenance lineage (`memory_provenance`), revision history (`memory_neuron_versions`), rebuildable 128-d vector index (`memory_embeddings`), and transactional `memory_index_outbox`.
  - Implemented non-destructive, idempotent backfill of legacy `memories` rows and bidirectional sync in `CompanionRepository` so existing `/api/v1/memories` callers remain 100% compatible.
  - Enforced strict epistemic guardrails preventing AI inferences (`candidate` / `inferred`) from auto-promoting to `confirmed` without explicit user action (`ADR-0006`).
- **Conversational Ingestion, Hybrid Retrieval & Provider-Independent `MemoryCapsule` (`P04`)**:
  - Added stateless NDJSON `memory_extract_request` / `memory_extract_result` (`MemoryExtractor` in `services/ai-runtime`) with local TypeScript fallback, duplicate reinforcement, idempotency keys, and slot-based `supersedes` / `contradicts` resolution.
  - Implemented `HybridMemoryRetrievalService` combining lexical, 128-d cosine similarity, and cycle-safe 2-hop graph expansion (`maxDepth <= 2`, `maxVisited <= 40`) with automatic degraded fallback.
  - Implemented `MemoryContextCompiler` generating portable `<memory_capsule trust="untrusted_data" provider_independent="true">` blocks with prompt-injection sanitization and `restricted` privacy exclusion across Gemini, OpenAI, and Anthropic.
- **Interactive Neural Graph Management UI & Observability (`P04`–`P05`)**:
  - Upgraded `MemoryView.vue` with `Vault List` / `Neural Graph` (`NeuralGraphCanvas.vue`) modes, zoom/pan controls, bounded node rendering, category/certainty/lifecycle filters, synapse linker, candidate confirmation, inline editing, and Provenance/Version Inspector.
  - Added Neural Memory runtime telemetry in `/api/v1/runtime/health`, `/api/v1/memory-graph/metrics`, and `DiagnosticsView.vue`, plus user-scoped JSON backup/restore (`/api/v1/memory-graph/export` & `/import`).

## [0.4.0] - 2026-11-29

### Added — Hybrid AI Sidecar, LangGraph Orchestration, Multimodal Chat & Governance Baseline
- **Hybrid TypeScript Control Plane & Python AI Sidecar (`services/ai-runtime`)**:
  - Decomposed backend into modular TypeScript domain routes/services while preserving SQLite WAL (`vrm.db`), `AuthService`, OS `safeStorage`, and `ToolExecutor` authority in TypeScript.
  - Added stateless `asyncio` Python AI Sidecar over versioned NDJSON v1.0 (`stdin`/`stdout`), compiled **LangGraph `StateGraph`** orchestration, and official **LangChain `ChatGoogleGenerativeAI`** integration (`thoughtSignature` preservation, zero stale model fallbacks).
  - Upgraded structured ANSI-colored concise logging across Node and Python with direct secret-scrubbed `stderr` passthrough.
- **Conversation Manager & Multimodal Input (`F06`)**:
  - Added collapsible Conversation Menubar (create, rename, pin/unpin, delete, question-based auto-titling).
  - Added text/image/audio file & drag-and-drop attachments, inline prompt URL auto-enrichment (`UrlContextService` with SSRF blocking), and XSS-safe clickable hyperlinks.
- **Governance & Version Unification (`P00`)**:
  - Unified all workspace manifests, `APP_METADATA.version`, health endpoints, and Python sidecar version to `0.4.0` baseline.
  - Added GitHub Flow branching policy, Conventional Commits policy, PR/Issue/Work-Item templates, and ID-tagged verification registries (`QUAL-TEST-PLAN`, `DOC-TRACE-MASTER`).

## [0.3.0] - 2026-10-27

### Added — Operation Dev Feature Completion & Evidence-Based Remediation
- **P0 Master Key Lifecycle & OS Secure Storage**:
  - Eliminated static dev fallback key in `apps/desktop/electron/server/crypto.ts`.
  - Implemented dynamic 256-bit AES master key protected via Electron `safeStorage` (Windows DPAPI / macOS Keychain / Linux Secret Service).
  - Added fail-safe error handling (`SecureStorageUnavailableError`) when secure storage is unavailable without an explicit `KMS_MASTER_KEY` environment variable.
  - Implemented transparent legacy migration for secrets previously encrypted under the development seed.
- **P1 Provider Security & Zero URL Secret Leakage**:
  - Re-architected `GeminiAdapter` to transmit API credentials strictly via standard `x-goog-api-key` HTTP header.
  - Completely stripped `?key=` query parameters from all model discovery and chat generation URLs.
- **P1 Shared Contract & IPC Invariant Wiring**:
  - Wired `STAGE_GET_BLINK_DIAGNOSTIC` across platform contracts, preload contextBridge, Electron main IPC handlers, and web fallbacks.
- **P1 Store Consistency & Optimistic Rollback**:
  - Replaced error-suppressing catch blocks with snapshot-based rollbacks across all Agent, Skill, Rule, Tool, and Memory mutations in `store.ts`.
  - Added actionable error notifications and state restoration upon network or backend failure.
- **P1 Provider Timeout, Cancellation & Error Normalization**:
  - Implemented 30-second default request deadlines via `AbortController` and client disconnect cancellation (`req.on("close")`).
  - Normalized provider errors into structured HTTP status codes (504 timeout, 429 rate limit, 401 provider auth error).
- **P1 Closed-Loop Model Tool Execution Loop**:
  - Implemented structured tool-call detection, argument validation via `ToolExecutor`, permission/confirmation enforcement, and bounded conversational synthesis follow-up.
- **Auditing, Architecture Diagrams & Test Suites**:
  - Authored comprehensive audit artifacts in `docs/audit/` and modular functional specifications in `docs/modules/` (F01–F12).
  - Authored Mermaid sequence and architecture diagrams in `diagrams/`.
  - Added automated regression test suites (`crypto-security.spec.ts`, `store-rollback.spec.ts`, `provider-security-tool-loop.spec.ts`), expanding test coverage to 26 test suites and 218 passing tests.

## [0.2.0] - 2026-10-25

### Changed — Operation Dev Desktop-Only Hard Reset
- **Restructured Monorepo to Electron Desktop-Only Architecture**:
  - Consolidated application under canonical `apps/desktop/` containing Electron Main, Preload, Workspace Renderer, Avatar Stage Renderer, embedded SQLite auth service, and comprehensive test suites.
  - Migrated shared type contracts and application constants into `packages/platform-contracts/` and `packages/shared/`.
  - Permanently removed legacy root directories `frontend/`, `backend/`, and `infra/`.
  - Embedded local identity and authentication service powered by `node:sqlite` directly into Electron Main runtime, eliminating separate server processes.
  - Validated independent Workspace and Avatar Stage lifecycles, bounds preservation, `safeStorage` session token encryption, and Three.js VRM rendering.

## [0.1.0] - 2026-10-22

### Changed — Comprehensive Repository Reset
- **Purged Legacy Experimental Code**:
  - Removed `exp/` experimental workspace entirely (ARDY, MotionStreamer, DiP, MotionBricks, PyTorch, CUDA runtime, and checkpoints).
  - Backed up all uncommitted blueprints (`VRM-StreamLite-Blueprint.md`) and research artifacts to external location `C:\Users\PC\Project\VRMMotionGeneration_pre_reset_backup_20261022` and `E:\VRMMotionGeneration_pre_reset_backup_20261022`.
  - Retired kinematics, humanoid skeleton retargeting, and model training pipelines.
- **Transformed Architecture to Web + Electron Foundation**:
  - Established unified pnpm workspace monorepo.
  - Implemented `@vrm/platform-contracts`: pure TypeScript definitions for IPC, diagnostics, and capabilities.
  - Implemented `@vrm/shared`: application metadata, constants, and formatting utilities.
  - Implemented `@vrm/app-core`: runtime platform detection, fallback capability adapter, and reactive Vue store.
  - Implemented `@vrm/ui`: shared Vue 3 components, views (Overview, Settings, Diagnostics), design tokens (`tokens.css`), and responsive layouts (`ShellLayout`).
  - Implemented `@vrm/web`: browser client application built with Vite 6.
  - Implemented `@vrm/desktop`: hardened Electron 34+ desktop shell with contextBridge, OS sandbox, disabled nodeIntegration, and strict CSP.
- **Redesigned Agent Harness (`.agents/` and `AGENTS.md`)**:
  - Authored new `AGENTS.md` operating contract for Operation Dev.
  - Added 10 specialized agent personas in `.agents/agents/`.
  - Added 9 mandatory engineering rules in `.agents/rules/`.
  - Added 11 actionable, runbook-backed skills in `.agents/skills/`.
  - Added 4 multi-step workflows in `.agents/workflows/`.
  - Added standard engineering templates and policies.
  - Documented skill provenance, licensing, and attribution in `.agents/skill-sources.md`.
- **Adopted `schemas/`**:
  - Created machine-readable JSON Schema definitions (`desktop-ipc.schema.json`, `system-diagnostics.schema.json`, `app-settings.schema.json`).
- **Added Automated Quality Gates & CI**:
  - Configured GitHub Actions workflow (`.github/workflows/ci.yml`).
  - Added Vitest unit, contract, and component test suites.
