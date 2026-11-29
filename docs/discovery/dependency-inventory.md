---
id: DISC-DEP-INVENTORY
title: Dependency & Runtime Boundary Inventory (P01)
domain: discovery
status: verified
owner: system-architect
version: 1.0
last_verified: 2026-11-29
---

# Dependency Inventory

## 1. Monorepo Workspaces (`pnpm-workspace.yaml`)
- `packages/platform-contracts` (`@vrm/platform-contracts`): Zero runtime dependencies; pure TypeScript interfaces for `DesktopAPI`, `IPC_CHANNELS`, companion entities, and `AIRuntimeProtocol v1.0`.
- `packages/shared` (`@vrm/shared`): Depends only on `@vrm/platform-contracts`; holds default settings, bounds, and notch contour geometry (`notch-geometry.ts`).
- `apps/desktop` (`@vrm/desktop`): Electron desktop application + Vue 3 UI + embedded Node.js Control Plane.

## 2. Production & Development Dependencies (`apps/desktop/package.json` & Root)
| Package / Runtime | Version | Owner Layer | Purpose |
|---|---|---|---|
| `electron` | `^45.0.0` | Electron Shell | Multi-window lifecycle, `safeStorage` async encryption, tray, global shortcuts |
| `vue` | `^3.5.13` | Renderer (`src/`) | Composition API workspace UI |
| `three` & `@pixiv/three-vrm` | `^0.186.1` / `^3.5.5` | Avatar Stage & Auth 3D | Transparent WebGL VRM loading, idle sway, blinking, look-at |
| `node:sqlite` (`DatabaseSync`) | Node `v24.18.0` | TS Control Plane | Local relational SQLite WAL DB (`vrm.db`), foreign keys, zero native gyp |
| `node:crypto` | Node `v24.18.0` | TS Control Plane | `scrypt` password hashing, SHA-256 session tokens, AES-256-GCM secret vault |
| `vite` / `vue-tsc` / `typescript` | `6.1.0` / `2.2.0` / `5.7.3` | Build / Typecheck | Strict builds & preload bundling |
| `vitest` / `@vue/test-utils` / `jsdom` | `4.1.12` / `2.4.6` / `26.0.0` | Test Suite | 31 suites (261 tests) |
| `prettier` | `3.5.1` | Lint / Style | Formatting enforcement across TS/Vue/JSON |
| `electron-builder` | `25.1.8` | Packaging | Windows portable & NSIS installers |

## 3. Python AI Sidecar Runtime (`services/ai-runtime/pyproject.toml`)
- **Required Python**: `>= 3.11` (verified locally on `Python 3.12.9` via `py -3.12`; system `python` is `3.8.10` and must not be selected by the sidecar launcher).
- **Core Runtime Packages**: `pydantic >=2.8,<3` (`2.14.4`), `httpx >=0.27,<1` (verified `0.28.1`), `langchain-core >=0.3,<2` (`1.8.5`, MIT), `langchain >=0.3,<2` (`1.5.2`, MIT), `langchain-google-genai >=2.1,<5` (`4.5.3`, MIT, uses `google-genai 3.6.1` Apache-2.0), `langgraph >=0.3,<2` (`1.2.24`, MIT), `tenacity >=8.2,<10` (`9.1.4`, Apache-2.0), `orjson >=3.10,<4` (`3.13.0`, Apache-2.0 OR MIT).
- **Optional Extras Present Locally**: `numpy` (`2.5.2`), `onnxruntime` (`1.20.1`), `fastapi` (`0.115.12`), `psutil` (`7.2.2`), `pytest` (`9.1.1`), `uv`.
- **Rust Extension Seam (`PROPOSED`)**: `crates/waifu-core` / `ycw_native` via PyO3 + Maturin — interface stubbed at `services/ai-runtime/src/ycw_runtime/compute/backend.py`, **no Rust build required in this restructure**.
