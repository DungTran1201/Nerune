import { reactive, computed } from "vue";
import type {
  AppSettings,
  DiagnosticsInfo,
  PlatformType,
  UserProfile,
  UserSession,
  ProviderSecretItem,
  UpdatePersonalProfileRequest,
  SecurityAuditEventItem,
  RecoveryKeyIssueResponse,
  AvatarConfig,
  StageStatus,
  AgentAuditEvent,
  AgentConfigVersion,
  AgentProfile,
  AgentSkillBinding,
  AgentSolarisToolBinding,
  AgentTemplate,
  AgentToolBinding,
  AIProviderId,
  DiscoveredPluginDTO,
  EffectiveAgentConfiguration,
  SkillBatchImportItemInput,
  SkillBatchImportResultDTO,
  SkillItem,
  SolarisCategoryDefinition,
  SolarisDirectoryGrantDTO,
  SolarisToolDefinition,
  RuleItem,
  ToolItem,
  ToolConfirmationPending,
  ToolExecutionResponse,
  ToolExecutionSummary,
  ModelConnection,
  ModelConfigEntry,
  ModelManagerPreferences,
  ModelParameters,
  ModelUsageDashboardSnapshot,
  ResourceSaverConfig,
  ContextManagementSnapshotResponse,
  UpsertContextManagementConfigRequest,
  UsageTimeWindow,
  LocalModelItem,
  HuggingFaceLookupResult,
  LocalResourceTelemetrySnapshot,
  HardwareEvaluationReport,
  UserMemoryProfileDTO,
  AgentMemoryPolicyDTO,
  MemoryOverviewResponseDTO,
  TopicWithClaimsDTO,
  ClaimDetailResponseDTO,
  LearningLogResponseDTO,
  MemoryGraphViewResponseDTO,
  MemoryGraphPartitionMode,
  MemoryGraphPreferencesDTO,
  MemoryClaimDTO,
  SensitiveMemoryPolicy,
  VisibilityScope,
  TrustState,
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
  ForgetSourceResponseDTO,
  IngestionBatchDTO,
  IngestionPreviewResponseDTO,
  SourceDocumentDTO,
  WindowBounds,
  WorkspaceWindowMode,
  WorkspaceWindowState,
  MenubarDockPosition,
  MenubarDragInput,
  CodePreviewLanguage,
  CodePreviewCreateResponse,
  CodeExecutionRequest,
  CodeExecutionResult,
  CodeCompileSessionDTO,
  CodeMissingLocalImport,
  CodePackageInfo,
  VisionDashboardSnapshot,
  VisionInferenceResult,
  VisionModelCatalogItem,
  VisionModelParameters,
  VisionRuntimeLoadResult,
  VisionRuntimeUnloadResult,
  VisionTaskType,
} from "@vrm/platform-contracts";
import {
  DEFAULT_SETTINGS,
  DEFAULT_AVATAR_CONFIG,
  INITIAL_STAGE_STATUS,
  DEFAULT_MODEL_PARAMETERS,
  DEFAULT_RESOURCE_SAVER_CONFIG,
  LOCAL_QWEN3_MODELS,
  sanitizeModelParameters,
  CURATED_YOLO_VISION_MODELS,
  sanitizeVisionModelParameters,
  SOLARIS_CATEGORY_DEFINITIONS,
  SOLARIS_ALL_TOOL_DEFINITIONS,
} from "@vrm/shared";
import {
  detectPlatform,
  getPlatformAPI,
  isElectronEnvironment,
  hasPreloadBridgeError,
} from "./platform.js";

export type NavigationTab =
  | "chat"
  | "galaxy"
  | "agents"
  | "skills"
  | "rules"
  | "tools"
  | "vision"
  | "connections"
  | "memory"
  | "avatar"
  | "activity"
  | "profile"
  | "security"
  | "secrets"
  | "settings"
  | "diagnostics"
  | "signin"
  | "signup"
  | "forgot-password"
  | "reset-password";

export interface AppState {
  currentTab: NavigationTab;
  settings: AppSettings;
  diagnostics: DiagnosticsInfo | null;
  isLoading: boolean;
  errorMessage: string | null;
  pingResult: string | null;
  // Auth state
  user: UserProfile | null;
  isAuthenticated: boolean;
  authLoading: boolean;
  authError: string | null;
  authNotice: string | null;
  sessions: UserSession[];
  securityEvents: SecurityAuditEventItem[];
  secrets: ProviderSecretItem[];
  sessionToken: string | null;
  csrfToken: string | null;
  resetToken: string | null;
  // Avatar Stage state
  stageStatus: StageStatus;
  avatarConfig: AvatarConfig;
  stageLoading: boolean;
  stageError: string | null;
  // Companion & Chat state
  agents: AgentProfile[];
  activeAgentId: string;
  focusedAgentId: string | null;
  agentTemplates: AgentTemplate[];
  effectiveConfigsByAgentId: Record<string, EffectiveAgentConfiguration>;
  skills: SkillItem[];
  rules: RuleItem[];
  tools: ToolItem[];
  solarisCategories: SolarisCategoryDefinition[];
  solarisTools: SolarisToolDefinition[];
  solarisGrants: SolarisDirectoryGrantDTO[];
  agentSolarisBindings: AgentSolarisToolBinding[];
  modelConnections: ModelConnection[];
  modelConfigs: ModelConfigEntry[];
  modelPreferences: ModelManagerPreferences;
  localModels: LocalModelItem[];
  hardwareReport: HardwareEvaluationReport | null;
  modelManagerLoading: boolean;
  modelManagerError: string | null;
  lastFallbackNotice: string | null;
  modelUsageDashboard: ModelUsageDashboardSnapshot | null;
  modelUsageWindow: UsageTimeWindow;
  modelUsageLoading: boolean;
  modelUsageError: string | null;
  localResourceTelemetry: LocalResourceTelemetrySnapshot | null;
  localTelemetryLoading: boolean;
  contextManagement: ContextManagementSnapshotResponse | null;
  contextManagementLoading: boolean;
  contextManagementError: string | null;
  // Agent Vision state (isolated from chat)
  visionModels: VisionModelCatalogItem[];
  visionActiveModelId: string | null;
  visionLoadedModelId: string | null;
  visionDashboard: VisionDashboardSnapshot | null;
  visionLastResult: VisionInferenceResult | null;
  visionLoading: boolean;
  visionError: string | null;
  // Read-Only Autonomous Memory Observatory state (AMEM-10)
  memoryOverview: MemoryOverviewResponseDTO | null;
  memoryTopics: TopicWithClaimsDTO[];
  selectedClaimDetail: ClaimDetailResponseDTO | null;
  memoryLearningLog: LearningLogResponseDTO | null;
  memoryObservatoryGraph: MemoryGraphViewResponseDTO | null;
  memoryGraphPreferences: MemoryGraphPreferencesDTO;
  memoryTrash: MemoryClaimDTO[];
  memoryObservatoryLoading: boolean;
  memoryObservatoryError: string | null;
  ingestPreview: IngestionPreviewResponseDTO | null;
  ingestBatches: IngestionBatchDTO[];
  activeIngestBatch: IngestionBatchDTO | null;
  activeIngestDocuments: SourceDocumentDTO[];
  ingestedSources: SourceDocumentDTO[];
  ingestLoading: boolean;
  ingestError: string | null;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  conversationSidebarOpen: boolean;
  messages: ChatMessage[];
  pendingAttachments: ChatAttachment[];
  chatInput: string;
  chatSending: boolean;
  chatError: string | null;
  activeChatRequestId: string | null;
  activeToolStatus: string | null;
  lastChatPrompt: string | null;
  pendingToolConfirmations: ToolConfirmationPending[];
  // UI Layout state
  windowMode: WorkspaceWindowMode;
  sidebarCollapsed: boolean;
  menubarVisible: boolean;
  panelVisible: boolean;
  menubarDock: MenubarDockPosition;
  // Guest Preview state
  isGuest: boolean;
  isGuestPreviewAvailable: boolean;
}

export function detectWorkspaceWindowMode(): WorkspaceWindowMode {
  if (typeof window === "undefined") return "combined";
  try {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get("window");
    if (mode === "menubar" || mode === "panel") {
      return mode;
    }
  } catch {
    // Ignore malformed query string
  }
  return "combined";
}

const state = reactive<AppState>({
  currentTab: "signin",
  windowMode: detectWorkspaceWindowMode(),
  sidebarCollapsed: false,
  menubarVisible: true,
  panelVisible: true,
  menubarDock: "floating",
  settings: { ...DEFAULT_SETTINGS },
  diagnostics: null,
  isLoading: false,
  errorMessage: null,
  pingResult: null,
  user: null,
  isAuthenticated: false,
  authLoading: false,
  authError: null,
  authNotice: null,
  sessions: [],
  securityEvents: [],
  secrets: [],
  sessionToken: null,
  csrfToken: null,
  resetToken: null,
  // Stage initial state
  stageStatus: { ...INITIAL_STAGE_STATUS },
  avatarConfig: { ...DEFAULT_AVATAR_CONFIG },
  stageLoading: false,
  stageError: null,
  // Guest Preview initial state
  isGuest: false,
  isGuestPreviewAvailable: false,
  // Companion default profiles
  agents: [
    {
      id: "agent_aiko",
      name: "Aiko",
      role: "Personal Companion",
      description:
        "Personal desktop AI companion and attentive daily assistant",
      personality: "Warm, perceptive, supportive, and subtly playful",
      conversationalStyle: "Natural, direct, caring, and engaging",
      systemInstructions:
        "You are Aiko, the user's dedicated personal companion on their desktop workspace. Respond thoughtfully, remember past context, respect the user's focus, and help with their daily tasks and creative projects.",
      preferredModel: "gemini-2.5-flash",
      preferredProvider: "gemini",
      associatedSkillIds: ["skill_daily_briefing", "skill_proactive_checkin"],
      associatedRuleIds: ["rule_concise", "rule_privacy"],
      associatedToolIds: ["tool_stage_expression", "tool_memory_recall"],
      status: "active",
      isActive: true,
      behaviorPreferences: {
        proactiveEngagement: true,
        memoryRetention: true,
        expressiveness: "standard",
      },
    },
  ],
  activeAgentId: "agent_aiko",
  focusedAgentId: null,
  agentTemplates: [],
  effectiveConfigsByAgentId: {},
  skills: [
    {
      id: "skill_daily_briefing",
      name: "Daily Briefing",
      category: "Routines",
      description: "Provides a concise morning overview and task summary",
      content: "Check scheduled reminders, weather, and open objectives",
      enabled: true,
    },
    {
      id: "skill_proactive_checkin",
      name: "Attentive Check-in",
      category: "Wellbeing",
      description: "Gently inquires after periods of intense focus",
      content:
        "Offer water/break reminders after 90 minutes of continuous desktop activity",
      enabled: true,
    },
    {
      id: "skill_context_summarizer",
      name: "Context Distillation",
      category: "Cognition",
      description: "Condenses lengthy conversations into core memories",
      content: "Extract key user preferences and save to memory store",
      enabled: true,
    },
  ],
  rules: [
    {
      id: "rule_concise",
      name: "Restrained & Crisp Replies",
      content:
        "Provide direct, high-value responses without unnecessary filler",
      scope: "agent",
      applicableAgentId: "agent_aiko",
      priority: 1,
      enabled: true,
    },
    {
      id: "rule_privacy",
      name: "Local Data Primacy",
      content:
        "Never transmit user memories or personal identifiers to unconfigured third parties",
      scope: "global",
      priority: 2,
      enabled: true,
    },
    {
      id: "rule_stage_sync",
      name: "Stage Visibility Harmony",
      content:
        "When stage is minimized or user is in focus mode, avoid distracting avatar animations",
      scope: "global",
      priority: 3,
      enabled: true,
    },
  ],
  tools: [
    {
      id: "tool_stage_expression",
      name: "Avatar Expression Engine",
      category: "Presentation",
      description:
        "Triggers facial expressions and subtle animations on Avatar Stage",
      permissionLevel: "user-action",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    },
    {
      id: "tool_memory_recall",
      name: "Associative Memory Recall",
      category: "Context",
      description: "Queries stored long-term preferences and facts",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    },
    {
      id: "tool_system_diagnostics",
      name: "Environment Diagnostics",
      category: "System",
      description:
        "Inspects desktop OS platform, runtime version, and memory usage",
      permissionLevel: "read-only",
      requiresConfirmation: false,
      enabled: true,
      status: "ready",
    },
  ],
  solarisCategories: [...SOLARIS_CATEGORY_DEFINITIONS],
  solarisTools: [...SOLARIS_ALL_TOOL_DEFINITIONS],
  solarisGrants: [],
  agentSolarisBindings: [],
  modelConnections: [
    {
      provider: "gemini",
      displayName: "Google Gemini",
      status: "not_configured",
      selectedModel: "gemini-2.5-flash",
      availableModels: [
        "gemini-2.5-flash",
        "gemini-2.5-pro",
        "gemini-2.5-flash-lite",
        "gemini-2.0-flash",
      ],
    },
    {
      provider: "openai",
      displayName: "OpenAI GPT",
      status: "not_configured",
      selectedModel: "gpt-4o",
      availableModels: [
        "gpt-4o",
        "gpt-4o-mini",
        "gpt-4.1",
        "gpt-4.1-mini",
        "o3",
        "o4-mini",
      ],
    },
    {
      provider: "anthropic",
      displayName: "Anthropic Claude",
      status: "not_configured",
      selectedModel: "claude-3-5-sonnet-20241022",
      availableModels: [
        "claude-3-7-sonnet-latest",
        "claude-3-5-sonnet-20241022",
        "claude-3-5-haiku-20241022",
        "claude-3-5-sonnet",
      ],
    },
  ],
  modelConfigs: [],
  modelPreferences: {
    autoFallbackToLocal: true,
    preferredFallbackModelId: null,
    resourceSaver: { ...DEFAULT_RESOURCE_SAVER_CONFIG },
  },
  localModels: LOCAL_QWEN3_MODELS.map((spec) => ({
    id: spec.id,
    provider: "local",
    displayName: spec.displayName,
    family: spec.family,
    parameterSize: spec.parameterSize,
    quantization: spec.quantization,
    fileName: spec.fileName,
    downloadUrl: spec.downloadUrl,
    sizeBytes: spec.sizeBytes,
    downloadedBytes: 0,
    percent: 0,
    localPath: null,
    status: "not_downloaded",
    updatedAt: new Date().toISOString(),
    requirements: { ...spec.requirements },
    defaultParameters: { ...spec.defaultParameters },
    eligibility: {
      modelId: spec.id,
      eligible: false,
      tier: "incompatible",
      estimatedTokensPerSec: 0,
      checks: [],
      blockingReasons: ["Hardware evaluation pending"],
      warnings: [],
    },
  })),
  hardwareReport: null,
  modelManagerLoading: false,
  modelManagerError: null,
  lastFallbackNotice: null,
  modelUsageDashboard: null,
  modelUsageWindow: "24h",
  modelUsageLoading: false,
  modelUsageError: null,
  localResourceTelemetry: null,
  localTelemetryLoading: false,
  contextManagement: null,
  contextManagementLoading: false,
  contextManagementError: null,
  visionModels: CURATED_YOLO_VISION_MODELS.map((spec) => ({
    id: spec.id,
    displayName: spec.displayName,
    family: spec.family,
    task: spec.task,
    fileName: spec.fileName,
    downloadUrl: spec.downloadUrl,
    sizeBytes: spec.sizeBytes,
    downloadedBytes: 0,
    percent: 0,
    localPath: null,
    status: "not_downloaded",
    isCustom: false,
    isLoaded: false,
    updatedAt: new Date().toISOString(),
    requirements: { ...spec.requirements },
    defaultParameters: { ...spec.defaultParameters },
    activeParameters: { ...spec.defaultParameters },
    eligibility: {
      modelId: spec.id,
      eligible: false,
      tier: "incompatible",
      estimatedFps: 0,
      blockingReasons: ["Hardware evaluation pending"],
      warnings: [],
    },
  })),
  visionActiveModelId: CURATED_YOLO_VISION_MODELS[0]?.id ?? null,
  visionLoadedModelId: null,
  visionDashboard: null,
  visionLastResult: null,
  visionLoading: false,
  visionError: null,
  conversations: [
    {
      id: "conv_default",
      agentId: "agent_aiko",
      title: "New Conversation",
      isPinned: false,
      titleCustomized: false,
      messageCount: 1,
      lastMessagePreview: "Hello! I'm Aiko, your personal AI companion.",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
  activeConversationId: "conv_default",
  conversationSidebarOpen: true,
  pendingAttachments: [],
  memoryOverview: null,
  memoryTopics: [],
  selectedClaimDetail: null,
  memoryLearningLog: null,
  memoryObservatoryGraph: null,
  memoryTrash: [],
  memoryObservatoryLoading: false,
  memoryObservatoryError: null,
  ingestPreview: null,
  ingestBatches: [],
  activeIngestBatch: null,
  activeIngestDocuments: [],
  ingestedSources: [],
  ingestLoading: false,
  ingestError: null,
  messages: [
    {
      id: "msg_welcome",
      role: "assistant",
      content:
        "Hello! I'm Aiko, your personal AI companion. Your desktop workspace and independent Avatar Stage are ready. How can I assist you today?",
      timestamp: new Date().toISOString(),
      status: "complete",
    },
  ],
  chatInput: "",
  chatSending: false,
  chatError: null,
  activeChatRequestId: null,
  activeToolStatus: null,
  lastChatPrompt: null,
  pendingToolConfirmations: [],
  memoryGraphPreferences: {
    partitionBy: "topic",
    labelDensity: "focused",
    showSynapses: true,
    showRegionHalos: true,
    showDocumentRoots: false,
    maxVisibleNodes: 600,
    hiddenSynapseTypes: [],
  },
});

let cachedApiBaseUrl: string | null = null;

export async function resolveApiBaseUrl(): Promise<string> {
  if (typeof window !== "undefined" && (window as any).VITE_API_BASE_URL) {
    cachedApiBaseUrl = (window as any).VITE_API_BASE_URL;
    return cachedApiBaseUrl!;
  }
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (typeof window !== "undefined") {
    if (window.desktopAPI?.getApiBaseUrl) {
      try {
        const url = await window.desktopAPI.getApiBaseUrl();
        if (url) {
          cachedApiBaseUrl = url;
          return url;
        }
      } catch {
        // Fallback
      }
    }
  }
  return "http://127.0.0.1:3000";
}

export function getApiBaseUrl(): string {
  if (cachedApiBaseUrl) return cachedApiBaseUrl;
  if (typeof window !== "undefined" && (window as any).VITE_API_BASE_URL) {
    return (window as any).VITE_API_BASE_URL;
  }
  return "http://127.0.0.1:3000";
}

async function apiRequest(
  path: string,
  options: RequestInit = {},
): Promise<any> {
  const baseUrl = await resolveApiBaseUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string>) || {}),
  };

  if (state.csrfToken) {
    headers["X-CSRF-Token"] = state.csrfToken;
  }
  if (state.sessionToken) {
    headers["Authorization"] = `Bearer ${state.sessionToken}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  const csrfHeader = res.headers.get("x-csrf-token");
  if (csrfHeader) {
    state.csrfToken = csrfHeader;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Request failed with status ${res.status}`);
  }
  return data;
}

