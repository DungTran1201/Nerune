---
id: FEAT-003
title: "F03 — Model Manager, Per-Model Parameters, Resource Saver & Local Qwen3 Gate"
domain: features
owner: application-developer
status: verified
last_updated: 2026-12-08
---

# F03 — Model Manager, Per-Model Parameters, Resource Saver & Local Qwen3 Gate

## 1. Functional Scope & Purpose
F03 powers **Model Manager**, maintaining the catalog of supported cloud and local AI models, persisting per-model inference parameters (`temperature`, `maxTokens`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `repeatPenalty`, `contextLength`), managing **Resource Saver Mode** (replacing legacy client-side token/quota limits), evaluating host hardware capability, and gating downloads of local open-weight **Qwen3-0.6B** and **Qwen3-1.7B** models.

## 2. Supported Provider Catalog & Local Models
- **Google Gemini (`gemini`)**: Dynamically discovered via `POST /api/v1/providers/test` (`gemini-2.5-flash`, `gemini-2.5-pro`, etc.).
- **OpenAI GPT (`openai`)**: `gpt-4o` (default), `gpt-4o-mini`, `gpt-4.1`, `gpt-4.1-mini`, `o3`, `o4-mini` plus live discovery.
- **Anthropic Claude (`anthropic`)**: `claude-3-7-sonnet-latest`, `claude-3-5-sonnet-20241022` (default), `claude-3-5-haiku-20241022`, `claude-3-5-sonnet` plus live discovery.
- **Local Offline Models (`local`)**:
  - **`qwen3-0.6b`** (`Qwen3-0.6B` Q4_K_M GGUF, ~480 MB): Requires >= 4.0 GB total RAM, >= 1.5 GB free RAM, >= 1.5 GB free disk, >= 2 logical CPU cores, 64-bit OS (`x64`/`arm64`). Recommended: >= 8.0 GB RAM / 4 cores / 2.0 GB GPU VRAM.
  - **`qwen3-1.7b`** (`Qwen3-1.7B` Q4_K_M GGUF, ~1.25 GB): Requires >= 8.0 GB total RAM, >= 3.0 GB free RAM, >= 3.0 GB free disk, >= 4 logical CPU cores, 64-bit OS (`x64`/`arm64`). Recommended: >= 16.0 GB RAM / 8 cores / 4.0 GB GPU VRAM.

## 3. Hardware Evaluation & Download Gate
- `HardwareEvaluatorService` (`hardware-evaluator.service.ts`) inspects CPU cores/architecture, total and free RAM, free disk space on the target models directory, and GPU/accelerator availability (`cuda`, `metal`, `vulkan`, or `cpu`).
- Produces a `HardwareEvaluationReport` with per-model eligibility (`recommended`, `compatible`, `incompatible`), individual check results, blocking reasons, and estimated throughput.
- `LocalModelManagerService` (`local-model-manager.service.ts`) enforces the hardware evaluation gate before starting any download: requests for incompatible hardware fail safely with HTTP `422` (`hardware_requirements_not_met`).
- Downloads stream to a temporary `.part` file, support explicit cancellation (`POST /api/v1/models/local/cancel`), atomically rename on completion, and can be deleted (`DELETE /api/v1/models/local/:modelId`).

## 4. Per-Model Parameter Customization & Resource Saver Mode
- Users configure per-model parameters in Model Manager (`PUT /api/v1/models/config`), persisted in `user_model_configs` and resettable via `DELETE /api/v1/models/config`.
- Parameter validation bounds: `temperature` `[0, 2]`, `maxTokens` `[64, 131072]`, `topP` `[0.01, 1]`, `topK` `[1, 200]`, `presencePenalty` `[-2, 2]`, `frequencyPenalty` `[-2, 2]`, `repeatPenalty` `[0.5, 2]`, `contextLength` `[512, 131072]`.
- `chat.routes.ts` resolves the active `(provider, model)` config automatically, passes it through `ResourceSaverService` (`balanced` / `aggressive` / `off`), and forwards bounded parameters to `AIRuntimeGateway`.
- **Resource Saver (`ADR-0019`)**: Replaces legacy client-side token/quota limits (`user_model_quotas` dropped in Migration `012`) with deterministic context optimization (history turn trimming, memory item budgeting, output/context clamping, attachment compaction) and idle GGUF model unloading (`localIdleUnloadSeconds`, `maxLocalThreads`, plus manual `POST /api/v1/models/resource-saver/unload-local`).
- Real-time usage telemetry (`GET /api/v1/models/usage`) tracks token consumption and measured resource savings (`totalTokensSaved`, `turnsTrimmedCount`, `requestsOptimized`, `localModelsUnloaded`, `estimatedRamSavedMb`).
- **Local Model Resource Monitor (`LocalModelResourceDashboard.vue`)**: Real-time polling endpoint (`GET /api/v1/models/local/telemetry`) surfaces live host RAM, Control Plane & Python Sidecar RSS, GPU/VRAM utilization (via `nvidia-smi` when CUDA is available or hardware capacity metadata), installed GGUF disk storage, a rolling utilization timeline chart, and active resident GGUF models with one-click RAM release.

