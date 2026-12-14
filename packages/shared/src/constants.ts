export const APP_METADATA = {
  name: "YourCustomWaifu — Desktop AI Companion",
  shortName: "YourCustomWaifu",
  version: "0.5.0",
  description:
    "Desktop-First Personal AI Companion with Independent Transparent VRM Avatar Stage",
  repositoryUrl: "https://github.com/DungTran1201/YourCustomWaifu",
  author: "Operation Dev",
  license: "MIT",
} as const;

export const PASSWORD_POLICY = {
  minLength: 8,
  maxLength: 128,
} as const;

export const DEFAULT_SETTINGS = {
  theme: "light" as const,
  telemetryEnabled: false,
  logLevel: "info" as const,
};

export const DEFAULT_AVATAR_CONFIG = {
  avatarPath: null as string | null,
  avatarName: "Default Holographic Avatar",
  scale: 1.0,
  stageWidth: 420,
  stageHeight: 640,
  stageX: undefined as number | undefined,
  stageY: undefined as number | undefined,
  alwaysOnTop: true,
  clickThrough: false,
  animationPaused: false,
  showStageOnStartup: false,
  currentAnimation: "idle",
  lookAtEnabled: true,
  lookAtMode: "head_and_eyes" as const,
  lookAtIntensity: 1.0,
  rotationY: 0,
  orientationMode: "auto" as const,
  autoBlinkEnabled: true,
  customBlinkExpression: undefined as string | undefined,
};

export const DEFAULT_WORKSPACE_BOUNDS = {
  width: 920,
  height: 740,
  x: undefined as number | undefined,
  y: undefined as number | undefined,
  isMaximized: false,
};

export const DEFAULT_MENUBAR_BOUNDS = {
  width: 228,
  height: 740,
  x: undefined as number | undefined,
  y: undefined as number | undefined,
};

export const MENUBAR_EXPANDED_WIDTH = 228;
export const MENUBAR_COLLAPSED_WIDTH = 76;

export const INITIAL_STAGE_STATUS = {
  stageVisible: false,
  stageReady: false,
  avatarLoaded: false,
  currentAvatarName: null as string | null,
  vrmVersion: null as string | null,
  orientationMode: "auto" as const,
  loading: false,
  error: null as string | null,
  animationPaused: false,
  clickThrough: false,
  alwaysOnTop: true,
};

export interface ModelParameterBounds {
  temperature: number;
  maxTokens: number;
  topP: number;
  topK?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  repeatPenalty?: number;
  contextLength?: number;
}

export const DEFAULT_MODEL_PARAMETERS: ModelParameterBounds = {
  temperature: 0.7,
  maxTokens: 2048,
  topP: 0.9,
  topK: 40,
  presencePenalty: 0,
  frequencyPenalty: 0,
  repeatPenalty: 1.1,
  contextLength: 8192,
};

