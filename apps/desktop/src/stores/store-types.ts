import type {
  AgentProfile,
  AIProviderId,
  AppSettings,
  AvatarConfig,
  ChatAttachment,
  ChatMessage,
  ConversationSummary,
  DiagnosticsInfo,
  HardwareEvaluationReport,
  IngestionBatchDTO,
  IngestionPreviewResponseDTO,
  ClaimDetailResponseDTO,
  LearningLogResponseDTO,
  LocalModelItem,
  MemoryClaimDTO,
  MemoryGraphPreferencesDTO,
  MemoryGraphViewResponseDTO,
  MemoryOverviewResponseDTO,
  MenubarDockPosition,
  ModelConfigEntry,
  ModelConnection,
  ModelManagerPreferences,
  ProviderSecretItem,
  RuleItem,
  SecurityAuditEventItem,
  SkillItem,
  SourceDocumentDTO,
  StageStatus,
  ToolConfirmationPending,
  ToolItem,
  TopicWithClaimsDTO,
  UserProfile,
  UserSession,
  WorkspaceWindowMode,
  WorkspaceWindowState,
} from "@vrm/platform-contracts";

export type NavigationTab =
  | "chat"
  | "agents"
  | "skills"
  | "rules"
  | "tools"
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
  skills: SkillItem[];
  rules: RuleItem[];
  tools: ToolItem[];
  modelConnections: ModelConnection[];
  modelConfigs: ModelConfigEntry[];
  modelPreferences: ModelManagerPreferences;
  localModels: LocalModelItem[];
  hardwareReport: HardwareEvaluationReport | null;
  modelManagerLoading: boolean;
  modelManagerError: string | null;
  lastFallbackNotice: string | null;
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

export interface StoreActionContext {
  state: AppState;
  apiRequest: (path: string, options?: RequestInit) => Promise<any>;
  resolveApiBaseUrl: () => Promise<string>;
  pushWorkspaceStateToMain: (partial: Partial<WorkspaceWindowState>) => void;
  setTab: (tab: NavigationTab) => void;
  fetchCompanionData: () => Promise<void>;
  fetchSecrets: () => Promise<void>;
  fetchSecurityEvents: () => Promise<void>;
  fetchProfile: () => Promise<void>;
  fetchModelManagerState: (refreshHardware?: boolean) => Promise<any>;
  fetchMemoryOverview: () => Promise<MemoryOverviewResponseDTO | null>;
  loadObservatoryData: (filters?: {
    query?: string;
    trustState?: any;
    visibilityScope?: any;
  }) => Promise<void>;
  showStage: () => Promise<void>;
  loadSampleVrm: () => Promise<{
    success: boolean;
    filePath?: string;
    error?: string;
  }>;
  checkGuestPreviewAvailable: () => Promise<boolean>;
  updateAgent: (
    agentId: string,
    partial: Partial<AgentProfile>,
  ) => Promise<void>;
}

export type SetChatModelFn = (
  model: string,
  provider?: AIProviderId,
) => Promise<void>;