## 5. Requirements & Acceptance Criteria
- AC-01: Default curated models load immediately for both authenticated and Guest Preview sessions.
- AC-02: Selecting any supported cloud or ready local model in Chat updates the active model & provider preference cleanly.
- AC-03: Live provider discovery merges dynamically returned models without dropping fallback defaults.
- AC-04: Per-model parameter edits persist in SQLite (`user_model_configs`), survive reload, and are applied on subsequent chat turns.
- AC-05: Hardware evaluation must run before local Qwen3 download; incompatible systems are blocked (`422`) with clear reasons and disabled download CTA in UI.
- AC-06: Automated tests verify download progress, cancellation, deletion, hardware gating, parameter validation, and local fallback without downloading actual Qwen model weights.

## Traceability & Cross-References

- **Feature ID**: `F-003` — **Model Manager, Per-Model Parameters & Local Qwen3 Gate**

### Related Diagrams
- **`D-AI-001`** (Hybrid TypeScript-Python AI Runtime Architecture) — [`diagrams/ai-runtime/D-AI-001-runtime-architecture.md`](../../../diagrams/ai-runtime/D-AI-001-runtime-architecture.md)
- **`D-AI-005`** (Model Manager Hardware Evaluation & Local Qwen3 Fallback) — [`diagrams/ai-runtime/D-AI-005-model-manager-and-local-fallback.md`](../../../diagrams/ai-runtime/D-AI-005-model-manager-and-local-fallback.md)
- **`D-COM-003`** (Companion Chat Request & Closed-Loop Tool Execution) — [`diagrams/companion/D-COM-003-chat-workflow.md`](../../../diagrams/companion/D-COM-003-chat-workflow.md)

### Related Documents
- **`FEAT-002`** (F02 — Model Manager, Provider Connections & Local Fallback) — [`docs/features/F02-provider-connections/SPEC.md`](../F02-provider-connections/SPEC.md)
- **`FEAT-006`** (F06 — Chat and Conversation Manager) — [`docs/features/F06-chat-conversation/SPEC.md`](../F06-chat-conversation/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/companion-repository.ts`](../../../apps/desktop/electron/server/companion-repository.ts)
- **Code**: [`apps/desktop/electron/server/services/hardware-evaluator.service.ts`](../../../apps/desktop/electron/server/services/hardware-evaluator.service.ts)
- **Code**: [`apps/desktop/electron/server/services/local-model-manager.service.ts`](../../../apps/desktop/electron/server/services/local-model-manager.service.ts)
- **Code**: [`apps/desktop/electron/server/routes/providers.routes.ts`](../../../apps/desktop/electron/server/routes/providers.routes.ts)
- **Code**: [`apps/desktop/src/stores/store.ts`](../../../apps/desktop/src/stores/store.ts)
- **Code**: [`apps/desktop/src/workspace/views/ConnectionsView.vue`](../../../apps/desktop/src/workspace/views/ConnectionsView.vue)
- **Code**: [`apps/desktop/src/workspace/views/ChatView.vue`](../../../apps/desktop/src/workspace/views/ChatView.vue)
- **Test**: [`apps/desktop/tests/model-manager.spec.ts`](../../../apps/desktop/tests/model-manager.spec.ts)
- **Test**: [`apps/desktop/tests/companion-configuration.spec.ts`](../../../apps/desktop/tests/companion-configuration.spec.ts)
- **Test**: [`apps/desktop/tests/companion-ui.spec.ts`](../../../apps/desktop/tests/companion-ui.spec.ts)
- **Test**: [`apps/desktop/tests/conversation-manager.spec.ts`](../../../apps/desktop/tests/conversation-manager.spec.ts)