export const LOCAL_QWEN3_MODELS = [
  {
    id: "qwen3-0.6b" as const,
    provider: "local" as const,
    displayName: "Qwen3 0.6B (Offline Compact)",
    family: "qwen3" as const,
    parameterSize: "0.6B" as const,
    quantization: "Q4_K_M",
    fileName: "Qwen3-0.6B-Q4_K_M.gguf",
    downloadUrl:
      "https://huggingface.co/unsloth/Qwen3-0.6B-GGUF/resolve/main/Qwen3-0.6B-Q4_K_M.gguf",
    sizeBytes: 484_000_000,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 1.5,
      minDiskGb: 1.5,
      minCpuCores: 2,
      recommendedVramGb: 2,
    },
    defaultParameters: {
      temperature: 0.7,
      maxTokens: 1024,
      topP: 0.8,
      topK: 20,
      repeatPenalty: 1.1,
      contextLength: 4096,
    } satisfies ModelParameterBounds,
  },
  {
    id: "qwen3-0.6b-base" as const,
    provider: "local" as const,
    displayName: "Qwen3 0.6B Base (Offline Compact)",
    family: "qwen3" as const,
    parameterSize: "0.6B" as const,
    quantization: "Q4_K_M",
    fileName: "qwen3-0.6b-base-q4_k_m.gguf",
    downloadUrl:
      "https://huggingface.co/itlwas/Qwen3-0.6B-Base-Q4_K_M-GGUF/resolve/main/qwen3-0.6b-base-q4_k_m.gguf",
    sizeBytes: 396_704_512,
    requirements: {
      minRamGb: 4,
      recommendedRamGb: 8,
      minFreeRamGb: 1.5,
      minDiskGb: 1.5,
      minCpuCores: 2,
      recommendedVramGb: 2,
    },
    defaultParameters: {
      temperature: 0.7,
      maxTokens: 1024,
      topP: 0.8,
      topK: 20,
      repeatPenalty: 1.1,
      contextLength: 4096,
    } satisfies ModelParameterBounds,
  },
  {
    id: "qwen3-1.7b" as const,
    provider: "local" as const,
    displayName: "Qwen3 1.7B (Offline Balanced)",
    family: "qwen3" as const,
    parameterSize: "1.7B" as const,
    quantization: "Q4_K_M",
    fileName: "Qwen3-1.7B-Q4_K_M.gguf",
    downloadUrl:
      "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q4_K_M.gguf",
    sizeBytes: 1_280_000_000,
    requirements: {
      minRamGb: 8,
      recommendedRamGb: 16,
      minFreeRamGb: 3.0,
      minDiskGb: 3.0,
      minCpuCores: 4,
      recommendedVramGb: 4,
    },
    defaultParameters: {
      temperature: 0.65,
      maxTokens: 2048,
      topP: 0.85,
      topK: 20,
      repeatPenalty: 1.1,
      contextLength: 8192,
    } satisfies ModelParameterBounds,
  },
  {
    id: "qwen3-4b-instruct-2507" as const,
    provider: "local" as const,
    displayName: "Qwen3 4B Instruct 2507 (Offline High Quality)",
    family: "qwen3" as const,
    parameterSize: "4B" as const,
    quantization: "Q4_K_M",
    fileName: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    downloadUrl:
      "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    sizeBytes: 2_500_000_000,
    requirements: {
      minRamGb: 12,
      recommendedRamGb: 16,
      minFreeRamGb: 4.5,
      minDiskGb: 5.0,
      minCpuCores: 4,
      recommendedVramGb: 6,
    },
    defaultParameters: {
      temperature: 0.7,
      maxTokens: 2048,
      topP: 0.8,
      topK: 20,
      repeatPenalty: 1.05,
      contextLength: 8192,
    } satisfies ModelParameterBounds,
  },
] as const;

export function sanitizeModelParameters(
  raw: Partial<ModelParameterBounds> | null | undefined,
  base: ModelParameterBounds = DEFAULT_MODEL_PARAMETERS,
): ModelParameterBounds {
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  };
  const clampInt = (val: unknown, min: number, max: number, fallback: number) =>
    Math.round(clamp(val, min, max, fallback));

  const out: ModelParameterBounds = {
    temperature: Number(
      clamp(raw?.temperature, 0, 2, base.temperature).toFixed(2),
    ),
    maxTokens: clampInt(raw?.maxTokens, 64, 131072, base.maxTokens),
    topP: Number(clamp(raw?.topP, 0.01, 1, base.topP).toFixed(2)),
  };

  if (raw?.topK !== undefined || base.topK !== undefined) {
    out.topK = clampInt(raw?.topK, 1, 200, base.topK ?? 40);
  }
  if (
    raw?.presencePenalty !== undefined ||
    base.presencePenalty !== undefined
  ) {
    out.presencePenalty = Number(
      clamp(raw?.presencePenalty, -2, 2, base.presencePenalty ?? 0).toFixed(2),
    );
  }
  if (
    raw?.frequencyPenalty !== undefined ||
    base.frequencyPenalty !== undefined
  ) {
    out.frequencyPenalty = Number(
      clamp(raw?.frequencyPenalty, -2, 2, base.frequencyPenalty ?? 0).toFixed(
        2,
      ),
    );
  }
  if (raw?.repeatPenalty !== undefined || base.repeatPenalty !== undefined) {
    out.repeatPenalty = Number(
      clamp(raw?.repeatPenalty, 0.5, 2, base.repeatPenalty ?? 1.1).toFixed(2),
    );
  }
  if (raw?.contextLength !== undefined || base.contextLength !== undefined) {
    out.contextLength = clampInt(
      raw?.contextLength,
      512,
      131072,
      base.contextLength ?? 8192,
    );
  }
  return out;
}

