---
id: ENG-CODE-STANDARDS
title: Engineering Code Standards, Architecture Boundaries & Quality Thresholds
domain: engineering
owner: system-architect
status: active
last_verified: 2026-12-07
---

# Engineering Code Standards & Quality Guidelines

This standard applies uniformly across **Vue 3**, **TypeScript**, **Electron**, and **Python (`services/ai-runtime`)** in YourCustomWaifu. Every rule has an explicit scope, rationale, and verification method — never apply principles mechanically.

---

## 1. Clean Code
- **Intent-revealing names:** Variables, functions, and modules reflect domain responsibility (e.g., `AutonomousRetrievalService`, `IngestGrantRegistry`).
- **Focused functions:** Prefer small functions (`<= 60` lines warning threshold) with shallow nesting (`<= 3` levels) and early returns. Do not split trivial 3-line logic into artificial one-off helpers if doing so hurts readability.
- **No swallowed exceptions:** Bare `catch {}` blocks that discard errors silently are prohibited. Either map to a typed `DomainError`, rethrow, or log at `warn`/`debug` with a concrete reason when ignoring is intentional (e.g., cleanup of an already-closed temp file).
- **No magic numbers/strings:** Extract protocol constants, memory budgets, and timeouts into named constants at module/shared scope.
- **No `setTimeout` sleeps in async tests:** Use deterministic polling (`waitFor*`), event promises, or fake timers instead of fixed `setTimeout(r, 50)` waits.

## 2. SOLID (Pragmatic Application)
- **Single Responsibility (SRP):** Each module owns one cohesive domain axis (e.g., `AgentRepository` owns `agents`; `electron/main/window-manager.ts` owns `BrowserWindow` lifecycle).
- **Open/Closed & Dependency Inversion (OCP / DIP):** Introduce interfaces or `Protocol`s **only at real variation or I/O test boundaries** (such as `AIRuntimeGateway`, `EmbeddingProvider`, `SandboxDriver`). Do not create `IXxxService` interfaces for single-implementation internal classes.
- **Liskov & Interface Segregation (LSP / ISP):** Alternative implementations (e.g., `LocalTSRuntimeGateway` vs `PythonSidecarGateway`) must uphold the same timeout, cancellation, and error-envelope contract. Keep interfaces minimal.

## 3. Targeted Design Patterns
Apply patterns only where they solve an observed structural issue:
1. **Strategy (`EmbeddingProvider`):** Isolates hash-based fallback (`ycw-hashed-ngram-128d-v1`) from future local/remote semantic embeddings while tracking `model_id` and `dimensions`.
2. **OS Adapter / Driver (`SandboxDriver`):** Separates Windows Job Object / Restricted Token isolation from POSIX (`sandbox-exec` / `bwrap`) instead of `try: import resource` platform checks.
3. **Domain Sub-stores behind Facade (`useAppStore`):** Splits state by domain (`auth`, `stage`, `chat`, `memory`, `companion`, `models`) while preserving a thin reactive facade during incremental migration.
4. **Unit of Work (`withImmediateTx`):** Centralizes `BEGIN IMMEDIATE / COMMIT / ROLLBACK` in SQLite repositories so transaction cleanup cannot be forgotten.

## 4. DRY, KISS & YAGNI
- **DRY:** Unify logic only when branches share the **same business meaning and change rate** (e.g., CSRF verification, SQLite transactions). Keep coincidentally similar domain DTOs separate.
- **KISS & YAGNI:** Keep SQLite WAL for single-user local-first storage and NDJSON over `stdin`/`stdout` for the Python sidecar. Do not introduce microservices, external brokers, or speculative abstractions.

## 5. Separation of Concerns & Process Boundaries
- **Vue Renderer (`.vue`, `src/stores/`):** Presentation, local UI interaction state, and typed IPC/HTTP calls. Zero direct Node/Electron APIs or SQL.
- **Electron Main (`electron/main/`):** OS integration (`BrowserWindow`, `Tray`, `globalShortcut`, `dialog`, `safeStorage`, IPC validation). Must stay decoupled from domain business logic.
- **TypeScript Control Plane (`electron/server/`):** Sole owner of `vrm.db`, authentication, secret vault, `ToolExecutor`, `ChangeSetValidator`, and HTTP/SSE routes.
- **Python AI Sidecar (`services/ai-runtime/`):** Stateless inference, prompt execution, and memory extraction/routing proposals via NDJSON v1.0. Never accesses SQLite or user files directly.

## 6. Type Safety & Error Handling
- Respect `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess: true`). Avoid new `any` at IPC, HTTP, and NDJSON boundaries; parse `unknown` payloads explicitly.
- Classify errors into:
  - **Domain / Validation (`4xx`):** Typed `DomainError` with stable `errorCode`.
  - **Communication / Runtime (`5xx`):** Mapped at boundary with `correlationId`; redact secrets/tokens before logging (`scrubTextSecrets`).
- Long-running async operations (model downloads, sidecar calls, code execution) must accept `AbortSignal`, enforce timeouts, and guard against closed DB handles during shutdown.

## 7. Testing Pyramid & Review Thresholds
- **Pyramid:** Unit (`domain`, `parsers`, `validators`) -> Integration (`SQLite WAL`, `migrations`, `outbox`) -> Contract (`IPC`, `NDJSON`, `packages/*/dist` ESM) -> E2E/Smoke (`electron-smoke.cjs`) -> Security (`auth`, `CSRF`, `IngestGrantRegistry`, `sandbox`).
- **Automated Review Warning Thresholds** (`pnpm quality:check`):
  - TypeScript / Python module: `> 400` lines triggers review warning.
  - Vue SFC (`.vue`): `> 500` lines triggers review warning for component/composable extraction.
  - Function length: `> 60` lines triggers review warning.
