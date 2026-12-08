---
id: D-AI-005
title: Model Manager Hardware Evaluation & Local Qwen3 Fallback
domain: ai-runtime
type: flowchart
status: verified
owner: ai-engineer
related_docs:
  - docs/features/F02-provider-connections/SPEC.md
  - docs/features/F03-model-catalog/SPEC.md
  - docs/ai/providers/provider-adapters.md
related_features:
  - F02-PROVIDERS
  - F03-MODEL-CATALOG
last_verified: 2026-12-05
---

# Model Manager Hardware Evaluation & Local Qwen3 Fallback

## Purpose
Illustrates the Model Manager decision flow for hardware compatibility evaluation before downloading `Qwen3-0.6B` / `Qwen3-1.7B`, per-model parameter resolution, and automatic local fallback when cloud keys are missing or quotas (`429`) are exhausted.

## Diagram

```mermaid
flowchart TD
  User["User opens Model Manager or sends Chat"] --> Mode{Action Type}

  Mode -- "Download Local Model (Qwen3-0.6B / 1.7B)" --> Probe["HardwareEvaluatorService: CPU, RAM, Disk, GPU"]
  Probe --> Gate{"Meets Minimum Model Hardware Gate?"}
  Gate -- "No" --> Reject["HTTP 422 hardware_requirements_not_met + Blocking Reasons"]
  Gate -- "Yes" --> StreamDL["LocalModelManagerService: Stream GGUF to .part -> atomic rename"]
  StreamDL --> Ready["Local Model Ready (userData/models/*.gguf)"]

  Mode -- "Chat Turn" --> Params["Resolve Per-Model Parameters (user_model_configs)"]
  Params --> Saver["ResourceSaverService: Trim History, Clamp Context/Tokens, Compact Attachments"]
  Saver --> ProviderType{Target Provider}
  ProviderType -- "local" --> RunLocal["Execute via LocalProviderAdapter (Bounded Threads + Idle Unload TTL)"]
  ProviderType -- "gemini / openai / anthropic" --> HasKey{"API Key in SafeStorage?"}
  HasKey -- "Yes" --> CallCloud["Execute Cloud Provider Request"]
  CallCloud -- "Success" --> Done["Stream SSE Response"]
  CallCloud -- "429 Quota / Rate Limit" --> FallbackCheck
  HasKey -- "No" --> FallbackCheck{"autoFallbackToLocal && Ready Qwen3 Exists?"}
  FallbackCheck -- "Yes" --> RunLocal
  FallbackCheck -- "No" --> ErrPrompt["Return 400/429 with Model Manager Action Link"]
```

## Components
- `HardwareEvaluatorService`: Probes host CPU, total/free RAM, free disk space, and GPU accelerator to classify `qwen3-0.6b` and `qwen3-1.7b` eligibility.
- `LocalModelManagerService`: Enforces the hardware gate prior to downloading, manages cancellation/deletion, and tracks GGUF verification state.
- `chat.routes.ts`: Resolves per-model parameters from `user_model_configs` and falls back to the ready local model when cloud keys are missing or `429` occurs.

## Traceability & Cross-References

### Related Features
- **`F-002`** (Model Manager, Provider Connections & Local Fallback) — [`FEAT-002` | `docs/features/F02-provider-connections/SPEC.md`](../../docs/features/F02-provider-connections/SPEC.md)
- **`F-003`** (Model Manager, Per-Model Parameters & Local Qwen3 Gate) — [`FEAT-003` | `docs/features/F03-model-catalog/SPEC.md`](../../docs/features/F03-model-catalog/SPEC.md)

### Source Code & Tests
- **Code**: [`apps/desktop/electron/server/services/hardware-evaluator.service.ts`](../../apps/desktop/electron/server/services/hardware-evaluator.service.ts)
- **Code**: [`apps/desktop/electron/server/services/local-model-manager.service.ts`](../../apps/desktop/electron/server/services/local-model-manager.service.ts)
- **Code**: [`apps/desktop/electron/server/routes/providers.routes.ts`](../../apps/desktop/electron/server/routes/providers.routes.ts)
- **Code**: [`apps/desktop/electron/server/routes/chat.routes.ts`](../../apps/desktop/electron/server/routes/chat.routes.ts)
- **Test**: [`apps/desktop/tests/model-manager.spec.ts`](../../apps/desktop/tests/model-manager.spec.ts)