export type ResourceSaverProfileId = "off" | "balanced" | "aggressive";

export interface ResourceSaverPolicyBounds {
  enabled: boolean;
  profile: ResourceSaverProfileId;
  maxHistoryTurns: number;
  maxOutputTokensCap: number;
  maxContextLengthCap: number;
  maxMemoryItems: number;
  localIdleUnloadSeconds: number;
  maxLocalThreads: number;
  compactAttachments: boolean;
}

export const RESOURCE_SAVER_PRESETS: Record<
  ResourceSaverProfileId,
  ResourceSaverPolicyBounds
> = {
  off: {
    enabled: false,
    profile: "off",
    maxHistoryTurns: 24,
    maxOutputTokensCap: 8192,
    maxContextLengthCap: 32768,
    maxMemoryItems: 12,
    localIdleUnloadSeconds: 0,
    maxLocalThreads: 8,
    compactAttachments: false,
  },
  balanced: {
    enabled: true,
    profile: "balanced",
    maxHistoryTurns: 10,
    maxOutputTokensCap: 1024,
    maxContextLengthCap: 4096,
    maxMemoryItems: 6,
    localIdleUnloadSeconds: 120,
    maxLocalThreads: 4,
    compactAttachments: true,
  },
  aggressive: {
    enabled: true,
    profile: "aggressive",
    maxHistoryTurns: 6,
    maxOutputTokensCap: 512,
    maxContextLengthCap: 2048,
    maxMemoryItems: 3,
    localIdleUnloadSeconds: 45,
    maxLocalThreads: 2,
    compactAttachments: true,
  },
};

export const DEFAULT_RESOURCE_SAVER_CONFIG: ResourceSaverPolicyBounds = {
  ...RESOURCE_SAVER_PRESETS.off,
};

export function sanitizeResourceSaverConfig(
  raw: Partial<ResourceSaverPolicyBounds> | null | undefined,
  base: ResourceSaverPolicyBounds = DEFAULT_RESOURCE_SAVER_CONFIG,
): ResourceSaverPolicyBounds {
  const clampInt = (
    val: unknown,
    min: number,
    max: number,
    fallback: number,
  ): number => {
    if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, Math.round(val)));
  };

  const rawProfile = raw?.profile;
  let profile: ResourceSaverProfileId =
    rawProfile === "off" ||
    rawProfile === "balanced" ||
    rawProfile === "aggressive"
      ? rawProfile
      : base.profile;

  const enabled =
    typeof raw?.enabled === "boolean"
      ? raw.enabled
      : rawProfile !== undefined
        ? rawProfile !== "off"
        : base.enabled;

  if (!enabled) {
    profile = "off";
  } else if (profile === "off") {
    profile = "balanced";
  }

  // If the caller switches profile without supplying granular overrides, apply the preset bounds cleanly
  const preset = RESOURCE_SAVER_PRESETS[profile];
  const switchingProfile =
    rawProfile !== undefined && rawProfile !== base.profile;
  const fallbackBase = switchingProfile ? preset : base;

  return {
    enabled,
    profile,
    maxHistoryTurns: clampInt(
      raw?.maxHistoryTurns,
      2,
      40,
      fallbackBase.maxHistoryTurns,
    ),
    maxOutputTokensCap: clampInt(
      raw?.maxOutputTokensCap,
      128,
      16384,
      fallbackBase.maxOutputTokensCap,
    ),
    maxContextLengthCap: clampInt(
      raw?.maxContextLengthCap,
      512,
      32768,
      fallbackBase.maxContextLengthCap,
    ),
    maxMemoryItems: clampInt(
      raw?.maxMemoryItems,
      0,
      20,
      fallbackBase.maxMemoryItems,
    ),
    localIdleUnloadSeconds: clampInt(
      raw?.localIdleUnloadSeconds,
      0,
      3600,
      fallbackBase.localIdleUnloadSeconds,
    ),
    maxLocalThreads: clampInt(
      raw?.maxLocalThreads,
      1,
      16,
      fallbackBase.maxLocalThreads,
    ),
    compactAttachments:
      typeof raw?.compactAttachments === "boolean"
        ? raw.compactAttachments
        : fallbackBase.compactAttachments,
  };
}