const THEME_STORAGE_KEY = "ycw-interface-theme";
let systemThemeListenerRegistered = false;
let workspaceSyncCleanup: (() => void) | null = null;
let isApplyingRemoteWorkspaceState = false;

function pushWorkspaceStateToMain(partial: Partial<WorkspaceWindowState>) {
  if (isApplyingRemoteWorkspaceState) return;
  if (
    typeof window !== "undefined" &&
    typeof window.desktopAPI?.workspace?.syncState === "function"
  ) {
    const plainPayload = JSON.parse(
      JSON.stringify(partial),
    ) as Partial<WorkspaceWindowState>;
    window.desktopAPI.workspace.syncState(plainPayload).catch((err) => {
      console.warn("[Workspace Sync] syncState failed:", err);
    });
  }
}

function resolveEffectiveTheme(theme: AppSettings["theme"]): "light" | "dark" {
  if (theme === "dark" || theme === "light") {
    return theme;
  }
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    try {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  }
  return "light";
}

function applyGlassBackdropModeToDocument(
  mode: "native-blur" | "frosted-fallback",
) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-glass-backdrop", mode);
  }
}

function applyThemeToDocument(theme: AppSettings["theme"]) {
  const resolved = resolveEffectiveTheme(theme);
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", resolved);
    if (!document.documentElement.getAttribute("data-glass-backdrop")) {
      applyGlassBackdropModeToDocument(
        isElectronEnvironment() ? "native-blur" : "frosted-fallback",
      );
    }
  }
  if (
    typeof window !== "undefined" &&
    typeof window.desktopAPI?.workspace?.syncTheme === "function"
  ) {
    window.desktopAPI.workspace.syncTheme(resolved).catch(() => {});
  }
}

