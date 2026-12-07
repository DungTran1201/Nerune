import { computed, ref } from "vue";
import type {
  AIProviderId,
  LocalModelItem,
  ModelConnection,
  ProviderSecretItem,
} from "@vrm/platform-contracts";

const CURATED_PROVIDER_MODELS: Record<
  "gemini" | "openai" | "anthropic",
  string[]
> = {
  gemini: [],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o3", "o4-mini"],
  anthropic: [
    "claude-3-7-sonnet-latest",
    "claude-3-5-sonnet-20241022",
    "claude-3-5-haiku-20241022",
    "claude-3-5-sonnet",
  ],
};

/** Computes grouped and filterable cloud + local model catalog for Chat composer. */
export function useChatModelCatalog(deps: {
  modelConnections: () => ModelConnection[];
  secrets: () => ProviderSecretItem[];
  localModels: () => LocalModelItem[];
}) {
  const modelSearchQuery = ref("");

  const modelGroups = computed(() => {
    const secrets = deps.secrets();
    const cloudGroups = deps.modelConnections().map((conn) => {
      const provider = conn.provider as AIProviderId;
      const hasKey = secrets.some((s) => s.provider === provider);
      const live = conn.availableModels || [];
      const curated =
        live.length > 0
          ? []
          : CURATED_PROVIDER_MODELS[
              provider as "gemini" | "openai" | "anthropic"
            ] || [];
      const mergedModels = Array.from(
        new Set([
          ...live,
          ...curated,
          ...(conn.selectedModel ? [conn.selectedModel] : []),
        ]),
      ).filter(Boolean);

      return {
        provider,
        displayName: conn.displayName,
        hasKey,
        statusLabel: hasKey ? "Key Linked" : "No Key",
        models: mergedModels,
        selectedModel: conn.selectedModel,
      };
    });

    const readyLocal = deps
      .localModels()
      .filter((m) => m.status === "ready")
      .map((m) => m.id);
    const localGroup = {
      provider: "local" as AIProviderId,
      displayName: "Local Offline (Qwen3)",
      hasKey: readyLocal.length > 0,
      statusLabel: readyLocal.length > 0 ? "Offline Ready" : "Not Downloaded",
      models: readyLocal,
      selectedModel: readyLocal[0] || "",
    };

    return readyLocal.length > 0 ? [...cloudGroups, localGroup] : cloudGroups;
  });

  const filteredModelGroups = computed(() => {
    const q = modelSearchQuery.value.trim().toLowerCase();
    if (!q) return modelGroups.value;
    return modelGroups.value
      .map((group) => ({
        ...group,
        models: group.models.filter(
          (m) =>
            m.toLowerCase().includes(q) ||
            group.displayName.toLowerCase().includes(q) ||
            group.provider.toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.models.length > 0);
  });

  return {
    modelSearchQuery,
    modelGroups,
    filteredModelGroups,
  };
}