export function useAppStore() {
  const platform = computed<PlatformType>(() => detectPlatform());
  const hasBridgeError = computed<boolean>(() => hasPreloadBridgeError());
  const resolvedTheme = computed<"light" | "dark">(() =>
    resolveEffectiveTheme(state.settings.theme),
  );

  function setTab(tab: NavigationTab) {
    const normalizedTab: NavigationTab =
      tab === "secrets" ? "connections" : tab;
    state.currentTab = normalizedTab;
    state.authError = null;
    state.authNotice = null;
    if (
      !isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.navigateTab === "function" &&
      (state.isAuthenticated || state.isGuest)
    ) {
      window.desktopAPI.workspace.navigateTab(normalizedTab).catch(() => {});
    }
  }

  function applyRemoteWorkspaceState(remote: WorkspaceWindowState) {
    isApplyingRemoteWorkspaceState = true;
    try {
      state.menubarVisible = remote.menubarVisible;
      state.panelVisible = remote.panelVisible;
      state.sidebarCollapsed = remote.menubarCollapsed;
      if (remote.menubarDock) {
        state.menubarDock = remote.menubarDock;
      }

      const wasSessionActive = state.isAuthenticated || state.isGuest;
      const isRemoteSessionActive = remote.isAuthenticated || remote.isGuest;

      if (
        remote.currentTab &&
        (state.windowMode === "menubar" ||
          isRemoteSessionActive ||
          wasSessionActive !== isRemoteSessionActive)
      ) {
        state.currentTab = (
          remote.currentTab === "secrets" ? "connections" : remote.currentTab
        ) as NavigationTab;
      }

      if (
        remote.theme === "light" ||
        remote.theme === "dark" ||
        remote.theme === "system"
      ) {
        state.settings.theme = remote.theme;
        applyThemeToDocument(remote.theme);
      }

      if (
        remote.glassBackdropMode === "native-blur" ||
        remote.glassBackdropMode === "frosted-fallback"
      ) {
        applyGlassBackdropModeToDocument(remote.glassBackdropMode);
      }

      const wasAuthenticated = state.isAuthenticated;
      if (
        state.windowMode === "menubar" ||
        wasSessionActive !== isRemoteSessionActive ||
        isRemoteSessionActive
      ) {
        state.isAuthenticated = remote.isAuthenticated;
        state.isGuest = remote.isGuest;
        state.user = remote.user;
      }
      if (
        !wasAuthenticated &&
        remote.isAuthenticated &&
        state.windowMode === "panel"
      ) {
        fetchCompanionData().catch(() => {});
      }
    } finally {
      isApplyingRemoteWorkspaceState = false;
    }
  }

  async function initWorkspaceSync() {
    state.windowMode = detectWorkspaceWindowMode();
    if (typeof window === "undefined") return;
    const wsApi = window.desktopAPI?.workspace;
    if (!wsApi) return;

    if (!workspaceSyncCleanup && typeof wsApi.onStateChanged === "function") {
      workspaceSyncCleanup = wsApi.onStateChanged((remote) => {
        applyRemoteWorkspaceState(remote);
      });
    }

    if (typeof wsApi.getState === "function") {
      try {
        const current = await wsApi.getState();
        if (current) {
          if (state.windowMode === "menubar") {
            applyRemoteWorkspaceState(current);
          } else {
            isApplyingRemoteWorkspaceState = true;
            try {
              state.menubarVisible = current.menubarVisible;
              state.panelVisible = current.panelVisible;
              state.sidebarCollapsed = current.menubarCollapsed;
              if (current.menubarDock) {
                state.menubarDock = current.menubarDock;
              }
              if (
                current.glassBackdropMode === "native-blur" ||
                current.glassBackdropMode === "frosted-fallback"
              ) {
                applyGlassBackdropModeToDocument(current.glassBackdropMode);
              }
            } finally {
              isApplyingRemoteWorkspaceState = false;
            }
          }
        }
      } catch {
        // Ignore if running under mock smoke harness
      }
    }
  }

  function initTheme() {
    if (typeof window !== "undefined") {
      try {
        const saved = window.localStorage?.getItem(THEME_STORAGE_KEY);
        if (saved === "light" || saved === "dark" || saved === "system") {
          state.settings.theme = saved;
        }
      } catch {
        // Ignore restricted storage
      }

      if (
        !systemThemeListenerRegistered &&
        typeof window.matchMedia === "function"
      ) {
        systemThemeListenerRegistered = true;
        try {
          const mq = window.matchMedia("(prefers-color-scheme: dark)");
          mq.addEventListener("change", () => {
            if (state.settings.theme === "system") {
              applyThemeToDocument("system");
            }
          });
        } catch {
          // Ignore environments without addEventListener on MediaQueryList
        }
      }
    }
    applyThemeToDocument(state.settings.theme);
  }

  function updateSettings(partial: Partial<AppSettings>) {
    Object.assign(state.settings, partial);
    if (partial.theme && typeof window !== "undefined") {
      try {
        window.localStorage?.setItem(THEME_STORAGE_KEY, partial.theme);
      } catch {
        // Ignore restricted storage
      }
      pushWorkspaceStateToMain({ theme: partial.theme });
    }
    applyThemeToDocument(state.settings.theme);
  }

  function toggleTheme() {
    const next = resolvedTheme.value === "dark" ? "light" : "dark";
    updateSettings({ theme: next });
  }

  async function loadDiagnostics() {
    state.isLoading = true;
    state.errorMessage = null;
    try {
      const api = getPlatformAPI();
      state.diagnostics = await api.getDiagnostics();
      if (state.isAuthenticated) {
        const overviewRes = (await apiRequest("/api/v1/memory/overview").catch(
          () => null,
        )) as MemoryOverviewResponseDTO | null;
        if (overviewRes?.profile) {
          state.memoryOverview = overviewRes;
        }
      }
    } catch (err: unknown) {
      state.errorMessage =
        err instanceof Error ? err.message : "Failed to fetch diagnostics";
    } finally {
      state.isLoading = false;
    }
  }

  async function executePing(): Promise<string> {
    try {
      const api = getPlatformAPI();
      const res = await api.ping();
      state.pingResult = res;
      return res;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ping failed";
      state.pingResult = `Error: ${msg}`;
      return state.pingResult;
    }
  }

  async function initAuth() {
    state.authLoading = true;
    try {
      await resolveApiBaseUrl();
      if (
        isElectronEnvironment() &&
        window.desktopAPI?.auth?.getStoredSession
      ) {
        const stored = await window.desktopAPI.auth.getStoredSession();
        if (stored) {
          state.user = (stored as any).user || stored;
          if ((stored as any).sessionToken) {
            state.sessionToken = (stored as any).sessionToken;
          }
          if ((stored as any).csrfToken) {
            state.csrfToken = (stored as any).csrfToken;
          }
          state.isAuthenticated = true;
          state.currentTab = "chat";
          pushWorkspaceStateToMain({
            isAuthenticated: true,
            isGuest: false,
            user: state.user,
            currentTab: "chat",
            theme: state.settings.theme,
          });
          fetchCompanionData().catch(() => {});
          return;
        }
      }

      // Web cookie check
      const profile = await apiRequest("/api/v1/users/me");
      if (profile && profile.id) {
        state.user = profile;
        state.isAuthenticated = true;
        state.currentTab = "chat";
        fetchCompanionData().catch(() => {});
      } else {
        state.user = null;
        state.isAuthenticated = false;
        if (
          !state.isGuest &&
          state.currentTab !== "signup" &&
          state.currentTab !== "forgot-password" &&
          state.currentTab !== "reset-password" &&
          state.currentTab !== "settings" &&
          state.currentTab !== "diagnostics"
        ) {
          state.currentTab = "signin";
        }
      }
    } catch {
      state.user = null;
      state.isAuthenticated = false;
      if (
        !state.isGuest &&
        state.currentTab !== "signup" &&
        state.currentTab !== "forgot-password" &&
        state.currentTab !== "reset-password" &&
        state.currentTab !== "settings" &&
        state.currentTab !== "diagnostics"
      ) {
        state.currentTab = "signin";
      }
    } finally {
      state.authLoading = false;
      await checkGuestPreviewAvailable();
    }
  }

  async function login(emailRaw: string, passwordRaw: string) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.login) {
        const res = await window.desktopAPI.auth.login({
          email: emailRaw,
          password: passwordRaw,
        });
        state.user = res.user;
        if (res.sessionToken) state.sessionToken = res.sessionToken;
        if (res.csrfToken) state.csrfToken = res.csrfToken;
        state.isAuthenticated = true;
        setTab("chat");
        pushWorkspaceStateToMain({
          isAuthenticated: true,
          isGuest: false,
          user: state.user,
          currentTab: "chat",
          theme: state.settings.theme,
        });
        fetchCompanionData().catch(() => {});
        return;
      }

      const res = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailRaw, password: passwordRaw }),
      });
      state.user = res.user;
      state.isAuthenticated = true;
      if (res.sessionToken) state.sessionToken = res.sessionToken;
      if (res.csrfToken) state.csrfToken = res.csrfToken;
      setTab("chat");
      fetchCompanionData().catch(() => {});
    } catch (err: any) {
      state.authError = err?.message || "Invalid email or password";
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function register(
    emailRaw: string,
    passwordRaw: string,
    displayNameRaw?: string,
  ) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.register) {
        const res = await window.desktopAPI.auth.register({
          email: emailRaw,
          password: passwordRaw,
          displayName: displayNameRaw,
        });
        state.user = res.user;
        if (res.sessionToken) state.sessionToken = res.sessionToken;
        if (res.csrfToken) state.csrfToken = res.csrfToken;
        state.isAuthenticated = true;
        setTab("chat");
        pushWorkspaceStateToMain({
          isAuthenticated: true,
          isGuest: false,
          user: state.user,
          currentTab: "chat",
          theme: state.settings.theme,
        });
        fetchCompanionData().catch(() => {});
        return;
      }

      const res = await apiRequest("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({
          email: emailRaw,
          password: passwordRaw,
          displayName: displayNameRaw,
        }),
      });
      state.user = res.user;
      state.isAuthenticated = true;
      if (res.sessionToken) state.sessionToken = res.sessionToken;
      if (res.csrfToken) state.csrfToken = res.csrfToken;
      setTab("chat");
      fetchCompanionData().catch(() => {});
    } catch (err: any) {
      state.authError = err?.message || "Registration failed";
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function logout() {
    state.authLoading = true;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.logout) {
        await window.desktopAPI.auth.logout();
      }
      await apiRequest("/api/v1/auth/logout", { method: "POST" }).catch(
        () => {},
      );
    } finally {
      state.user = null;
      state.sessionToken = null;
      state.csrfToken = null;
      state.isAuthenticated = false;
      state.isGuest = false;
      state.sessions = [];
      state.securityEvents = [];
      state.secrets = [];
      state.memoryOverview = null;
      state.memoryTopics = [];
      state.selectedClaimDetail = null;
      state.memoryLearningLog = null;
      state.memoryObservatoryGraph = null;
      state.memoryTrash = [];
      state.authLoading = false;
      setTab("signin");
      pushWorkspaceStateToMain({
        isAuthenticated: false,
        isGuest: false,
        user: null,
        currentTab: "signin",
      });
    }
  }

  async function logoutAll() {
    state.authLoading = true;
    try {
      if (isElectronEnvironment() && window.desktopAPI?.auth?.logout) {
        await window.desktopAPI.auth.logout();
      }
      await apiRequest("/api/v1/auth/logout-all", { method: "POST" }).catch(
        () => {},
      );
    } finally {
      state.user = null;
      state.sessionToken = null;
      state.csrfToken = null;
      state.isAuthenticated = false;
      state.isGuest = false;
      state.sessions = [];
      state.securityEvents = [];
      state.secrets = [];
      state.memoryOverview = null;
      state.memoryTopics = [];
      state.selectedClaimDetail = null;
      state.memoryLearningLog = null;
      state.memoryObservatoryGraph = null;
      state.memoryTrash = [];
      state.authLoading = false;
      setTab("signin");
      pushWorkspaceStateToMain({
        isAuthenticated: false,
        isGuest: false,
        user: null,
        currentTab: "signin",
      });
    }
  }

  async function fetchProfile() {
    try {
      const profile = await apiRequest("/api/v1/users/me");
      state.user = profile;
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function updateProfile(partial: UpdatePersonalProfileRequest) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me", {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
      state.user = updated;
      state.authNotice = "Personal profile updated successfully";
      pushWorkspaceStateToMain({ user: state.user });
      return updated as UserProfile;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function changeEmail(currentPassword: string, newEmail: string) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me/change-email", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newEmail }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => {});
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function updatePhoneNumber(
    currentPassword: string,
    phoneNumber: string | null,
  ) {
    state.authLoading = true;
    state.authError = null;
    state.authNotice = null;
    try {
      const updated = await apiRequest("/api/v1/users/me/phone", {
        method: "POST",
        body: JSON.stringify({ currentPassword, phoneNumber }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => {});
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function issueRecoveryKey(
    currentPassword: string,
  ): Promise<RecoveryKeyIssueResponse> {
    state.authLoading = true;
    try {
      const res = (await apiRequest("/api/v1/users/me/recovery-key", {
        method: "POST",
        body: JSON.stringify({ currentPassword }),
      })) as RecoveryKeyIssueResponse;
      if (state.user) {
        state.user = {
          ...state.user,
          hasRecoveryKey: true,
          recoveryKeyHint: res.recoveryKeyHint,
        };
        pushWorkspaceStateToMain({ user: state.user });
      }
      await fetchSecurityEvents().catch(() => {});
      return res;
    } finally {
      state.authLoading = false;
    }
  }

  async function revokeRecoveryKey(currentPassword: string) {
    state.authLoading = true;
    try {
      const updated = await apiRequest("/api/v1/users/me/recovery-key/revoke", {
        method: "POST",
        body: JSON.stringify({ currentPassword }),
      });
      state.user = updated;
      pushWorkspaceStateToMain({ user: state.user });
      await fetchSecurityEvents().catch(() => {});
      return updated as UserProfile;
    } finally {
      state.authLoading = false;
    }
  }

  async function fetchSecurityEvents() {
    try {
      const res = await apiRequest("/api/v1/users/me/security-events");
      state.securityEvents = res.events || [];
    } catch {
      // Keep existing events if offline or unavailable
    }
  }

  async function deleteAccount(
    currentPassword: string,
    confirmationPhrase: string,
  ) {
    const res = await apiRequest("/api/v1/users/me/delete", {
      method: "POST",
      body: JSON.stringify({ currentPassword, confirmationPhrase }),
    });
    await logout();
    return res;
  }

  async function changePassword(
    currentPassword: string,
    newPassword: string,
    revokeOthers: boolean = true,
  ) {
    state.authLoading = true;
    state.authError = null;
    try {
      await apiRequest("/api/v1/users/me/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword,
          newPassword,
          revokeOtherSessions: revokeOthers,
        }),
      });
      state.authNotice = "Password changed successfully";
      await fetchProfile().catch(() => {});
      await fetchSecurityEvents().catch(() => {});
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function fetchSessions() {
    try {
      const res = await apiRequest("/api/v1/users/me/sessions");
      state.sessions = res.sessions || [];
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function revokeSession(sessionId: string) {
    try {
      await apiRequest(`/api/v1/users/me/sessions/${sessionId}`, {
        method: "DELETE",
      });
      await fetchSessions();
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function forgotPassword(
    email: string,
    phoneNumber?: string,
  ): Promise<string> {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({
          email,
          ...(phoneNumber?.trim() ? { phoneNumber: phoneNumber.trim() } : {}),
        }),
      });
      state.authNotice = res.message;
      return res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function resetPassword(token: string, newPassword: string) {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, newPassword }),
      });
      setTab("signin");
      state.authNotice = res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function recoverWithKey(
    email: string,
    recoveryKey: string,
    newPassword: string,
  ): Promise<string> {
    state.authLoading = true;
    state.authError = null;
    try {
      const res = await apiRequest("/api/v1/auth/recover-with-key", {
        method: "POST",
        body: JSON.stringify({ email, recoveryKey, newPassword }),
      });
      setTab("signin");
      state.authNotice = res.message;
      return res.message;
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function fetchSecrets() {
    try {
      const res = await apiRequest("/api/v1/users/me/secrets");
      state.secrets = res.secrets || [];
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  async function saveSecret(
    provider: "gemini" | "openai" | "anthropic",
    apiKey: string,
  ) {
    state.authLoading = true;
    state.authError = null;
    try {
      await apiRequest("/api/v1/users/me/secrets", {
        method: "POST",
        body: JSON.stringify({ provider, apiKey }),
      });
      await fetchSecrets();
      state.authNotice = "API key securely stored";
    } catch (err: any) {
      state.authError = err.message;
      throw err;
    } finally {
      state.authLoading = false;
    }
  }

  async function deleteSecret(provider: string) {
    try {
      await apiRequest(`/api/v1/users/me/secrets/${provider}`, {
        method: "DELETE",
      });
      await fetchSecrets();
    } catch (err: any) {
      state.authError = err.message;
    }
  }

  // --- Avatar Stage & Synchronization Actions ---
  async function initStageSync() {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        state.stageStatus = await api.stage.getStatus();
        state.avatarConfig = await api.stage.getConfig();

        if (typeof api.stage.onStatusChanged === "function") {
          api.stage.onStatusChanged((status) => {
            Object.assign(state.stageStatus, status);
          });
        }

        if (typeof api.stage.onConfigChanged === "function") {
          api.stage.onConfigChanged((cfg) => {
            Object.assign(state.avatarConfig, cfg);
          });
        }
      }
    } catch (err: any) {
      state.stageError =
        err.message || "Failed to initialize stage synchronization";
    }
  }

  async function showStage() {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.show();
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    } finally {
      state.stageLoading = false;
    }
  }

  async function hideStage() {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.hide();
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    } finally {
      state.stageLoading = false;
    }
  }

  async function toggleStage() {
    if (state.stageStatus.stageVisible) {
      await hideStage();
    } else {
      await showStage();
    }
  }

  async function setStageClickThrough(enabled: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setClickThrough(enabled);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function setStageAlwaysOnTop(enabled: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setAlwaysOnTop(enabled);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function setStageAnimationPaused(paused: boolean) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.setAnimationPaused(paused);
        Object.assign(state.stageStatus, res);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function getStageBounds(): Promise<WindowBounds> {
    const api = getPlatformAPI();
    return (
      (await api.stage?.getBounds?.()) || {
        x: state.avatarConfig.stageX ?? 100,
        y: state.avatarConfig.stageY ?? 100,
        width: state.avatarConfig.stageWidth || 420,
        height: state.avatarConfig.stageHeight || 640,
      }
    );
  }

  async function setStageBounds(
    bounds: Partial<WindowBounds>,
  ): Promise<WindowBounds> {
    const api = getPlatformAPI();
    const result = (await api.stage?.setBounds?.(bounds)) || {
      x: bounds.x ?? state.avatarConfig.stageX ?? 100,
      y: bounds.y ?? state.avatarConfig.stageY ?? 100,
      width: bounds.width ?? state.avatarConfig.stageWidth ?? 420,
      height: bounds.height ?? state.avatarConfig.stageHeight ?? 640,
    };
    if (result.width) state.avatarConfig.stageWidth = result.width;
    if (result.height) state.avatarConfig.stageHeight = result.height;
    if (result.x !== undefined) state.avatarConfig.stageX = result.x;
    if (result.y !== undefined) state.avatarConfig.stageY = result.y;
    return result;
  }

  async function updateAvatarConfig(partial: Partial<AvatarConfig>) {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const updated = await api.stage.updateConfig(partial);
        Object.assign(state.avatarConfig, updated);
      } else {
        Object.assign(state.avatarConfig, partial);
      }
    } catch (err: any) {
      state.stageError = err.message;
    }
  }

  async function selectVrmFile(): Promise<string | null> {
    try {
      const api = getPlatformAPI();
      if (api.stage) {
        const res = await api.stage.selectVrmFile();
        if (!res.canceled && res.filePath) {
          await updateAvatarConfig({
            avatarPath: res.filePath,
            avatarName: res.fileName || "Custom Avatar",
          });
          return res.filePath;
        }
      }
      return null;
    } catch (err: any) {
      state.stageError = err.message;
      return null;
    }
  }

  async function loadSampleVrm(): Promise<{
    success: boolean;
    filePath?: string;
    error?: string;
  }> {
    state.stageLoading = true;
    state.stageError = null;
    try {
      const api = getPlatformAPI();
      if (!api.stage?.ensureSampleVrm) {
        throw new Error("Sample VRM downloader unavailable");
      }
      const res = await api.stage.ensureSampleVrm();
      if (!res.success || !res.filePath) {
        throw new Error(res.error || "Failed to download sample VRM");
      }

      if (state.isGuest) {
        state.avatarConfig.avatarPath = res.filePath;
        state.avatarConfig.avatarName = res.fileName || "AvatarSample_B.vrm";
        state.stageStatus.avatarLoaded = true;
        state.stageStatus.currentAvatarName =
          res.fileName || "AvatarSample_B.vrm";
        if (api.stage.updateConfig) {
          await api.stage.updateConfig({
            avatarPath: res.filePath,
            avatarName: res.fileName,
          });
        }
      } else {
        await updateAvatarConfig({
          avatarPath: res.filePath,
          avatarName: res.fileName || "AvatarSample_B.vrm",
        });
      }
      return { success: true, filePath: res.filePath };
    } catch (err: any) {
      const errMsg = err?.message || "Failed to load sample VRM";
      state.stageError = errMsg;
      return { success: false, error: errMsg };
    } finally {
      state.stageLoading = false;
    }
  }

  async function checkGuestPreviewAvailable(): Promise<boolean> {
    try {
      const api = getPlatformAPI();
      if (typeof api.isGuestPreviewAvailable === "function") {
        const available = await api.isGuestPreviewAvailable();
        state.isGuestPreviewAvailable = !!available;
        return state.isGuestPreviewAvailable;
      }
      state.isGuestPreviewAvailable = false;
      return false;
    } catch {
      state.isGuestPreviewAvailable = false;
      return false;
    }
  }

  async function enterGuestPreview() {
    state.isGuest = true;
    state.isAuthenticated = false;
    state.user = null;
    setTab("avatar");
    pushWorkspaceStateToMain({
      isAuthenticated: false,
      isGuest: true,
      user: null,
      currentTab: "avatar",
      theme: state.settings.theme,
    });
    await showStage();
    if (!state.avatarConfig.avatarPath) {
      await loadSampleVrm();
    }
  }

  function exitGuestPreview() {
    state.isGuest = false;
    setTab("signin");
    pushWorkspaceStateToMain({
      isAuthenticated: false,
      isGuest: false,
      user: null,
      currentTab: "signin",
    });
  }

  // --- Companion Data Sync ---
  async function fetchCompanionData() {
    if (!state.isAuthenticated) return;
    try {
      await fetchSecrets();

      const [
        agentsRes,
        skillsRes,
        rulesRes,
        toolsRes,
        connsRes,
        convsRes,
        tplsRes,
        solarisCatalogRes,
        solarisBindingsRes,
      ] = await Promise.all([
        apiRequest("/api/v1/agents").catch(() => null),
        apiRequest("/api/v1/skills").catch(() => null),
        apiRequest("/api/v1/rules").catch(() => null),
        apiRequest("/api/v1/tools").catch(() => null),
        apiRequest("/api/v1/providers/settings").catch(() => null),
        apiRequest("/api/v1/conversations").catch(() => null),
        apiRequest("/api/v1/agent-templates").catch(() => null),
        apiRequest("/api/v1/tool-library/catalog").catch(() => null),
        apiRequest("/api/v1/tool-library/agent-bindings").catch(() => null),
      ]);

      if (Array.isArray(agentsRes?.agents) && agentsRes.agents.length > 0) {
        state.agents = agentsRes.agents;
        if (agentsRes.activeAgentId) {
          state.activeAgentId = agentsRes.activeAgentId;
        }
      }
      if (Array.isArray(skillsRes?.skills)) {
        state.skills = skillsRes.skills;
      }
      if (Array.isArray(rulesRes?.rules)) {
        state.rules = rulesRes.rules;
      }
      if (Array.isArray(toolsRes?.tools)) {
        state.tools = toolsRes.tools;
      }
      if (Array.isArray(solarisCatalogRes?.categories)) {
        state.solarisCategories = solarisCatalogRes.categories;
      }
      if (Array.isArray(solarisCatalogRes?.tools)) {
        state.solarisTools = solarisCatalogRes.tools;
      }
      if (Array.isArray(solarisCatalogRes?.grants)) {
        state.solarisGrants = solarisCatalogRes.grants;
      }
      if (Array.isArray(solarisBindingsRes?.bindings)) {
        state.agentSolarisBindings = solarisBindingsRes.bindings;
      }
      if (Array.isArray(tplsRes?.templates)) {
        state.agentTemplates = tplsRes.templates;
      }
      if (connsRes?.connections && connsRes.connections.length > 0) {
        state.modelConnections = connsRes.connections;
      }
      fetchModelManagerState(false).catch(() => {});
      fetchMemoryOverview().catch(() => {});

      if (convsRes?.conversations && Array.isArray(convsRes.conversations)) {
        state.conversations = convsRes.conversations;
        const targetId =
          state.conversations.find((c) => c.id === state.activeConversationId)
            ?.id ||
          state.conversations[0]?.id ||
          null;
        state.activeConversationId = targetId;
        if (targetId) {
          const msgsRes = await apiRequest(
            `/api/v1/chat/messages?conversationId=${encodeURIComponent(targetId)}`,
          ).catch(() => null);
          if (msgsRes?.messages) {
            state.messages = msgsRes.messages;
          }
        }
      } else {
        const msgsRes = await apiRequest("/api/v1/chat/messages").catch(
          () => null,
        );
        if (msgsRes?.messages && msgsRes.messages.length > 0) {
          state.messages = msgsRes.messages;
        }
      }
    } catch {
      // Non-blocking fallback
    }
  }

  let activeChatAbortController: AbortController | null = null;

  async function applyToolStageReactions(
    executions?: ToolExecutionSummary[],
  ): Promise<void> {
    if (!executions || executions.length === 0) return;
    for (const ex of executions) {
      if (!ex.success) continue;
      const resObj = ex.result as Record<string, unknown> | undefined;
      if (
        (ex.toolName === "avatar_expression" ||
          ex.toolId === "tool_stage_expression" ||
          ex.toolName?.toLowerCase().includes("expression")) &&
        resObj &&
        typeof resObj.expression === "string"
      ) {
        const api = getPlatformAPI();
        if (api?.stage?.updateConfig) {
          await api.stage
            .updateConfig({ currentAnimation: resObj.expression })
            .catch(() => {});
        }
      }
    }
  }

  function processSseEventBlock(
    block: string,
    onEvent: (event: string, data: any) => void,
  ): void {
    let eventName = "message";
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    try {
      onEvent(eventName, JSON.parse(dataLines.join("\n")));
    } catch {
      // Ignore malformed partial JSON frame
    }
  }

  const localConversationMessages = new Map<string, ChatMessage[]>();

  function deriveLocalTitle(
    prompt: string,
    attachments: ChatAttachment[] = [],
    maxLength = 52,
  ): string {
    const cleaned = prompt.replace(/\s+/g, " ").trim();
    if (cleaned) {
      return cleaned.length <= maxLength
        ? cleaned
        : `${cleaned.slice(0, maxLength - 3).trimEnd()}...`;
    }
    if (attachments.length > 0) {
      const first = attachments[0]!;
      return attachments.length === 1
        ? first.name
        : `${first.name} (+${attachments.length - 1})`;
    }
    return "New Conversation";
  }

  function upsertConversationSummary(conv: ConversationSummary): void {
    const idx = state.conversations.findIndex((c) => c.id === conv.id);
    if (idx === -1) {
      state.conversations.unshift(conv);
    } else {
      state.conversations[idx] = { ...state.conversations[idx], ...conv };
    }
  }

  function toggleConversationSidebar(open?: boolean): void {
    state.conversationSidebarOpen =
      typeof open === "boolean" ? open : !state.conversationSidebarOpen;
  }

  const activeConversationAgent = computed<AgentProfile | undefined>(() => {
    const conv = state.conversations.find(
      (c) => c.id === state.activeConversationId,
    );
    if (conv?.agentId) {
      const bound = state.agents.find((a) => a.id === conv.agentId);
      if (bound) return bound;
    }
    return (
      state.agents.find((a) => a.id === state.activeAgentId) || state.agents[0]
    );
  });

  async function createConversation(options?: {
    agentId?: string;
    title?: string;
    isPinned?: boolean;
  }): Promise<ConversationSummary> {
    if (state.activeConversationId) {
      localConversationMessages.set(state.activeConversationId, [
        ...state.messages,
      ]);
    }
    const targetAgentId = options?.agentId || state.activeAgentId;
    const now = new Date().toISOString();
    let created: ConversationSummary = {
      id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      agentId: targetAgentId,
      title: options?.title?.trim() || "New Conversation",
      isPinned: Boolean(options?.isPinned),
      titleCustomized: Boolean(options?.title?.trim()),
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest("/api/v1/conversations", {
          method: "POST",
          body: JSON.stringify({
            agentId: targetAgentId,
            title: options?.title,
            isPinned: options?.isPinned,
          }),
        });
        if (res?.conversation) {
          created = res.conversation;
        }
      } catch {
        // Fallback to local thread if offline/test
      }
    }

    upsertConversationSummary(created);
    state.activeConversationId = created.id;
    state.messages = [];
    localConversationMessages.set(created.id, []);
    state.chatError = null;
    state.pendingToolConfirmations = [];
    return created;
  }

  /**
   * Starts or focuses a conversation explicitly bound to `agentId` and switches to Chat.
   * Does NOT mutate `state.activeAgentId` (default agent) or `state.focusedAgentId`.
   */
  async function startConversationWithAgent(
    agentId: string,
    options?: { forceNew?: boolean; title?: string },
  ): Promise<ConversationSummary> {
    const existing = !options?.forceNew
      ? state.conversations.find((c) => c.agentId === agentId)
      : undefined;
    if (existing) {
      await selectConversation(existing.id);
      setTab("chat");
      return existing;
    }
    const created = await createConversation({
      agentId,
      title: options?.title,
    });
    setTab("chat");
    return created;
  }

  async function selectConversation(conversationId: string): Promise<void> {
    if (!conversationId) return;
    if (state.activeConversationId) {
      localConversationMessages.set(state.activeConversationId, [
        ...state.messages,
      ]);
    }
    state.activeConversationId = conversationId;
    state.chatError = null;
    state.pendingToolConfirmations = [];

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/chat/messages?conversationId=${encodeURIComponent(conversationId)}`,
        );
        if (Array.isArray(res?.messages)) {
          state.messages = res.messages;
          localConversationMessages.set(conversationId, [...res.messages]);
          return;
        }
      } catch {
        // Fall through to local cache
      }
    }

    state.messages = [...(localConversationMessages.get(conversationId) || [])];
  }

  async function renameConversation(
    conversationId: string,
    title: string,
  ): Promise<void> {
    const clean = title.trim();
    if (!clean) return;
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (conv) {
      conv.title = clean;
      conv.titleCustomized = true;
      conv.updatedAt = new Date().toISOString();
    }

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ title: clean }),
          },
        );
        if (res?.conversation) {
          upsertConversationSummary(res.conversation);
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  async function togglePinConversation(conversationId: string): Promise<void> {
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (!conv) return;
    const nextPinned = !conv.isPinned;
    conv.isPinned = nextPinned;
    conv.updatedAt = new Date().toISOString();

    if (state.isAuthenticated && !state.isGuest) {
      try {
        const res = await apiRequest(
          `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "PATCH",
            body: JSON.stringify({ isPinned: nextPinned }),
          },
        );
        if (res?.conversation) {
          upsertConversationSummary(res.conversation);
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  async function deleteConversation(conversationId: string): Promise<void> {
    state.conversations = state.conversations.filter(
      (c) => c.id !== conversationId,
    );
    localConversationMessages.delete(conversationId);

    if (state.isAuthenticated && !state.isGuest) {
      await apiRequest(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
        { method: "DELETE" },
      ).catch(() => {});
    }

    if (state.activeConversationId === conversationId) {
      const next = state.conversations[0];
      if (next) {
        await selectConversation(next.id);
      } else {
        await createConversation();
      }
    }
  }

  function addChatAttachment(att: ChatAttachment): void {
    if (state.pendingAttachments.length >= 6) {
      state.chatError = "Maximum 6 attachments per message.";
      return;
    }
    state.pendingAttachments.push(att);
  }

  function removeChatAttachment(id: string): void {
    state.pendingAttachments = state.pendingAttachments.filter(
      (a) => a.id !== id,
    );
  }

  function clearChatAttachments(): void {
    state.pendingAttachments = [];
  }

  async function attachWebsiteUrl(rawUrl: string): Promise<ChatAttachment> {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      throw new Error("Website URL cannot be empty");
    }
    let normalized = trimmed;
    if (!/^https?:\/\//i.test(normalized)) {
      normalized = `https://${normalized}`;
    }

    if (state.isAuthenticated && !state.isGuest) {
      const res = await apiRequest("/api/v1/chat/fetch-url", {
        method: "POST",
        body: JSON.stringify({ url: normalized }),
      });
      if (res?.attachment) {
        addChatAttachment(res.attachment);
        return res.attachment;
      }
    }

    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only http:// and https:// URLs are supported");
    }
    const fallbackAtt: ChatAttachment = {
      id: `att_url_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: "url",
      name: parsed.hostname,
      url: parsed.toString(),
      mimeType: "text/html",
    };
    addChatAttachment(fallbackAtt);
    return fallbackAtt;
  }

  // --- Real Chat & Companion Runtime Actions ---
  async function sendChatMessage(
    customContent?: string,
    confirmedToolCallIds?: string[],
  ) {
    const attachments =
      !confirmedToolCallIds || confirmedToolCallIds.length === 0
        ? [...state.pendingAttachments]
        : [];
    const rawText = (customContent ?? state.chatInput ?? "").trim();
    if ((!rawText && attachments.length === 0) || state.chatSending) return;

    const content =
      rawText ||
      `[Attached ${attachments.map((a) => `${a.kind}: ${a.name}`).join(", ")}]`;

    if (!state.activeConversationId) {
      await createConversation({
        title: deriveLocalTitle(rawText, attachments),
      });
    }
    const currentConvId = state.activeConversationId!;

    if (!confirmedToolCallIds || confirmedToolCallIds.length === 0) {
      state.chatInput = "";
      state.pendingAttachments = [];
      state.pendingToolConfirmations = [];
      state.messages.push({
        id: `msg_u_${Date.now()}`,
        conversationId: currentConvId,
        role: "user",
        content,
        attachments: attachments.length > 0 ? attachments : undefined,
        timestamp: new Date().toISOString(),
        status: "complete",
      });

      const activeConv = state.conversations.find(
        (c) => c.id === currentConvId,
      );
      if (activeConv) {
        if (
          !activeConv.titleCustomized &&
          (activeConv.title === "New Conversation" ||
            activeConv.title === "Default Conversation")
        ) {
          activeConv.title = deriveLocalTitle(rawText, attachments);
        }
        activeConv.messageCount = state.messages.length;
        activeConv.lastMessagePreview = content.slice(0, 90);
        activeConv.updatedAt = new Date().toISOString();
      }
      localConversationMessages.set(currentConvId, [...state.messages]);
    }

    state.lastChatPrompt = content;
    state.chatSending = true;
    state.chatError = null;
    state.lastFallbackNotice = null;
    state.activeToolStatus = null;

    const requestId = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    state.activeChatRequestId = requestId;
    activeChatAbortController = new AbortController();

    const assistantBubble: ChatMessage = {
      id: `msg_stream_${requestId}`,
      conversationId: currentConvId,
      role: "assistant",
      content: "",
      timestamp: new Date().toISOString(),
      status: "streaming",
    };

    try {
      const activeConv = state.conversations.find(
        (c) => c.id === currentConvId,
      );
      const targetAgentId = activeConv?.agentId || state.activeAgentId;
      const conversationAgent =
        state.agents.find((a) => a.id === targetAgentId) || state.agents[0];
      const baseUrl = await resolveApiBaseUrl();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (state.csrfToken) headers["X-CSRF-Token"] = state.csrfToken;
      if (state.sessionToken)
        headers["Authorization"] = `Bearer ${state.sessionToken}`;

      const payload = {
        requestId,
        conversationId: currentConvId,
        message: rawText || content,
        attachments: attachments.length > 0 ? attachments : undefined,
        agentId: targetAgentId,
        model: conversationAgent?.preferredModel,
        provider: conversationAgent?.preferredProvider,
        confirmedToolCallIds,
      };

      const res = await fetch(`${baseUrl}/api/v1/chat/stream`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify(payload),
        signal: activeChatAbortController.signal,
      });

      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("text/event-stream") && res.body) {
        state.messages.push(assistantBubble);
        const liveBubble = state.messages[state.messages.length - 1]!;
        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let completed = false;

        const handleSseFrame = (frame: string) => {
          processSseEventBlock(frame, (ev, data) => {
            if (ev === "meta") {
              if (data?.conversation) {
                upsertConversationSummary(data.conversation);
                state.activeConversationId = data.conversation.id;
              }
              if (data?.fallbackInfo?.fallbackUsed) {
                const reasonLabel =
                  data.fallbackInfo.reason === "rate_limit_exceeded"
                    ? "quota limit reached"
                    : "missing API key";
                state.lastFallbackNotice = `Auto-switched to offline model ${data.model} (${data.fallbackInfo.fromProvider} ${reasonLabel}).`;
              }
            } else if (
              ev === "delta" &&
              data?.kind === "text_delta" &&
              data.text
            ) {
              state.activeToolStatus = null;
              liveBubble.content += String(data.text);
            } else if (ev === "delta" && data?.kind === "tool_status") {
              const toolName = String(data?.toolName || "");
              const isRecall =
                toolName === "memory_recall" ||
                toolName === "tool_memory_recall";
              if (data?.toolStatus === "executing") {
                state.activeToolStatus = isRecall
                  ? "Recalling from neural memory"
                  : `Running ${toolName || "tool"}`;
              } else if (
                data?.toolStatus === "completed" ||
                data?.toolStatus === "failed"
              ) {
                state.activeToolStatus = null;
              }
            } else if (ev === "tool_confirmation_required") {
              state.pendingToolConfirmations = data?.pendingConfirmations || [];
            } else if (ev === "done" && data?.message) {
              completed = true;
              const incomingContent =
                typeof data.message.content === "string"
                  ? data.message.content
                  : "";
              liveBubble.id = data.message.id;
              if (incomingContent.length > 0 || !liveBubble.content) {
                liveBubble.content = incomingContent;
              }
              liveBubble.timestamp = data.message.timestamp;
              liveBubble.status = "complete";
              if (
                Array.isArray(data.toolExecutions) &&
                data.toolExecutions.length > 0
              ) {
                liveBubble.toolExecutions = data.toolExecutions;
              }
              if (data.conversation) {
                upsertConversationSummary(data.conversation);
              }
              if (data.pendingConfirmations) {
                state.pendingToolConfirmations = data.pendingConfirmations;
              }
              void applyToolStageReactions(data.toolExecutions);
              if (state.isAuthenticated && !state.isGuest) {
                void fetchModelUsageDashboard(state.modelUsageWindow, true);
              }
            } else if (ev === "error") {
              throw new Error(data?.message || "Streaming generation failed");
            }
          });
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sep = buffer.indexOf("\n\n");
          while (sep !== -1) {
            const frame = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            handleSseFrame(frame);
            sep = buffer.indexOf("\n\n");
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          handleSseFrame(buffer);
        }
        if (!completed && liveBubble.status === "streaming") {
          liveBubble.status = "complete";
        }
      } else if (res.status === 404) {
        // Fallback to non-streaming JSON completions if server does not expose SSE
        const jsonRes = await apiRequest("/api/v1/chat/completions", {
          method: "POST",
          body: JSON.stringify(payload),
          signal: activeChatAbortController.signal,
        });
        if (jsonRes?.conversation) {
          upsertConversationSummary(jsonRes.conversation);
        }
        if (jsonRes?.message) {
          state.messages.push({
            ...jsonRes.message,
            ...(Array.isArray(jsonRes.toolExecutions) &&
            jsonRes.toolExecutions.length > 0
              ? { toolExecutions: jsonRes.toolExecutions }
              : {}),
          });
        }
        if (jsonRes?.pendingConfirmations) {
          state.pendingToolConfirmations = jsonRes.pendingConfirmations;
        }
        await applyToolStageReactions(jsonRes?.toolExecutions);
        if (state.isAuthenticated && !state.isGuest) {
          void fetchModelUsageDashboard(state.modelUsageWindow, true);
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `API Error (${res.status})`);
      }
    } catch (err: any) {
      const idx = state.messages.findIndex((m) => m.id === assistantBubble.id);
      const target = idx !== -1 ? state.messages[idx] : undefined;
      if (err?.name === "AbortError") {
        if (idx !== -1 && (!target || !target.content)) {
          state.messages.splice(idx, 1);
        } else if (target) {
          target.status = "complete";
        }
        return;
      }

      if (idx !== -1 && (!target || !target.content)) {
        state.messages.splice(idx, 1);
      }
      state.chatError = err.message || "Failed to generate response";
      if (state.isAuthenticated && !state.isGuest) {
        void fetchModelUsageDashboard(state.modelUsageWindow, true);
      }
      state.messages.push({
        id: `msg_err_${Date.now()}`,
        conversationId: currentConvId,
        role: "assistant",
        content: `[Error: ${state.chatError}]`,
        timestamp: new Date().toISOString(),
        status: "error",
      });
    } finally {
      localConversationMessages.set(currentConvId, [...state.messages]);
      activeChatAbortController = null;
      state.activeChatRequestId = null;
      state.activeToolStatus = null;
      state.chatSending = false;
    }
  }

  async function cancelChatGeneration(): Promise<void> {
    const requestId = state.activeChatRequestId;
    activeChatAbortController?.abort();
    if (requestId) {
      await apiRequest("/api/v1/chat/cancel", {
        method: "POST",
        body: JSON.stringify({ requestId, reason: "USER_CANCELLED" }),
      }).catch(() => {});
    }
    state.chatSending = false;
    state.activeChatRequestId = null;
  }

  async function confirmToolExecution(
    pending: ToolConfirmationPending,
  ): Promise<void> {
    const prompt = state.lastChatPrompt || `Confirm ${pending.toolName}`;
    state.pendingToolConfirmations = state.pendingToolConfirmations.filter(
      (p) => p.callId !== pending.callId,
    );
    await sendChatMessage(prompt, [pending.callId]);
  }

  function dismissToolConfirmation(callId: string): void {
    state.pendingToolConfirmations = state.pendingToolConfirmations.filter(
      (p) => p.callId !== callId,
    );
  }

  async function setChatModel(model: string, provider?: AIProviderId) {
    const resolvedProvider: AIProviderId =
      provider ||
      (model.startsWith("qwen3") || model.startsWith("local:")
        ? "local"
        : model.startsWith("gemini")
          ? "gemini"
          : model.startsWith("gpt") ||
              model.startsWith("o1") ||
              model.startsWith("o3") ||
              model.startsWith("o4")
            ? "openai"
            : model.startsWith("claude")
              ? "anthropic"
              : "gemini");

    const targetAgent = activeConversationAgent.value || state.agents[0];
    const wasLocal = targetAgent?.preferredProvider === "local";
    const prevModel = targetAgent?.preferredModel;

    if (targetAgent) {
      targetAgent.preferredModel = model;
      targetAgent.preferredProvider = resolvedProvider;

      if (state.isAuthenticated && !state.isGuest) {
        await updateAgent(targetAgent.id, {
          preferredModel: model,
          preferredProvider: resolvedProvider,
        }).catch(() => {});
        await apiRequest("/api/v1/providers/settings", {
          method: "POST",
          body: JSON.stringify({
            provider: resolvedProvider,
            selectedModel: model,
          }),
        }).catch(() => {});
      }
    }

    if (
      wasLocal &&
      (resolvedProvider !== "local" || (prevModel && prevModel !== model))
    ) {
      await unloadLocalModelsNow().catch(() => {});
    }

    const conn = state.modelConnections.find(
      (c) => c.provider === resolvedProvider,
    );
    if (conn) {
      conn.selectedModel = model;
    }
  }

  async function clearChatMessages() {
    const convId = state.activeConversationId;
    try {
      await apiRequest("/api/v1/chat/clear", {
        method: "POST",
        body: JSON.stringify(convId ? { conversationId: convId } : {}),
      });
    } catch {
      // fallback
    }
    state.messages = [
      {
        id: `msg_welcome_${Date.now()}`,
        conversationId: convId || undefined,
        role: "assistant",
        content:
          "Conversation history cleared. I'm ready for new instructions or questions!",
        timestamp: new Date().toISOString(),
        status: "complete",
      },
    ];
    if (convId) {
      localConversationMessages.set(convId, [...state.messages]);
    }
  }

  async function createCodePreview(
    language: CodePreviewLanguage,
    code: string,
    options?: {
      sessionId?: string;
      scopeKey?: string;
      autoResolvePackages?: boolean;
    },
  ): Promise<{
    previewId: string;
    previewUrl: string;
    expiresAt: string;
    sessionId: string;
    sessionExpiresAt: string;
    resolvedPackages: CodePackageInfo[];
    missingLocalFiles: CodeMissingLocalImport[];
    warnings?: string[];
  }> {
    const baseUrl = await resolveApiBaseUrl();
    const res = (await apiRequest("/api/v1/code/preview", {
      method: "POST",
      body: JSON.stringify({
        language,
        code,
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
        ...(options?.scopeKey ? { scopeKey: options.scopeKey } : {}),
        ...(typeof options?.autoResolvePackages === "boolean"
          ? { autoResolvePackages: options.autoResolvePackages }
          : {}),
      }),
    })) as CodePreviewCreateResponse;
    return {
      previewId: res.previewId,
      previewUrl: `${baseUrl}${res.previewPath}`,
      expiresAt: res.expiresAt,
      sessionId: res.sessionId,
      sessionExpiresAt: res.sessionExpiresAt,
      resolvedPackages: res.resolvedPackages || [],
      missingLocalFiles: res.missingLocalFiles || [],
      warnings: res.warnings,
    };
  }

  async function deleteCodePreview(previewId: string): Promise<void> {
    if (!previewId) return;
    await apiRequest(`/api/v1/code/preview/${encodeURIComponent(previewId)}`, {
      method: "DELETE",
    }).catch(() => {});
  }

  async function getCodeSession(
    sessionId: string,
  ): Promise<CodeCompileSessionDTO | null> {
    if (!sessionId) return null;
    try {
      return (await apiRequest(
        `/api/v1/code/sessions/${encodeURIComponent(sessionId)}`,
      )) as CodeCompileSessionDTO;
    } catch {
      return null;
    }
  }

  async function touchCodeSession(
    sessionId: string,
  ): Promise<CodeCompileSessionDTO | null> {
    if (!sessionId) return null;
    try {
      return (await apiRequest(
        `/api/v1/code/sessions/${encodeURIComponent(sessionId)}/touch`,
        { method: "POST", body: JSON.stringify({}) },
      )) as CodeCompileSessionDTO;
    } catch {
      return null;
    }
  }

  async function deleteCodeSession(sessionId: string): Promise<void> {
    if (!sessionId) return;
    await apiRequest(`/api/v1/code/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    }).catch(() => {});
  }

  async function executeCodeSnippet(
    request: CodeExecutionRequest,
    signal?: AbortSignal,
  ): Promise<CodeExecutionResult> {
    const baseUrl = await resolveApiBaseUrl();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (state.csrfToken) headers["X-CSRF-Token"] = state.csrfToken;
    if (state.sessionToken)
      headers["Authorization"] = `Bearer ${state.sessionToken}`;

    const res = await fetch(`${baseUrl}/api/v1/code/execute`, {
      method: "POST",
      headers,
      credentials: "include",
      body: JSON.stringify(request),
      signal,
    });
    const csrfHeader = res.headers.get("x-csrf-token");
    if (csrfHeader) {
      state.csrfToken = csrfHeader;
    }

    const data = (await res.json().catch(() => null)) as any;
    if (data && typeof data.compileOk === "boolean") {
      return data as CodeExecutionResult;
    }
    if (!res.ok) {
      throw new Error(
        data?.message || `Code execution failed with status ${res.status}`,
      );
    }
    return data as CodeExecutionResult;
  }

  // --- Agent & Personalization Actions ---
  function setFocusedAgent(agentId: string | null) {
    state.focusedAgentId = agentId;
  }

  function upsertAgentInState(agent: AgentProfile) {
    const idx = state.agents.findIndex((a) => a.id === agent.id);
    if (idx === -1) {
      state.agents.push(agent);
    } else {
      state.agents[idx] = agent;
    }
  }

  async function createAgent(
    input: Partial<AgentProfile>,
  ): Promise<AgentProfile> {
    if (!state.isAuthenticated || state.isGuest) {
      throw new Error("Authentication required to create an Agent");
    }
    const created = (await apiRequest("/api/v1/agents", {
      method: "POST",
      body: JSON.stringify(input),
    })) as AgentProfile;
    upsertAgentInState(created);
    if (created.isActive) {
      state.activeAgentId = created.id;
    }
    return created;
  }

  async function updateAgent(agentId: string, partial: Partial<AgentProfile>) {
    const prevAgents = JSON.parse(JSON.stringify(state.agents));
    const target = state.agents.find((a) => a.id === agentId);
    if (target) {
      Object.assign(target, partial);
    }
    try {
      const updated = (await apiRequest(`/api/v1/agents/${agentId}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      })) as AgentProfile | undefined;
      if (updated?.id) {
        upsertAgentInState(updated);
      }
    } catch (err: any) {
      state.agents = prevAgents;
      state.errorMessage =
        err?.message || "Failed to update agent configuration";
      throw err;
    }
  }

  async function deleteAgent(agentId: string): Promise<void> {
    const prevAgents = JSON.parse(JSON.stringify(state.agents));
    const prevActive = state.activeAgentId;
    try {
      const res = await apiRequest(
        `/api/v1/agents/${encodeURIComponent(agentId)}`,
        { method: "DELETE" },
      );
      state.agents = state.agents.filter((a) => a.id !== agentId);
      delete state.effectiveConfigsByAgentId[agentId];
      if (res?.activeAgentId) {
        state.activeAgentId = res.activeAgentId;
      } else if (state.activeAgentId === agentId) {
        state.activeAgentId = state.agents[0]?.id || "";
      }
      if (state.focusedAgentId === agentId) {
        state.focusedAgentId = null;
      }
    } catch (err: any) {
      state.agents = prevAgents;
      state.activeAgentId = prevActive;
      state.errorMessage = err?.message || "Failed to delete agent";
      throw err;
    }
  }

  async function archiveAgent(agentId: string): Promise<void> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/archive`,
      { method: "POST", body: "{}" },
    );
    state.agents = state.agents.filter((a) => a.id !== agentId);
    delete state.effectiveConfigsByAgentId[agentId];
    if (res?.activeAgentId) {
      state.activeAgentId = res.activeAgentId;
    }
    if (state.focusedAgentId === agentId) {
      state.focusedAgentId = null;
    }
  }

  async function cloneAgent(
    agentId: string,
    name?: string,
  ): Promise<AgentProfile> {
    const cloned = (await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/clone`,
      {
        method: "POST",
        body: JSON.stringify(name ? { name } : {}),
      },
    )) as AgentProfile;
    upsertAgentInState(cloned);
    const rulesRes = await apiRequest("/api/v1/rules").catch(() => null);
    if (Array.isArray(rulesRes?.rules)) {
      state.rules = rulesRes.rules;
    }
    return cloned;
  }

  async function setActiveAgent(agentId: string) {
    const prevActive = state.activeAgentId;
    state.activeAgentId = agentId;
    for (const a of state.agents) {
      a.isActive = a.id === agentId;
    }
    try {
      await apiRequest(`/api/v1/agents/${agentId}/active`, {
        method: "POST",
        body: "{}",
      });
    } catch (err: any) {
      state.activeAgentId = prevActive;
      for (const a of state.agents) {
        a.isActive = a.id === prevActive;
      }
      state.errorMessage = err?.message || "Failed to set active agent";
      throw err;
    }
  }

  async function assignToolToAgent(
    agentId: string,
    toolId: string,
    options?: {
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): Promise<AgentToolBinding> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/tools`,
      {
        method: "POST",
        body: JSON.stringify({ toolId, ...(options || {}) }),
      },
    );
    if (res?.agent) upsertAgentInState(res.agent);
    return res.binding as AgentToolBinding;
  }

  async function updateAgentToolBinding(
    agentId: string,
    toolId: string,
    patch: {
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): Promise<AgentToolBinding> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/tools/${encodeURIComponent(toolId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    if (res?.agent) upsertAgentInState(res.agent);
    return res.binding as AgentToolBinding;
  }

  async function unassignToolFromAgent(
    agentId: string,
    toolId: string,
  ): Promise<void> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/tools/${encodeURIComponent(toolId)}`,
      { method: "DELETE" },
    );
    if (res?.agent) upsertAgentInState(res.agent);
  }

  function upsertSolarisBindingInState(binding: AgentSolarisToolBinding): void {
    const idx = state.agentSolarisBindings.findIndex(
      (b) =>
        b.agentId === binding.agentId &&
        b.solarisToolId === binding.solarisToolId,
    );
    if (idx >= 0) {
      state.agentSolarisBindings[idx] = binding;
    } else {
      state.agentSolarisBindings.push(binding);
    }
  }

  async function assignSolarisToolToAgent(
    agentId: string,
    toolId: string,
    options?: {
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): Promise<AgentSolarisToolBinding> {
    const res = await apiRequest(
      `/api/v1/tool-library/agents/${encodeURIComponent(agentId)}/bindings`,
      {
        method: "POST",
        body: JSON.stringify({ toolId, ...(options || {}) }),
      },
    );
    const binding = res.binding as AgentSolarisToolBinding;
    if (binding) upsertSolarisBindingInState(binding);
    return binding;
  }

  async function updateAgentSolarisToolBinding(
    agentId: string,
    toolId: string,
    patch: {
      enabled?: boolean;
      priority?: number;
      confirmationPolicy?: "inherit" | "always";
    },
  ): Promise<AgentSolarisToolBinding> {
    const res = await apiRequest(
      `/api/v1/tool-library/agents/${encodeURIComponent(agentId)}/bindings/${encodeURIComponent(toolId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    const binding = res.binding as AgentSolarisToolBinding;
    if (binding) upsertSolarisBindingInState(binding);
    return binding;
  }

  async function unassignSolarisToolFromAgent(
    agentId: string,
    toolId: string,
  ): Promise<void> {
    await apiRequest(
      `/api/v1/tool-library/agents/${encodeURIComponent(agentId)}/bindings/${encodeURIComponent(toolId)}`,
      { method: "DELETE" },
    );
    state.agentSolarisBindings = state.agentSolarisBindings.filter(
      (b) => !(b.agentId === agentId && b.solarisToolId === toolId),
    );
  }

  async function executeSolarisToolForAgent(
    agentId: string,
    toolId: string,
    args: Record<string, unknown> = {},
    options?: { confirmed?: boolean; conversationId?: string },
  ): Promise<ToolExecutionResponse> {
    return (await apiRequest(
      `/api/v1/tool-library/agents/${encodeURIComponent(agentId)}/execute`,
      {
        method: "POST",
        body: JSON.stringify({
          toolId,
          args,
          confirmed: Boolean(options?.confirmed),
          ...(options?.conversationId
            ? { conversationId: options.conversationId }
            : {}),
        }),
      },
    )) as ToolExecutionResponse;
  }

  async function assignSkillToAgent(
    agentId: string,
    skillId: string,
    options?: {
      enabled?: boolean;
      priority?: number;
      position?: number;
      instructionOverride?: string;
    },
  ): Promise<AgentSkillBinding> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/skills`,
      {
        method: "POST",
        body: JSON.stringify({ skillId, ...(options || {}) }),
      },
    );
    if (res?.agent) upsertAgentInState(res.agent);
    return res.binding as AgentSkillBinding;
  }

  async function updateAgentSkillBinding(
    agentId: string,
    skillId: string,
    patch: {
      enabled?: boolean;
      priority?: number;
      position?: number;
      instructionOverride?: string | null;
    },
  ): Promise<AgentSkillBinding> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(patch),
      },
    );
    if (res?.agent) upsertAgentInState(res.agent);
    return res.binding as AgentSkillBinding;
  }

  async function unassignSkillFromAgent(
    agentId: string,
    skillId: string,
  ): Promise<void> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/skills/${encodeURIComponent(skillId)}`,
      { method: "DELETE" },
    );
    if (res?.agent) upsertAgentInState(res.agent);
  }

  async function fetchEffectiveAgentConfig(
    agentId: string,
  ): Promise<EffectiveAgentConfiguration | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    const cfg = (await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/effective-config`,
    )) as EffectiveAgentConfiguration;
    if (cfg && cfg.agent) {
      state.effectiveConfigsByAgentId[agentId] = cfg;
    }
    return cfg;
  }

  async function fetchAgentAuditEvents(
    agentId: string,
  ): Promise<AgentAuditEvent[]> {
    if (!state.isAuthenticated || state.isGuest) return [];
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/audit`,
    );
    return Array.isArray(res?.events) ? res.events : [];
  }

  async function listAgentConfigVersions(
    agentId: string,
  ): Promise<AgentConfigVersion[]> {
    if (!state.isAuthenticated || state.isGuest) return [];
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/versions`,
    );
    return Array.isArray(res?.versions) ? res.versions : [];
  }

  async function saveAgentConfigVersion(
    agentId: string,
    label?: string,
  ): Promise<AgentConfigVersion> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/versions`,
      {
        method: "POST",
        body: JSON.stringify(label ? { label } : {}),
      },
    );
    return res.version as AgentConfigVersion;
  }

  async function restoreAgentConfigVersion(
    agentId: string,
    versionId: string,
  ): Promise<AgentProfile> {
    const res = await apiRequest(
      `/api/v1/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(versionId)}/restore`,
      {
        method: "POST",
        body: "{}",
      },
    );
    if (res?.agent) upsertAgentInState(res.agent);
    return res.agent as AgentProfile;
  }

  async function fetchAgentTemplates(): Promise<AgentTemplate[]> {
    if (!state.isAuthenticated || state.isGuest) return [];
    const res = await apiRequest("/api/v1/agent-templates");
    if (Array.isArray(res?.templates)) {
      state.agentTemplates = res.templates;
    }
    return state.agentTemplates;
  }

  async function createAgentTemplate(
    input: Omit<AgentTemplate, "id" | "createdAt" | "updatedAt">,
  ): Promise<AgentTemplate> {
    const res = await apiRequest("/api/v1/agent-templates", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (res?.template) {
      state.agentTemplates.unshift(res.template);
    }
    return res.template as AgentTemplate;
  }

  async function deleteAgentTemplate(templateId: string): Promise<void> {
    await apiRequest(
      `/api/v1/agent-templates/${encodeURIComponent(templateId)}`,
      { method: "DELETE" },
    );
    state.agentTemplates = state.agentTemplates.filter(
      (t) => t.id !== templateId,
    );
  }

  // --- Skills Actions ---
  async function addSkill(skill: Omit<SkillItem, "id">): Promise<SkillItem> {
    const prevSkills = [...state.skills];
    const newSkill: SkillItem = {
      ...skill,
      id: `skill_${Date.now()}`,
    };
    state.skills.push(newSkill);
    try {
      const res = (await apiRequest("/api/v1/skills", {
        method: "POST",
        body: JSON.stringify(skill),
      })) as SkillItem;
      if (res?.id) {
        Object.assign(newSkill, res);
      }
      return newSkill;
    } catch (err: any) {
      state.skills = prevSkills;
      state.errorMessage = err?.message || "Failed to add skill";
      throw err;
    }
  }

  async function updateSkill(id: string, partial: Partial<SkillItem>) {
    const prevSkills = JSON.parse(JSON.stringify(state.skills));
    const item = state.skills.find((s) => s.id === id);
    if (item) Object.assign(item, partial);
    try {
      await apiRequest(`/api/v1/skills/${id}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      });
    } catch (err: any) {
      state.skills = prevSkills;
      state.errorMessage = err?.message || "Failed to update skill";
      throw err;
    }
  }

  async function deleteSkill(id: string) {
    const prevSkills = [...state.skills];
    const prevAgents = JSON.parse(JSON.stringify(state.agents));
    state.skills = state.skills.filter((s) => s.id !== id);
    for (const ag of state.agents) {
      ag.associatedSkillIds = ag.associatedSkillIds.filter((sid) => sid !== id);
      if (ag.skillBindings) {
        ag.skillBindings = ag.skillBindings.filter((b) => b.skillId !== id);
      }
    }
    try {
      await apiRequest(`/api/v1/skills/${id}`, { method: "DELETE" });
    } catch (err: any) {
      state.skills = prevSkills;
      state.agents = prevAgents;
      state.errorMessage = err?.message || "Failed to delete skill";
      throw err;
    }
  }

  async function fetchPluginSkillsCatalog(): Promise<DiscoveredPluginDTO[]> {
    const res = await apiRequest("/api/v1/plugins/skills");
    return (
      Array.isArray(res?.plugins) ? res.plugins : []
    ) as DiscoveredPluginDTO[];
  }

  async function importSkillsBatch(
    agentId: string,
    items: readonly SkillBatchImportItemInput[],
  ): Promise<SkillBatchImportResultDTO> {
    try {
      const res = (await apiRequest("/api/v1/skills/import-batch", {
        method: "POST",
        body: JSON.stringify({ agentId, items }),
      })) as SkillBatchImportResultDTO;

      if (Array.isArray(res?.skills)) {
        for (const incoming of res.skills) {
          const idx = state.skills.findIndex((s) => s.id === incoming.id);
          if (idx >= 0) {
            state.skills.splice(idx, 1, incoming);
          } else {
            state.skills.push(incoming);
          }
        }
      }
      if (res?.agent) {
        upsertAgentInState(res.agent);
      }
      return res;
    } catch (err: any) {
      state.errorMessage = err?.message || "Failed to import skills batch";
      throw err;
    }
  }

  // --- Rules Actions ---
  async function addRule(rule: Omit<RuleItem, "id">): Promise<RuleItem> {
    const prevRules = [...state.rules];
    const newRule: RuleItem = {
      ...rule,
      id: `rule_${Date.now()}`,
    };
    state.rules.push(newRule);
    try {
      const res = (await apiRequest("/api/v1/rules", {
        method: "POST",
        body: JSON.stringify(rule),
      })) as RuleItem;
      if (res?.id) {
        Object.assign(newRule, res);
      }
      return newRule;
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to add rule";
      throw err;
    }
  }

  async function updateRule(id: string, partial: Partial<RuleItem>) {
    const prevRules = JSON.parse(JSON.stringify(state.rules));
    const item = state.rules.find((r) => r.id === id);
    if (item) Object.assign(item, partial);
    try {
      const res = (await apiRequest(`/api/v1/rules/${id}`, {
        method: "PATCH",
        body: JSON.stringify(partial),
      })) as RuleItem | undefined;
      if (res?.id && item) {
        Object.assign(item, res);
      }
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to update rule";
      throw err;
    }
  }

  async function deleteRule(id: string) {
    const prevRules = [...state.rules];
    state.rules = state.rules.filter((r) => r.id !== id);
    try {
      await apiRequest(`/api/v1/rules/${id}`, { method: "DELETE" });
    } catch (err: any) {
      state.rules = prevRules;
      state.errorMessage = err?.message || "Failed to delete rule";
      throw err;
    }
  }

  // --- Tools Actions ---
  async function toggleTool(id: string) {
    const prevTools = JSON.parse(JSON.stringify(state.tools));
    const tool = state.tools.find((t) => t.id === id);
    if (tool) {
      tool.enabled = !tool.enabled;
      try {
        await apiRequest(`/api/v1/tools/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ enabled: tool.enabled }),
        });
      } catch (err: any) {
        state.tools = prevTools;
        state.errorMessage = err?.message || "Failed to toggle tool";
        throw err;
      }
    }
  }

  async function updateTool(id: string, partial: Partial<ToolItem>) {
    const prevTools = JSON.parse(JSON.stringify(state.tools));
    const tool = state.tools.find((t) => t.id === id);
    if (tool) {
      Object.assign(tool, partial);
      try {
        await apiRequest(`/api/v1/tools/${id}`, {
          method: "PATCH",
          body: JSON.stringify(partial),
        });
      } catch (err: any) {
        state.tools = prevTools;
        state.errorMessage = err?.message || "Failed to update tool";
        throw err;
      }
    }
  }

  async function executeTool(
    id: string,
    args: Record<string, unknown> = {},
    confirmed = false,
    options?: { agentId?: string; conversationId?: string },
  ): Promise<ToolExecutionResponse> {
    return (await apiRequest(`/api/v1/tools/${id}/execute`, {
      method: "POST",
      body: JSON.stringify({
        args,
        confirmed,
        ...(options?.agentId ? { agentId: options.agentId } : {}),
        ...(options?.conversationId
          ? { conversationId: options.conversationId }
          : {}),
      }),
    })) as ToolExecutionResponse;
  }

  // --- Real Model Manager Actions (Cloud Connections, Per-Model Parameters, Hardware Gate & Local Qwen3) ---
  let localDownloadPollTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleLocalDownloadPoll() {
    if (localDownloadPollTimer) {
      clearTimeout(localDownloadPollTimer);
      localDownloadPollTimer = null;
    }
    const hasActive = state.localModels.some(
      (m) => m.status === "downloading" || m.status === "verifying",
    );
    if (!hasActive) return;
    localDownloadPollTimer = setTimeout(async () => {
      try {
        const res = await apiRequest("/api/v1/models/local");
        if (Array.isArray(res?.models)) {
          state.localModels = res.models;
        }
        if (res?.hardwareReport) {
          state.hardwareReport = res.hardwareReport;
        }
      } catch {
        // stop polling silently on network error
        return;
      }
      scheduleLocalDownloadPoll();
    }, 650);
  }

  async function fetchModelManagerState(refreshHardware = false) {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.modelManagerLoading = true;
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/manager");
      if (Array.isArray(res?.connections) && res.connections.length > 0) {
        state.modelConnections = res.connections;
      }
      if (Array.isArray(res?.secrets)) {
        state.secrets = res.secrets;
      }
      if (Array.isArray(res?.modelConfigs)) {
        state.modelConfigs = res.modelConfigs;
      }
      if (res?.preferences) {
        state.modelPreferences = res.preferences;
      }
      if (Array.isArray(res?.localModels)) {
        state.localModels = res.localModels;
      }
      if (res?.hardwareReport) {
        state.hardwareReport = res.hardwareReport;
      }
      if (refreshHardware) {
        await evaluateHardware();
      }
      scheduleLocalDownloadPoll();
      void fetchModelUsageDashboard(state.modelUsageWindow, true);
      return res;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Failed to load Model Manager state";
      return null;
    } finally {
      state.modelManagerLoading = false;
    }
  }

  async function evaluateHardware(): Promise<HardwareEvaluationReport | null> {
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/local?refresh=1");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
      if (res?.hardwareReport) {
        state.hardwareReport = res.hardwareReport;
        return res.hardwareReport as HardwareEvaluationReport;
      }
      return null;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Hardware compatibility check failed";
      return null;
    }
  }

  function getModelParameters(
    provider: AIProviderId,
    modelId: string,
  ): ModelParameters {
    const saved = state.modelConfigs.find(
      (c) => c.provider === provider && c.modelId === modelId,
    );
    if (saved) return { ...saved.parameters };
    if (provider === "local") {
      const spec = LOCAL_QWEN3_MODELS.find((m) => m.id === modelId);
      if (spec) return { ...spec.defaultParameters };
    }
    return { ...DEFAULT_MODEL_PARAMETERS };
  }

  async function saveModelConfig(
    provider: AIProviderId,
    modelId: string,
    parameters: Partial<ModelParameters>,
    displayName?: string,
    isDefault = false,
  ): Promise<ModelConfigEntry | null> {
    const base = getModelParameters(provider, modelId);
    const sanitized = sanitizeModelParameters(parameters, base);
    state.modelManagerError = null;
    const optimistic: ModelConfigEntry = {
      provider,
      modelId,
      displayName,
      parameters: sanitized,
      isDefault,
      updatedAt: new Date().toISOString(),
    };
    const prevConfigs = JSON.parse(JSON.stringify(state.modelConfigs));
    const idx = state.modelConfigs.findIndex(
      (c) => c.provider === provider && c.modelId === modelId,
    );
    if (idx !== -1) {
      state.modelConfigs[idx] = optimistic;
    } else {
      state.modelConfigs.push(optimistic);
    }

    if (!state.isAuthenticated || state.isGuest) {
      return optimistic;
    }

    try {
      const res = await apiRequest("/api/v1/models/config", {
        method: "PUT",
        body: JSON.stringify({
          provider,
          modelId,
          displayName,
          parameters: sanitized,
          isDefault,
        }),
      });
      if (res?.config) {
        const targetIdx = state.modelConfigs.findIndex(
          (c) => c.provider === provider && c.modelId === modelId,
        );
        if (targetIdx !== -1) {
          state.modelConfigs[targetIdx] = res.config;
        }
        return res.config as ModelConfigEntry;
      }
      return optimistic;
    } catch (err: any) {
      state.modelConfigs = prevConfigs;
      state.modelManagerError =
        err?.message || "Failed to save model parameters";
      throw err;
    }
  }

  async function resetModelConfig(provider: AIProviderId, modelId: string) {
    state.modelManagerError = null;
    const prevConfigs = JSON.parse(JSON.stringify(state.modelConfigs));
    state.modelConfigs = state.modelConfigs.filter(
      (c) => !(c.provider === provider && c.modelId === modelId),
    );
    if (!state.isAuthenticated || state.isGuest) return;
    try {
      await apiRequest(
        `/api/v1/models/config?provider=${encodeURIComponent(provider)}&modelId=${encodeURIComponent(modelId)}`,
        { method: "DELETE" },
      );
    } catch (err: any) {
      state.modelConfigs = prevConfigs;
      state.modelManagerError =
        err?.message || "Failed to reset model parameters";
      throw err;
    }
  }

  async function updateModelManagerPreferences(
    patch: Partial<ModelManagerPreferences>,
  ): Promise<ModelManagerPreferences> {
    const prev = { ...state.modelPreferences };
    state.modelPreferences = { ...state.modelPreferences, ...patch };
    if (!state.isAuthenticated || state.isGuest) {
      return state.modelPreferences;
    }
    try {
      const res = await apiRequest("/api/v1/models/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      if (res?.preferences) {
        state.modelPreferences = res.preferences;
      }
      return state.modelPreferences;
    } catch (err: any) {
      state.modelPreferences = prev;
      state.modelManagerError =
        err?.message || "Failed to update fallback preferences";
      throw err;
    }
  }

  async function lookupHuggingFaceModel(
    repoId: string,
  ): Promise<HuggingFaceLookupResult | null> {
    state.modelManagerError = null;
    try {
      const res = (await apiRequest(
        "/api/v1/models/local/huggingface/lookup",
        {
          method: "POST",
          body: JSON.stringify({ repoId }),
        },
      )) as HuggingFaceLookupResult;
      return res;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Failed to look up HuggingFace repository";
      throw err;
    }
  }

  async function downloadHuggingFaceModel(payload: {
    repoId: string;
    filename: string;
    displayName?: string;
    sizeBytes?: number | null;
    shardFiles?: string[];
    configFiles?: string[];
  }) {
    state.modelManagerError = null;
    try {
      const res = await apiRequest(
        "/api/v1/models/local/huggingface/download",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      if (res?.model) {
        const idx = state.localModels.findIndex((m) => m.id === res.model.id);
        if (idx !== -1) {
          state.localModels[idx] = res.model;
        } else {
          state.localModels.push(res.model);
        }
      }
      scheduleLocalDownloadPoll();
      return res?.model || null;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Failed to start HuggingFace model download";
      throw err;
    }
  }

  async function downloadLocalModel(modelId: string) {
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/local/download", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      if (res?.model) {
        const idx = state.localModels.findIndex((m) => m.id === modelId);
        if (idx !== -1) {
          state.localModels[idx] = res.model;
        }
      }
      scheduleLocalDownloadPoll();
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to start download for ${modelId}`;
      throw err;
    }
  }

  async function cancelLocalModelDownload(modelId: string) {
    state.modelManagerError = null;
    try {
      await apiRequest("/api/v1/models/local/cancel", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      const res = await apiRequest("/api/v1/models/local");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to cancel download for ${modelId}`;
      throw err;
    }
  }

  async function deactivateLocalModel(modelId?: string) {
    state.modelManagerError = null;
    try {
      const res = await apiRequest("/api/v1/models/local/deactivate", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      const targetAgent = activeConversationAgent.value || state.agents[0];
      if (
        targetAgent &&
        targetAgent.preferredProvider === "local" &&
        (!modelId || targetAgent.preferredModel === modelId)
      ) {
        const readyCloud = state.modelConnections.find(
          (c) => c.provider !== "local" && c.status === "ready",
        );
        const nextProvider = readyCloud?.provider || "gemini";
        const nextModel = readyCloud?.selectedModel || "gemini-2.5-flash";
        targetAgent.preferredProvider = nextProvider;
        targetAgent.preferredModel = nextModel;
        if (state.isAuthenticated && !state.isGuest) {
          await updateAgent(targetAgent.id, {
            preferredProvider: nextProvider,
            preferredModel: nextModel,
          }).catch(() => {});
        }
      }
      await fetchLocalResourceTelemetry().catch(() => {});
      return res;
    } catch (err: any) {
      state.modelManagerError =
        err?.message || "Failed to deactivate local model";
      throw err;
    }
  }

  async function deleteLocalModel(modelId: string) {
    state.modelManagerError = null;
    try {
      const targetAgent = activeConversationAgent.value || state.agents[0];
      if (
        targetAgent &&
        targetAgent.preferredProvider === "local" &&
        targetAgent.preferredModel === modelId
      ) {
        await deactivateLocalModel(modelId).catch(() => {});
      }
      await apiRequest(`/api/v1/models/local/${encodeURIComponent(modelId)}`, {
        method: "DELETE",
      });
      const res = await apiRequest("/api/v1/models/local");
      if (Array.isArray(res?.models)) {
        state.localModels = res.models;
      }
      await fetchLocalResourceTelemetry().catch(() => {});
    } catch (err: any) {
      state.modelManagerError =
        err?.message || `Failed to delete local model ${modelId}`;
      throw err;
    }
  }

  async function fetchModelUsageDashboard(
    windowParam: UsageTimeWindow = state.modelUsageWindow,
    silent = false,
  ): Promise<ModelUsageDashboardSnapshot | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.modelUsageWindow = windowParam;
    if (!silent) {
      state.modelUsageLoading = true;
    }
    state.modelUsageError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/models/usage?window=${encodeURIComponent(windowParam)}`,
      )) as ModelUsageDashboardSnapshot;
      if (res && res.summary) {
        state.modelUsageDashboard = res;
        return res;
      }
      return null;
    } catch (err: any) {
      if (!silent) {
        state.modelUsageError =
          err?.message || "Failed to load model usage telemetry";
      }
      return null;
    } finally {
      if (!silent) {
        state.modelUsageLoading = false;
      }
    }
  }

  async function fetchLocalResourceTelemetry(
    silent = false,
  ): Promise<LocalResourceTelemetrySnapshot | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    if (!silent) {
      state.localTelemetryLoading = true;
    }
    try {
      const res = (await apiRequest(
        "/api/v1/models/local/telemetry",
      )) as LocalResourceTelemetrySnapshot;
      if (res && res.ram) {
        state.localResourceTelemetry = res;
        return res;
      }
      return null;
    } catch {
      return null;
    } finally {
      if (!silent) {
        state.localTelemetryLoading = false;
      }
    }
  }

  let visionDownloadPollTimer: ReturnType<typeof setTimeout> | null = null;

  function scheduleVisionDownloadPoll() {
    if (visionDownloadPollTimer) {
      clearTimeout(visionDownloadPollTimer);
      visionDownloadPollTimer = null;
    }
    const active = state.visionModels.some(
      (m) => m.status === "downloading" || m.status === "verifying",
    );
    if (!active) return;
    visionDownloadPollTimer = setTimeout(async () => {
      if (!state.isAuthenticated || state.isGuest) return;
      await fetchVisionModels(false, true);
      scheduleVisionDownloadPoll();
    }, 650);
  }

  async function fetchVisionModels(refreshHardware = false, silent = false) {
    if (!state.isAuthenticated || state.isGuest) return null;
    if (!silent) state.visionLoading = true;
    state.visionError = null;
    try {
      const qs = refreshHardware ? "?refresh=1" : "";
      const res = await apiRequest(`/api/v1/vision/models${qs}`);
      if (Array.isArray(res?.models)) {
        state.visionModels = res.models;
      }
      if (res?.activeModelId !== undefined) {
        state.visionActiveModelId = res.activeModelId;
      }
      if (res?.loadedModelId !== undefined) {
        state.visionLoadedModelId = res.loadedModelId;
      }
      if (res?.dashboard) {
        state.visionDashboard = res.dashboard;
      }
      scheduleVisionDownloadPoll();
      return res;
    } catch (err: any) {
      if (!silent) {
        state.visionError = err?.message || "Failed to load vision models";
      }
      return null;
    } finally {
      if (!silent) state.visionLoading = false;
    }
  }

  async function downloadVisionModel(modelId: string) {
    state.visionError = null;
    try {
      const res = await apiRequest("/api/v1/vision/models/download", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      if (res?.model) {
        const idx = state.visionModels.findIndex((m) => m.id === modelId);
        if (idx !== -1) state.visionModels[idx] = res.model;
      }
      scheduleVisionDownloadPoll();
      return res?.model || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to download vision model";
      throw err;
    }
  }

  async function cancelVisionDownload(modelId: string) {
    state.visionError = null;
    try {
      await apiRequest("/api/v1/vision/models/cancel", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      await fetchVisionModels(false, true);
    } catch (err: any) {
      state.visionError = err?.message || "Failed to cancel download";
      throw err;
    }
  }

  async function deleteVisionModel(modelId: string) {
    state.visionError = null;
    try {
      await apiRequest(`/api/v1/vision/models/${encodeURIComponent(modelId)}`, {
        method: "DELETE",
      });
      if (state.visionLoadedModelId === modelId) {
        state.visionLoadedModelId = null;
      }
      await fetchVisionModels(false, true);
    } catch (err: any) {
      state.visionError = err?.message || "Failed to delete vision model";
      throw err;
    }
  }

  async function importCustomVisionModel(
    sourcePath: string,
    displayName: string,
    task: VisionTaskType,
  ) {
    state.visionError = null;
    try {
      const res = await apiRequest("/api/v1/vision/models/import", {
        method: "POST",
        body: JSON.stringify({ sourcePath, displayName, task }),
      });
      await fetchVisionModels(false, true);
      return res?.model || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to import ONNX model";
      throw err;
    }
  }

  async function saveVisionModelConfig(
    modelId: string,
    parameters: Partial<VisionModelParameters>,
    isActive?: boolean,
  ) {
    state.visionError = null;
    const target = state.visionModels.find((m) => m.id === modelId);
    const sanitized = sanitizeVisionModelParameters(
      parameters,
      target?.activeParameters || target?.defaultParameters,
    );
    if (target) {
      target.activeParameters = sanitized;
    }
    if (isActive) {
      state.visionActiveModelId = modelId;
    }
    if (!state.isAuthenticated || state.isGuest) return null;
    try {
      const res = await apiRequest("/api/v1/vision/models/config", {
        method: "PUT",
        body: JSON.stringify({ modelId, parameters: sanitized, isActive }),
      });
      return res?.config || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to save vision parameters";
      throw err;
    }
  }

  async function resetVisionModelConfig(modelId: string) {
    state.visionError = null;
    try {
      const res = await apiRequest(
        `/api/v1/vision/models/config?modelId=${encodeURIComponent(modelId)}`,
        { method: "DELETE" },
      );
      const target = state.visionModels.find((m) => m.id === modelId);
      if (target && res?.config?.parameters) {
        target.activeParameters = res.config.parameters;
      }
      return res?.config || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to reset vision parameters";
      throw err;
    }
  }

  async function loadVisionModelRuntime(
    modelId: string,
  ): Promise<VisionRuntimeLoadResult | null> {
    state.visionError = null;
    state.visionLoading = true;
    try {
      const res = await apiRequest("/api/v1/vision/runtime/load", {
        method: "POST",
        body: JSON.stringify({ modelId }),
      });
      state.visionActiveModelId = modelId;
      state.visionLoadedModelId = modelId;
      for (const m of state.visionModels) {
        m.isLoaded = m.id === modelId;
      }
      if (res?.dashboard) {
        state.visionDashboard = res.dashboard;
      }
      return (res?.loadResult as VisionRuntimeLoadResult) || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to load vision model";
      throw err;
    } finally {
      state.visionLoading = false;
    }
  }

  async function unloadVisionModelRuntime(): Promise<VisionRuntimeUnloadResult | null> {
    state.visionError = null;
    try {
      const res = await apiRequest("/api/v1/vision/runtime/unload", {
        method: "POST",
        body: JSON.stringify({}),
      });
      state.visionLoadedModelId = null;
      for (const m of state.visionModels) {
        m.isLoaded = false;
      }
      if (res?.dashboard) {
        state.visionDashboard = res.dashboard;
      }
      return (res?.unloadResult as VisionRuntimeUnloadResult) || null;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to unload vision model";
      return null;
    }
  }

  async function inferVisionFrame(input: {
    modelId: string;
    imageBase64: string;
    parameters?: Partial<VisionModelParameters>;
  }): Promise<{ dropped: boolean; result?: VisionInferenceResult }> {
    const res = await apiRequest("/api/v1/vision/infer", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (res?.dashboard) {
      state.visionDashboard = res.dashboard;
    }
    if (res?.result) {
      state.visionLastResult = res.result;
      state.visionLoadedModelId = input.modelId;
    }
    return {
      dropped: Boolean(res?.dropped),
      result: res?.result as VisionInferenceResult | undefined,
    };
  }

  async function fetchVisionDashboard() {
    if (!state.isAuthenticated || state.isGuest) return null;
    try {
      const res = await apiRequest("/api/v1/vision/dashboard");
      if (res?.dashboard) {
        state.visionDashboard = res.dashboard;
      }
      return res?.dashboard || null;
    } catch {
      return null;
    }
  }

  async function resetVisionEvaluation(commitRun = true) {
    state.visionError = null;
    try {
      const res = await apiRequest("/api/v1/vision/eval/reset", {
        method: "POST",
        body: JSON.stringify({ commitRun }),
      });
      if (res?.dashboard) {
        state.visionDashboard = res.dashboard;
      }
      state.visionLastResult = null;
      return res;
    } catch (err: any) {
      state.visionError = err?.message || "Failed to reset evaluation";
      throw err;
    }
  }

  async function updateResourceSaverConfig(
    patch: Partial<ResourceSaverConfig>,
  ): Promise<ModelManagerPreferences> {
    return updateModelManagerPreferences({
      resourceSaver: {
        ...state.modelPreferences.resourceSaver,
        ...patch,
      },
    });
  }

  async function fetchContextManagementConfig(params?: {
    provider?: AIProviderId;
    modelId?: string;
    conversationId?: string;
  }): Promise<ContextManagementSnapshotResponse | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.contextManagementLoading = true;
    state.contextManagementError = null;
    try {
      const qs = new URLSearchParams();
      if (params?.provider) qs.set("provider", params.provider);
      if (params?.modelId) qs.set("modelId", params.modelId);
      if (params?.conversationId) {
        qs.set("conversationId", params.conversationId);
      }
      const query = qs.toString();
      const res = (await apiRequest(
        `/api/v1/models/context-config${query ? `?${query}` : ""}`,
      )) as ContextManagementSnapshotResponse;
      state.contextManagement = res;
      return res;
    } catch (err: any) {
      state.contextManagementError =
        err?.message || "Failed to load Context Management config";
      return null;
    } finally {
      state.contextManagementLoading = false;
    }
  }

  async function saveContextManagementConfig(
    payload: UpsertContextManagementConfigRequest,
  ): Promise<ContextManagementSnapshotResponse | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.contextManagementError = null;
    try {
      await apiRequest("/api/v1/models/context-config", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      return await fetchContextManagementConfig({
        provider: payload.provider,
        modelId: payload.modelId,
        conversationId: payload.conversationId,
      });
    } catch (err: any) {
      state.contextManagementError =
        err?.message || "Failed to save Context Management config";
      throw err;
    }
  }

  async function deleteContextManagementOverride(
    scope: "model" | "conversation",
    targetKey: string,
    refreshParams?: {
      provider?: AIProviderId;
      modelId?: string;
      conversationId?: string;
    },
  ): Promise<ContextManagementSnapshotResponse | null> {
    if (!state.isAuthenticated || state.isGuest) return null;
    state.contextManagementError = null;
    const qs = new URLSearchParams({ scope, targetKey });
    await apiRequest(`/api/v1/models/context-config?${qs.toString()}`, {
      method: "DELETE",
    });
    return await fetchContextManagementConfig(refreshParams);
  }

  async function unloadLocalModelsNow(): Promise<{
    unloadedCount: number;
    rssMb: number;
  }> {
    if (!state.isAuthenticated || state.isGuest) {
      return { unloadedCount: 0, rssMb: 0 };
    }
    const res = await apiRequest("/api/v1/models/resource-saver/unload-local", {
      method: "POST",
      body: JSON.stringify({}),
    });
    await fetchModelUsageDashboard(state.modelUsageWindow, true);
    return {
      unloadedCount: Number(res?.unloadedCount || 0),
      rssMb: Number(res?.rssMb || 0),
    };
  }

  async function testConnection(provider: "gemini" | "openai" | "anthropic") {
    const conn = state.modelConnections.find((c) => c.provider === provider);
    if (!conn) return;

    const secret = state.secrets.find((s) => s.provider === provider);
    if (!secret) {
      conn.status = "not_configured";
      conn.errorMessage =
        "No API key found in Hardware Key Vault. Add key in Model Manager.";
      return;
    }

    conn.status = "authenticated";
    conn.errorMessage = undefined;

    try {
      const res = await apiRequest("/api/v1/providers/test", {
        method: "POST",
        body: JSON.stringify({
          provider,
          selectedModel: conn.selectedModel,
        }),
      });

      if (res.success) {
        conn.status = "ready";
        if (res.availableModels && res.availableModels.length > 0) {
          conn.availableModels = res.availableModels;
        }
      } else {
        conn.status = "error";
        conn.errorMessage = res.errorMessage || "Provider verification failed";
      }
    } catch (err: any) {
      conn.status = "error";
      conn.errorMessage = err.message || "Failed to verify provider connection";
    }
  }

  // --- Read-Only Memory Observatory & Governance Actions (AMEM-10) ---
  async function fetchMemoryOverview(): Promise<MemoryOverviewResponseDTO | null> {
    state.memoryObservatoryError = null;
    try {
      const overview = (await apiRequest(
        "/api/v1/memory/overview",
      )) as MemoryOverviewResponseDTO;
      if (overview?.profile) {
        state.memoryOverview = overview;
        if (overview.profile.graphPreferences) {
          state.memoryGraphPreferences = {
            ...state.memoryGraphPreferences,
            ...overview.profile.graphPreferences,
          };
        }
      }
      return overview;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory observatory overview";
      return null;
    }
  }

  async function updateGlobalMemoryPolicy(
    patch: Partial<{
      globalLearningEnabled: boolean;
      globalMemoryUsageEnabled: boolean;
      sensitiveMemoryPolicy: SensitiveMemoryPolicy;
      softForgetRetentionDays: number;
      graphPreferences: Partial<MemoryGraphPreferencesDTO>;
    }>,
  ): Promise<UserMemoryProfileDTO> {
    const prevOverview = state.memoryOverview
      ? {
          ...state.memoryOverview,
          profile: { ...state.memoryOverview.profile },
        }
      : null;
    if (state.memoryOverview) {
      Object.assign(state.memoryOverview.profile, patch);
    }
    try {
      const updated = (await apiRequest("/api/v1/memory/policies/global", {
        method: "PATCH",
        body: JSON.stringify(patch),
      })) as UserMemoryProfileDTO;
      if (state.memoryOverview && updated) {
        state.memoryOverview.profile = updated;
      }
      return updated;
    } catch (err: any) {
      if (prevOverview) {
        state.memoryOverview = prevOverview;
      }
      state.errorMessage =
        err?.message || "Failed to update global memory policy";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function updateAgentMemoryPolicy(
    agentId: string,
    patch: Partial<{
      memoryContextEnabled: boolean;
      memoryLearningEnabled: boolean;
      defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
    }>,
  ): Promise<AgentMemoryPolicyDTO> {
    const prevPolicies = state.memoryOverview
      ? state.memoryOverview.agentPolicies.map((p) => ({ ...p }))
      : null;
    if (state.memoryOverview) {
      const target = state.memoryOverview.agentPolicies.find(
        (p) => p.agentId === agentId,
      );
      if (target) Object.assign(target, patch);
    }
    try {
      const updated = (await apiRequest(
        `/api/v1/memory/policies/agents/${encodeURIComponent(agentId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      )) as AgentMemoryPolicyDTO;
      if (state.memoryOverview && updated) {
        const idx = state.memoryOverview.agentPolicies.findIndex(
          (p) => p.agentId === agentId,
        );
        if (idx >= 0) {
          state.memoryOverview.agentPolicies[idx] = updated;
        } else {
          state.memoryOverview.agentPolicies.push(updated);
        }
      }
      return updated;
    } catch (err: any) {
      if (state.memoryOverview && prevPolicies) {
        state.memoryOverview.agentPolicies = prevPolicies;
      }
      state.errorMessage =
        err?.message || "Failed to update agent memory policy";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function fetchMemoryTopics(filters?: {
    query?: string;
    trustState?: TrustState | "all";
    visibilityScope?: VisibilityScope | "all";
  }): Promise<TopicWithClaimsDTO[]> {
    state.memoryObservatoryLoading = true;
    state.memoryObservatoryError = null;
    try {
      const params = new URLSearchParams();
      if (filters?.query?.trim()) params.set("query", filters.query.trim());
      if (filters?.trustState && filters.trustState !== "all") {
        params.set("trustState", filters.trustState);
      }
      if (filters?.visibilityScope && filters.visibilityScope !== "all") {
        params.set("visibilityScope", filters.visibilityScope);
      }
      const qs = params.toString();
      const res = (await apiRequest(
        `/api/v1/memory/topics${qs ? `?${qs}` : ""}`,
      )) as { topics?: TopicWithClaimsDTO[] };
      const topics = Array.isArray(res?.topics) ? res.topics : [];
      state.memoryTopics = topics;
      return topics;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory topics";
      return [];
    } finally {
      state.memoryObservatoryLoading = false;
    }
  }

  async function fetchClaimDetail(
    claimId: string,
  ): Promise<ClaimDetailResponseDTO | null> {
    state.memoryObservatoryError = null;
    try {
      const detail = (await apiRequest(
        `/api/v1/memory/claims/${encodeURIComponent(claimId)}`,
      )) as ClaimDetailResponseDTO;
      state.selectedClaimDetail = detail;
      return detail;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load claim detail";
      return null;
    }
  }

  async function fetchLearningLog(
    limit: number = 80,
  ): Promise<LearningLogResponseDTO | null> {
    try {
      const log = (await apiRequest(
        `/api/v1/memory/learning-log?limit=${limit}`,
      )) as LearningLogResponseDTO;
      if (log) {
        state.memoryLearningLog = log;
      }
      return log;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load learning activity";
      return null;
    }
  }

  async function fetchObservatoryGraph(
    partitionBy?: MemoryGraphPartitionMode,
  ): Promise<MemoryGraphViewResponseDTO | null> {
    const mode = partitionBy ?? state.memoryGraphPreferences.partitionBy;
    const limit = Math.max(
      100,
      Math.min(2000, state.memoryGraphPreferences.maxVisibleNodes ?? 600),
    );
    try {
      const graph = (await apiRequest(
        `/api/v1/memory/graph?partitionBy=${encodeURIComponent(mode)}&limit=${limit}`,
      )) as MemoryGraphViewResponseDTO;
      if (graph && Array.isArray(graph.claims)) {
        state.memoryObservatoryGraph = graph;
      }
      return graph;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory graph";
      return null;
    }
  }

  async function updateMemoryGraphPreferences(
    patch: Partial<MemoryGraphPreferencesDTO>,
  ): Promise<void> {
    const prevPrefs = { ...state.memoryGraphPreferences };
    const nextPrefs = { ...prevPrefs, ...patch };
    state.memoryGraphPreferences = nextPrefs;
    try {
      await updateGlobalMemoryPolicy({ graphPreferences: nextPrefs });
      if (
        (patch.partitionBy && patch.partitionBy !== prevPrefs.partitionBy) ||
        (patch.maxVisibleNodes !== undefined &&
          patch.maxVisibleNodes !== prevPrefs.maxVisibleNodes)
      ) {
        await fetchObservatoryGraph(nextPrefs.partitionBy);
      }
    } catch (err) {
      state.memoryGraphPreferences = prevPrefs;
      throw err;
    }
  }

  async function fetchMemoryTrash(): Promise<MemoryClaimDTO[]> {
    try {
      const res = (await apiRequest("/api/v1/memory/trash")) as {
        items?: MemoryClaimDTO[];
      };
      const items = Array.isArray(res?.items) ? res.items : [];
      state.memoryTrash = items;
      return items;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory trash";
      return [];
    }
  }

  async function loadObservatoryData(filters?: {
    query?: string;
    trustState?: TrustState | "all";
    visibilityScope?: VisibilityScope | "all";
  }): Promise<void> {
    state.memoryObservatoryLoading = true;
    state.memoryObservatoryError = null;
    try {
      await Promise.all([
        fetchMemoryOverview(),
        fetchMemoryTopics(filters),
        fetchLearningLog(),
        fetchObservatoryGraph(),
        fetchMemoryTrash(),
      ]);
    } finally {
      state.memoryObservatoryLoading = false;
    }
  }

  async function submitClaimFeedback(
    claimId: string,
    action: "corroborate" | "contest",
    note?: string,
  ): Promise<MemoryClaimDTO | null> {
    const res = (await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/feedback`,
      {
        method: "POST",
        body: JSON.stringify({ action, note }),
      },
    )) as { claim?: MemoryClaimDTO };
    await Promise.all([
      fetchMemoryOverview(),
      fetchMemoryTopics(),
      fetchObservatoryGraph(),
      state.selectedClaimDetail?.claim.id === claimId
        ? fetchClaimDetail(claimId)
        : Promise.resolve(null),
    ]);
    return res?.claim ?? null;
  }

  async function updateClaimVisibility(
    claimId: string,
    visibilityScope: VisibilityScope,
  ): Promise<MemoryClaimDTO | null> {
    const prevTopics = state.memoryTopics.map((t) => ({
      ...t,
      claims: t.claims.map((c) => ({ ...c })),
    }));
    for (const topic of state.memoryTopics) {
      const c = topic.claims.find((item) => item.id === claimId);
      if (c) c.visibilityScope = visibilityScope;
    }
    try {
      const res = (await apiRequest(
        `/api/v1/memory/claims/${encodeURIComponent(claimId)}/visibility`,
        {
          method: "PATCH",
          body: JSON.stringify({ visibilityScope }),
        },
      )) as { claim?: MemoryClaimDTO };
      await Promise.all([
        fetchMemoryTopics(),
        fetchObservatoryGraph(),
        state.selectedClaimDetail?.claim.id === claimId
          ? fetchClaimDetail(claimId)
          : Promise.resolve(null),
      ]);
      return res?.claim ?? null;
    } catch (err: any) {
      state.memoryTopics = prevTopics;
      state.errorMessage =
        err?.message || "Failed to update claim visibility scope";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function forgetClaim(
    claimId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean = false,
  ): Promise<void> {
    await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/forget`,
      {
        method: "POST",
        body: JSON.stringify({ mode, confirmIrreversible }),
      },
    );
    if (state.selectedClaimDetail?.claim.id === claimId) {
      state.selectedClaimDetail = null;
    }
    await loadObservatoryData();
  }

  async function restoreSoftForgottenClaim(claimId: string): Promise<void> {
    await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/restore`,
      {
        method: "POST",
        body: "{}",
      },
    );
    await loadObservatoryData();
  }

  async function forgetAllClaims(confirmIrreversible: boolean): Promise<void> {
    await apiRequest("/api/v1/memory/forget-all", {
      method: "POST",
      body: JSON.stringify({ confirmIrreversible }),
    });
    state.selectedClaimDetail = null;
    await loadObservatoryData();
  }

  async function exportVerifiedMemory(): Promise<Record<string, unknown>> {
    return (await apiRequest("/api/v1/memory/export")) as Record<
      string,
      unknown
    >;
  }

  async function restoreVerifiedMemory(
    bundle: unknown,
  ): Promise<{ restoredClaims: number; tombstonedSkipped: number }> {
    const res = (await apiRequest("/api/v1/memory/restore", {
      method: "POST",
      body: JSON.stringify(bundle),
    })) as { restoredClaims: number; tombstonedSkipped: number };
    await loadObservatoryData();
    return res;
  }

  let ingestProgressUnsub: (() => void) | null = null;
  let ingestPollTimer: ReturnType<typeof setInterval> | null = null;

  function stopIngestPoll() {
    if (ingestPollTimer) {
      clearInterval(ingestPollTimer);
      ingestPollTimer = null;
    }
  }

  function upsertBatchInList(batch: IngestionBatchDTO) {
    const idx = state.ingestBatches.findIndex((b) => b.id === batch.id);
    if (idx >= 0) {
      state.ingestBatches[idx] = batch;
    } else {
      state.ingestBatches = [batch, ...state.ingestBatches].slice(0, 30);
    }
    if (state.activeIngestBatch?.id === batch.id) {
      state.activeIngestBatch = batch;
    }
  }

  function isTerminalBatchStatus(status: IngestionBatchDTO["status"]): boolean {
    return (
      status === "completed" ||
      status === "completed_with_errors" ||
      status === "cancelled"
    );
  }

  function handleBatchUpdate(batch: IngestionBatchDTO) {
    upsertBatchInList(batch);
    if (isTerminalBatchStatus(batch.status)) {
      stopIngestPoll();
      void refreshIngestBatch(batch.id);
      void loadIngestedSources();
      void loadObservatoryData();
    }
  }

  function initIngestProgressSync() {
    if (
      !ingestProgressUnsub &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.memory?.onIngestionProgress === "function"
    ) {
      ingestProgressUnsub = window.desktopAPI.memory.onIngestionProgress(
        (batch) => {
          handleBatchUpdate(batch);
        },
      );
    }
  }

  function clearIngestPreview() {
    state.ingestPreview = null;
    state.ingestError = null;
  }

  async function pickAndPreviewIngest(
    mode: "files" | "directory",
  ): Promise<IngestionPreviewResponseDTO | null> {
    state.ingestError = null;
    const memApi =
      typeof window !== "undefined" ? window.desktopAPI?.memory : undefined;
    if (!memApi) {
      state.ingestError =
        "Native file and folder selection requires the Electron desktop runtime.";
      return null;
    }
    state.ingestLoading = true;
    try {
      const grant =
        mode === "directory"
          ? await memApi.pickIngestDirectory()
          : await memApi.pickIngestFiles();
      if (!grant || grant.canceled || !grant.grantId) {
        return null;
      }
      const preview = (await apiRequest("/api/v1/memory/ingest/preview", {
        method: "POST",
        body: JSON.stringify({ grantId: grant.grantId }),
      })) as IngestionPreviewResponseDTO;
      state.ingestPreview = preview;
      return preview;
    } catch (err: any) {
      state.ingestError =
        err?.message || "Failed to scan and preview selection";
      return null;
    } finally {
      state.ingestLoading = false;
    }
  }

  async function startIngestBatch(
    options: {
      agentId?: string | null;
      visibilityScope?: "user_global" | "agent_scoped";
      overrideSourceTombstone?: boolean;
      externalProviderConsentConfirmed?: boolean;
    } = {},
  ): Promise<{
    batch: IngestionBatchDTO;
    documents: SourceDocumentDTO[];
  } | null> {
    if (!state.ingestPreview?.grantId) {
      state.ingestError = "Select files or a folder before starting ingestion.";
      return null;
    }
    initIngestProgressSync();
    state.ingestError = null;
    state.ingestLoading = true;
    try {
      const started = (await apiRequest("/api/v1/memory/ingest/start", {
        method: "POST",
        body: JSON.stringify({
          grantId: state.ingestPreview.grantId,
          agentId: options.agentId ?? null,
          visibilityScope: options.visibilityScope ?? "user_global",
          overrideSourceTombstone: Boolean(options.overrideSourceTombstone),
          externalProviderConsentConfirmed:
            options.externalProviderConsentConfirmed,
        }),
      })) as { batch: IngestionBatchDTO; documents: SourceDocumentDTO[] };

      state.activeIngestBatch = started.batch;
      state.activeIngestDocuments = started.documents || [];
      upsertBatchInList(started.batch);
      state.ingestPreview = null;

      if (isTerminalBatchStatus(started.batch.status)) {
        await Promise.all([loadIngestedSources(), loadObservatoryData()]);
      } else {
        stopIngestPoll();
        const trackedId = started.batch.id;
        ingestPollTimer = setInterval(() => {
          void refreshIngestBatch(trackedId);
        }, 1200);
      }
      return started;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to start ingestion batch";
      return null;
    } finally {
      state.ingestLoading = false;
    }
  }

  async function refreshIngestBatch(batchId: string): Promise<void> {
    try {
      const detail = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}`,
      )) as { batch: IngestionBatchDTO; documents: SourceDocumentDTO[] };
      if (!detail?.batch) return;
      state.activeIngestDocuments = detail.documents || [];
      upsertBatchInList(detail.batch);
      if (isTerminalBatchStatus(detail.batch.status)) {
        stopIngestPoll();
        await Promise.all([loadIngestedSources(), loadObservatoryData()]);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to refresh ingestion batch";
    }
  }

  async function pauseIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/pause`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        stopIngestPoll();
        upsertBatchInList(res.batch);
        await refreshIngestBatch(batchId);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to pause ingestion batch";
    }
  }

  async function resumeIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/resume`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        upsertBatchInList(res.batch);
        if (isTerminalBatchStatus(res.batch.status)) {
          await Promise.all([loadIngestedSources(), loadObservatoryData()]);
        } else {
          stopIngestPoll();
          const trackedId = res.batch.id;
          ingestPollTimer = setInterval(() => {
            void refreshIngestBatch(trackedId);
          }, 1200);
        }
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to resume ingestion batch";
    }
  }

  async function cancelIngestBatch(batchId: string): Promise<void> {
    state.ingestError = null;
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches/${encodeURIComponent(batchId)}/cancel`,
        {
          method: "POST",
          body: "{}",
        },
      )) as { batch: IngestionBatchDTO };
      if (res?.batch) {
        handleBatchUpdate(res.batch);
      }
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to cancel ingestion batch";
    }
  }

  async function loadIngestBatches(
    limit: number = 20,
  ): Promise<IngestionBatchDTO[]> {
    try {
      const res = (await apiRequest(
        `/api/v1/memory/ingest/batches?limit=${limit}`,
      )) as { batches?: IngestionBatchDTO[] };
      const batches = Array.isArray(res?.batches) ? res.batches : [];
      state.ingestBatches = batches;
      return batches;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to load ingestion batches";
      return [];
    }
  }

  async function loadIngestedSources(
    includeForgotten: boolean = false,
  ): Promise<SourceDocumentDTO[]> {
    try {
      const res = (await apiRequest(
        `/api/v1/memory/sources?includeForgotten=${includeForgotten ? "true" : "false"}`,
      )) as { sources?: SourceDocumentDTO[] };
      const sources = Array.isArray(res?.sources) ? res.sources : [];
      state.ingestedSources = sources;
      return sources;
    } catch (err: any) {
      state.ingestError = err?.message || "Failed to load memory sources";
      return [];
    }
  }

  async function forgetIngestedSource(
    documentId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean = false,
  ): Promise<ForgetSourceResponseDTO | null> {
    state.ingestError = null;
    const prevSources = [...state.ingestedSources];
    try {
      const res = (await apiRequest(
        `/api/v1/memory/sources/${encodeURIComponent(documentId)}/forget`,
        {
          method: "POST",
          body: JSON.stringify({ mode, confirmIrreversible }),
        },
      )) as ForgetSourceResponseDTO;
      await Promise.all([loadIngestedSources(), loadObservatoryData()]);
      return res;
    } catch (err: any) {
      state.ingestedSources = prevSources;
      state.ingestError = err?.message || "Failed to forget source document";
      throw err;
    }
  }

  function toggleSidebar(collapsed?: boolean) {
    const next =
      typeof collapsed === "boolean" ? collapsed : !state.sidebarCollapsed;
    state.sidebarCollapsed = next;
    if (
      !isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.setMenubarCollapsed === "function"
    ) {
      window.desktopAPI.workspace.setMenubarCollapsed(next).catch(() => {});
    }
  }

  function toggleMenubar(visible?: boolean) {
    const next = typeof visible === "boolean" ? visible : !state.menubarVisible;
    state.menubarVisible = next;
    if (
      !isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.toggleMenubar === "function"
    ) {
      window.desktopAPI.workspace.toggleMenubar(next).catch(() => {});
    }
  }

  function togglePanel(visible?: boolean) {
    const next = typeof visible === "boolean" ? visible : !state.panelVisible;
    state.panelVisible = next;
    if (
      !isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.togglePanel === "function"
    ) {
      window.desktopAPI.workspace.togglePanel(next).catch(() => {});
    }
  }

  function setMenubarDock(dock: MenubarDockPosition) {
    state.menubarDock = dock;
    if (
      !isApplyingRemoteWorkspaceState &&
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.setMenubarDock === "function"
    ) {
      window.desktopAPI.workspace.setMenubarDock(dock).catch(() => {});
    }
  }

  function dragMenubar(input: MenubarDragInput) {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.dragMenubar === "function"
    ) {
      window.desktopAPI.workspace
        .dragMenubar(input)
        .then((next) => {
          if (next?.menubarDock) {
            state.menubarDock = next.menubarDock;
          }
        })
        .catch(() => {});
    }
  }

  function resetWorkspaceLayout() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.resetLayout === "function"
    ) {
      window.desktopAPI.workspace.resetLayout().catch(() => {});
    } else {
      state.menubarVisible = true;
      state.panelVisible = true;
      state.sidebarCollapsed = false;
      state.menubarDock = "floating";
    }
  }

  function minimizeCurrentWindow() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.minimizeWindow === "function"
    ) {
      window.desktopAPI.workspace.minimizeWindow().catch(() => {});
    }
  }

  function toggleMaximizeCurrentWindow() {
    if (
      typeof window !== "undefined" &&
      typeof window.desktopAPI?.workspace?.toggleMaximizeWindow === "function"
    ) {
      window.desktopAPI.workspace.toggleMaximizeWindow().catch(() => {});
    }
  }

  return {
    state,
    platform,
    hasBridgeError,
    resolvedTheme,
    setTab,
    initWorkspaceSync,
    toggleSidebar,
    toggleMenubar,
    togglePanel,
    setMenubarDock,
    dragMenubar,
    resetWorkspaceLayout,
    minimizeCurrentWindow,
    toggleMaximizeCurrentWindow,
    initTheme,
    updateSettings,
    toggleTheme,
    loadDiagnostics,
    executePing,
    initAuth,
    login,
    register,
    logout,
    logoutAll,
    fetchProfile,
    updateProfile,
    changeEmail,
    updatePhoneNumber,
    issueRecoveryKey,
    revokeRecoveryKey,
    fetchSecurityEvents,
    changePassword,
    deleteAccount,
    fetchSessions,
    revokeSession,
    forgotPassword,
    resetPassword,
    recoverWithKey,
    fetchSecrets,
    saveSecret,
    deleteSecret,
    // Stage exports
    initStageSync,
    showStage,
    hideStage,
    toggleStage,
    setStageClickThrough,
    setStageAlwaysOnTop,
    setStageAnimationPaused,
    getStageBounds,
    setStageBounds,
    updateAvatarConfig,
    selectVrmFile,
    loadSampleVrm,
    checkGuestPreviewAvailable,
    enterGuestPreview,
    exitGuestPreview,
    // Companion & Chat exports
    fetchCompanionData,
    activeConversationAgent,
    toggleConversationSidebar,
    createConversation,
    startConversationWithAgent,
    selectConversation,
    renameConversation,
    togglePinConversation,
    deleteConversation,
    addChatAttachment,
    removeChatAttachment,
    clearChatAttachments,
    attachWebsiteUrl,
    sendChatMessage,
    cancelChatGeneration,
    confirmToolExecution,
    dismissToolConfirmation,
    clearChatMessages,
    createCodePreview,
    deleteCodePreview,
    getCodeSession,
    touchCodeSession,
    deleteCodeSession,
    executeCodeSnippet,
    setChatModel,
    setFocusedAgent,
    createAgent,
    updateAgent,
    deleteAgent,
    archiveAgent,
    cloneAgent,
    setActiveAgent,
    assignToolToAgent,
    updateAgentToolBinding,
    unassignToolFromAgent,
    assignSolarisToolToAgent,
    updateAgentSolarisToolBinding,
    unassignSolarisToolFromAgent,
    executeSolarisToolForAgent,
    assignSkillToAgent,
    updateAgentSkillBinding,
    unassignSkillFromAgent,
    fetchEffectiveAgentConfig,
    fetchAgentAuditEvents,
    listAgentConfigVersions,
    saveAgentConfigVersion,
    restoreAgentConfigVersion,
    fetchAgentTemplates,
    createAgentTemplate,
    deleteAgentTemplate,
    addSkill,
    updateSkill,
    deleteSkill,
    fetchPluginSkillsCatalog,
    importSkillsBatch,
    addRule,
    updateRule,
    deleteRule,
    toggleTool,
    updateTool,
    executeTool,
    testConnection,
    fetchModelManagerState,
    fetchModelUsageDashboard,
    fetchLocalResourceTelemetry,
    updateResourceSaverConfig,
    fetchContextManagementConfig,
    saveContextManagementConfig,
    deleteContextManagementOverride,
    unloadLocalModelsNow,
    deactivateLocalModel,
    evaluateHardware,
    getModelParameters,
    saveModelConfig,
    resetModelConfig,
    updateModelManagerPreferences,
    downloadLocalModel,
    lookupHuggingFaceModel,
    downloadHuggingFaceModel,
    cancelLocalModelDownload,
    deleteLocalModel,
    fetchMemoryOverview,
    updateGlobalMemoryPolicy,
    updateAgentMemoryPolicy,
    fetchMemoryTopics,
    fetchClaimDetail,
    fetchLearningLog,
    fetchObservatoryGraph,
    updateMemoryGraphPreferences,
    fetchMemoryTrash,
    loadObservatoryData,
    submitClaimFeedback,
    updateClaimVisibility,
    forgetClaim,
    restoreSoftForgottenClaim,
    forgetAllClaims,
    exportVerifiedMemory,
    restoreVerifiedMemory,
    initIngestProgressSync,
    clearIngestPreview,
    pickAndPreviewIngest,
    startIngestBatch,
    refreshIngestBatch,
    pauseIngestBatch,
    resumeIngestBatch,
    cancelIngestBatch,
    loadIngestBatches,
    loadIngestedSources,
    forgetIngestedSource,
    fetchVisionModels,
    downloadVisionModel,
    cancelVisionDownload,
    deleteVisionModel,
    importCustomVisionModel,
    saveVisionModelConfig,
    resetVisionModelConfig,
    loadVisionModelRuntime,
    unloadVisionModelRuntime,
    inferVisionFrame,
    fetchVisionDashboard,
    resetVisionEvaluation,
  };
}
