export type PlatformType = "web" | "electron";

export type EnvironmentType = "development" | "production" | "test";

export interface PlatformCapabilities {
  desktopIntegration: boolean;
  fileSystemAccess: boolean;
  nativeMenus: boolean;
}

export interface OperatingSystemInfo {
  platform: string;
  arch: string;
  release: string;
}

export interface ElectronProcessMemoryMetric {
  type: string;
  pid: number;
  workingSetMb: number;
  cpuPercent: number;
}

export interface DiagnosticsInfo {
  platform: PlatformType;
  appVersion: string;
  environment: EnvironmentType;
  timestamp: string;
  capabilities: PlatformCapabilities;
  os?: OperatingSystemInfo;
  guestPreviewEnabled?: boolean;
  chromiumCacheBytes?: number;
  processMetrics?: ElectronProcessMemoryMetric[];
  totalWorkingSetMb?: number;
}

export interface AppSettings {
  theme: "dark" | "light" | "system";
  telemetryEnabled: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
}

export interface UserProfile {
  id: string;
  email: string;
  status: "active" | "suspended" | "deactivated";
  emailVerified: boolean;
  emailStatusNotice: string;
  // Role 1 — Personal Profile (non-sensitive identity & preferences)
  displayName: string;
  nickname?: string | null;
  avatarUrl: string | null;
  dateOfBirth?: string | null;
  pronouns?: string | null;
  bio?: string | null;
  location?: string | null;
  website?: string | null;
  locale: string;
  timezone: string;
  // Role 2 — Account Security & Credentials metadata (non-secret indicators)
  phoneNumber?: string | null;
  hasRecoveryKey?: boolean;
  recoveryKeyHint?: string | null;
  passwordChangedAt?: string | null;
  emailUpdatedAt?: string | null;
  phoneUpdatedAt?: string | null;
  createdAt: string;
}

export interface UpdatePersonalProfileRequest {
  displayName?: string;
  nickname?: string | null;
  avatarUrl?: string | null;
  dateOfBirth?: string | null;
  pronouns?: string | null;
  bio?: string | null;
  location?: string | null;
  website?: string | null;
  locale?: string;
  timezone?: string;
}

export interface SecurityAuditEventItem {
  id: string;
  eventType: string;
  status: string;
  ipSubnet: string;
  summary: string;
  createdAt: string;
}

export interface RecoveryKeyIssueResponse {
  recoveryKey: string;
  recoveryKeyHint: string;
  issuedAt: string;
}

export interface UserSession {
  id: string;
  clientType: "web" | "desktop";
  deviceName: string;
  ipSubnet: string;
  isCurrent: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface ProviderSecretItem {
  provider: "gemini" | "openai" | "anthropic";
  keyHint: string;
  createdAt: string;
  updatedAt: string;
}

export type AvatarOrientationMode = "auto" | "0deg" | "180deg";

export interface AvatarConfig {
  avatarPath: string | null;
  avatarName: string;
  scale: number;
  stageWidth: number;
  stageHeight: number;
  stageX?: number;
  stageY?: number;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  animationPaused: boolean;
  showStageOnStartup: boolean;
  currentAnimation: string;
  lookAtEnabled?: boolean;
  lookAtMode?: "head_and_eyes" | "eyes_only" | "disabled";
  lookAtIntensity?: number;
  rotationY?: number;
  orientationMode?: AvatarOrientationMode;
  autoBlinkEnabled?: boolean;
  customBlinkExpression?: string;
}

export type BlinkMode =
  | "blink"
  | "bilateral"
  | "blinkLeftOnly"
  | "blinkRightOnly"
  | "custom"
  | "unsupported";

export const BlinkState = {
  Open: "Open",
  Closing: "Closing",
  Closed: "Closed",
  Opening: "Opening",
} as const;
export type BlinkState = (typeof BlinkState)[keyof typeof BlinkState];

export interface BlinkDiagnostic {
  mode: BlinkMode;
  targetExpressions: string[];
  availableExpressions: string[];
  supported: boolean;
  state: BlinkState;
  currentWeight: number;
  autoBlinkEnabled: boolean;
  isPaused: boolean;
  isTestBlinkActive: boolean;
  totalBlinks: number;
}

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WorkspaceBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

export interface MenubarBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export type WorkspaceWindowMode = "combined" | "panel" | "menubar";

export type GlassBackdropMode = "native-blur" | "frosted-fallback";

export type MenubarDockPosition =
  | "floating"
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right";

export interface MenubarDragInput {
  cursorX: number;
  cursorY: number;
  grabOffsetX: number;
  grabOffsetY: number;
}

export interface WorkspaceWindowState {
  menubarVisible: boolean;
  panelVisible: boolean;
  menubarCollapsed: boolean;
  menubarDock?: MenubarDockPosition;
  currentTab: string;
  theme: "light" | "dark" | "system";
  glassBackdropMode?: GlassBackdropMode;
  isAuthenticated: boolean;
  isGuest: boolean;
  user: UserProfile | null;
}

export interface GazeData {
  screenX: number;
  screenY: number;
  relX: number;
  relY: number;
  stageX: number;
  stageY: number;
  stageWidth: number;
  stageHeight: number;
  normalizedX: number;
  normalizedY: number;
  isInsideStage: boolean;
  timestamp: number;
}

export interface StageStatus {
  stageVisible: boolean;
  stageReady: boolean;
  avatarLoaded: boolean;
  currentAvatarName: string | null;
  vrmVersion?: string | null;
  orientationMode?: AvatarOrientationMode;
  isFallbackActive?: boolean;
  loading: boolean;
  error: string | null;
  animationPaused: boolean;
  clickThrough: boolean;
  alwaysOnTop: boolean;
  blinkDiagnostic?: BlinkDiagnostic;
}

export interface AgentGalaxyLayoutMetadata {
  spectralType?: "O" | "B" | "A" | "F" | "G" | "K" | "M";
  layoutType?: string;
  seed?: number;
  armIndex?: number;
  slotOffset?: number;
}

export interface AgentToolBinding {
  id: string;
  agentId: string;
  toolId: string;
  enabled: boolean;
  priority: number;
  confirmationPolicy: "inherit" | "always";
  createdAt: string;
  updatedAt: string;
}

export interface AgentSkillBinding {
  id: string;
  agentId: string;
  skillId: string;
  enabled: boolean;
  priority: number;
  position: number;
  instructionOverride?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  role?: string;
  description: string;
  personality: string;
  conversationalStyle: string;
  systemInstructions: string;
  preferredModel: string;
  preferredProvider: AIProviderId;
  associatedSkillIds: string[];
  associatedRuleIds: string[];
  associatedToolIds: string[];
  skillBindings?: AgentSkillBinding[];
  toolBindings?: AgentToolBinding[];
  behaviorPreferences: {
    proactiveEngagement: boolean;
    memoryRetention: boolean;
    expressiveness: "subtle" | "standard" | "expressive";
  };
  status?: "active" | "archived";
  isActive?: boolean;
  galaxyLayout?: AgentGalaxyLayoutMetadata;
  createdAt?: string;
  updatedAt?: string;
  archivedAt?: string | null;
}

export type SkillSourceType =
  "user" | "builtin" | "imported" | "template" | "plugin";

export interface SkillItem {
  id: string;
  name: string;
  description: string;
  category: string;
  content: string;
  enabled: boolean;
  source?: SkillSourceType;
  version?: string;
  pluginId?: string;
  pluginName?: string;
  sourcePath?: string;
  globalLibraryStatus?: "active" | "archived";
  createdAt?: string;
  updatedAt?: string;
}

export interface PluginSkillEntryDTO {
  pluginId: string;
  pluginName: string;
  skillKey: string;
  name: string;
  description: string;
  category: string;
  content: string;
  version: string;
  sourcePath: string;
  alreadyImportedSkillId?: string;
}

export interface DiscoveredPluginDTO {
  pluginId: string;
  name: string;
  version: string;
  description: string;
  sourceKind: "workspace" | "plugin-folder";
  skillCount: number;
  skills: PluginSkillEntryDTO[];
}

export interface SkillBatchImportItemInput {
  name: string;
  description?: string;
  category?: string;
  content: string;
  source?: SkillSourceType;
  version?: string;
  pluginId?: string;
  pluginName?: string;
  sourcePath?: string;
  enabledForAgent?: boolean;
}

export interface SkillBatchImportResultDTO {
  skills: SkillItem[];
  bindings: AgentSkillBinding[];
  agent?: AgentProfile;
  createdCount: number;
  updatedCount: number;
  boundCount: number;
}

export interface RuleItem {
  id: string;
  name: string;
  content: string;
  scope: "global" | "agent";
  applicableAgentId?: string;
  priority: number;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type ToolExecutionSource =
  "f08-companion" | "f13-solaris" | "plugin-mcp" | "metadata-only";

export type ToolRuntimeStatus =
  "ready" | "needs-config" | "disabled" | "not_executable" | "restricted";

export interface ToolItem {
  id: string;
  name: string;
  description: string;
  category: string;
  permissionLevel: "read-only" | "user-action" | "system";
  requiresConfirmation: boolean;
  enabled: boolean;
  status: ToolRuntimeStatus;
  executionSource?: ToolExecutionSource;
  handlerAvailable?: boolean;
  sourceType?: "builtin" | "user-custom" | "solaris-catalog" | "plugin";
  parameters?: Record<string, ToolParameterSchema>;
  createdAt?: string;
  updatedAt?: string;
}
export interface ToolParameterSchema {
  type: "string" | "number" | "boolean" | "object" | "array";
  description: string;
  required?: boolean;
  enum?: (string | number)[];
  default?: unknown;
  items?: ToolParameterSchema;
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  category:
    | "Presentation"
    | "Context"
    | "System"
    | "Filesystem"
    | "Memory & Knowledge"
    | "General";
  permissionLevel: "read-only" | "user-action" | "system";
  requiresConfirmation: boolean;
  executionSource?: ToolExecutionSource;
  parameters: Record<string, ToolParameterSchema>;
}

export type ToolErrorCode =
  | "unknown_tool"
  | "tool_disabled"
  | "tool_not_bound"
  | "not_executable"
  | "agent_inactive"
  | "agent_not_found"
  | "permission_denied"
  | "confirmation_required"
  | "invalid_arguments"
  | "execution_timeout"
  | "execution_failed";

export interface ToolExecutionRequest {
  toolId: string;
  agentId?: string;
  conversationId?: string;
  args?: Record<string, unknown>;
  confirmed?: boolean;
  idempotencyKey?: string;
  forceRefresh?: boolean;
  resourceVersion?: string;
}

export interface ToolExecutionResponse {
  success: boolean;
  toolId: string;
  result?: unknown;
  error?: {
    code: ToolErrorCode;
    message: string;
  };
  executionTimeMs: number;
}

export interface IneligibleBoundTool {
  tool: ToolItem;
  binding: AgentToolBinding;
  reasonCode:
    | "binding_disabled"
    | "tool_disabled"
    | "not_executable"
    | "needs_config"
    | "restricted";
  reason: string;
}

export interface EffectiveAgentConfiguration {
  agent: AgentProfile;
  provider: AIProviderId;
  model: string;
  providerReady: boolean;
  providerStatusMessage?: string;
  activeSkills: SkillItem[];
  inactiveBoundSkills: Array<{
    skill: SkillItem;
    binding: AgentSkillBinding;
    reason: string;
  }>;
  effectiveRules: RuleItem[];
  allowedTools: ToolDefinition[];
  boundExecutableTools: Array<{
    tool: ToolItem;
    binding: AgentToolBinding;
    definition: ToolDefinition;
  }>;
  ineligibleTools: IneligibleBoundTool[];
  memoryPolicy: {
    memoryContextEnabled: boolean;
    memoryLearningEnabled: boolean;
    retentionPreference: boolean;
  };
  systemPromptPreview: string;
  configurationVersion: string;
  validationErrors: string[];
  warnings: string[];
  computedAt: string;
}

export interface AgentConfigVersion {
  id: string;
  agentId: string;
  versionNumber: number;
  label: string;
  snapshotJson: string;
  createdBy: string;
  createdAt: string;
}

export interface AgentTemplate {
  id: string;
  name: string;
  role: string;
  description: string;
  personality: string;
  conversationalStyle: string;
  systemInstructions: string;
  preferredProvider: AIProviderId;
  preferredModel: string;
  behaviorPreferences: AgentProfile["behaviorPreferences"];
  skillIds: string[];
  toolIds: string[];
  ruleIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AgentAuditEvent {
  id: string;
  userId: string | null;
  agentId?: string | null;
  eventType: string;
  status: "success" | "failure" | "warning";
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ModelConnection {
  provider: AIProviderId;
  displayName: string;
  status: "not_configured" | "configured" | "authenticated" | "ready" | "error";
  selectedModel: string;
  availableModels: string[];
  errorMessage?: string;
}

export interface ModelParameters {
  temperature: number;
  maxTokens: number;
  topP: number;
  topK?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  repeatPenalty?: number;
  contextLength?: number;
}

export interface ModelConfigEntry {
  provider: AIProviderId;
  modelId: string;
  displayName?: string;
  parameters: ModelParameters;
  isDefault?: boolean;
  updatedAt: string;
}

export type ResourceSaverProfile = "off" | "balanced" | "aggressive";

export interface ResourceSaverConfig {
  enabled: boolean;
  profile: ResourceSaverProfile;
  maxHistoryTurns: number;
  maxOutputTokensCap: number;
  maxContextLengthCap: number;
  maxMemoryItems: number;
  localIdleUnloadSeconds: number;
  maxLocalThreads: number;
  compactAttachments: boolean;
}

export interface ModelManagerPreferences {
  autoFallbackToLocal: boolean;
  preferredFallbackModelId: string | null;
  resourceSaver: ResourceSaverConfig;
}

export type LocalModelId =
  "qwen3-0.6b" | "qwen3-0.6b-base" | "qwen3-1.7b" | "qwen3-4b-instruct-2507";

export type LocalModelStatus =
  | "not_downloaded"
  | "downloading"
  | "verifying"
  | "ready"
  | "error"
  | "cancelled";

export type HardwareAccelerator = "cuda" | "metal" | "vulkan" | "cpu";

export type HardwareTier = "insufficient" | "entry" | "standard" | "high";

export interface HardwareCheckItem {
  metric: "ram" | "free_ram" | "disk" | "cpu" | "arch";
  label: string;
  passed: boolean;
  required: string;
  actual: string;
  message: string;
}

export interface LocalModelEligibility {
  modelId: LocalModelId;
  eligible: boolean;
  tier: "recommended" | "compatible" | "incompatible";
  estimatedTokensPerSec: number;
  checks: HardwareCheckItem[];
  blockingReasons: string[];
  warnings: string[];
}

export interface HardwareEvaluationReport {
  evaluatedAt: string;
  cpu: {
    model: string;
    logicalCores: number;
    physicalCores: number;
    arch: string;
    speedMhz: number;
  };
  memory: {
    totalGb: number;
    freeGb: number;
    availableGb: number;
  };
  storage: {
    targetDir: string;
    freeGb: number;
    totalGb: number;
  };
  gpu: {
    detected: boolean;
    name: string;
    vramGb: number;
    backend: HardwareAccelerator;
    driverVersion?: string;
  };
  accelerator: HardwareAccelerator;
  overallTier: HardwareTier;
  modelEligibility: Record<string, LocalModelEligibility>;
}

export type LocalModelWeightFormat = "gguf" | "safetensors";

export interface HuggingFaceGgufFile {
  filename: string;
  sizeBytes: number | null;
  quantization: string;
  format?: LocalModelWeightFormat;
  shardCount?: number;
  shardFiles?: string[];
  configFiles?: string[];
}

export type HuggingFaceModelFile = HuggingFaceGgufFile;

export interface HuggingFaceLookupResult {
  repoId: string;
  files: HuggingFaceGgufFile[];
}

export interface LocalModelItem {
  id: LocalModelId | string;
  provider: "local";
  displayName: string;
  family: "qwen3" | "huggingface" | string;
  parameterSize: "0.6B" | "1.7B" | "4B" | string;
  quantization: string;
  weightFormat?: LocalModelWeightFormat;
  fileName: string;
  downloadUrl: string;
  source?: "builtin" | "huggingface";
  repoId?: string;
  sizeBytes: number;
  downloadedBytes: number;
  percent: number;
  speedBps?: number;
  etaSeconds?: number;
  localPath: string | null;
  status: LocalModelStatus;
  errorMessage?: string;
  installedAt?: string;
  updatedAt: string;
  requirements: {
    minRamGb: number;
    recommendedRamGb: number;
    minFreeRamGb: number;
    minDiskGb: number;
    minCpuCores: number;
    recommendedVramGb: number;
  };
  defaultParameters: ModelParameters;
  eligibility: LocalModelEligibility;
}

export interface ModelManagerSnapshot {
  connections: ModelConnection[];
  modelConfigs: ModelConfigEntry[];
  preferences: ModelManagerPreferences;
  localModels: LocalModelItem[];
  hardwareReport: HardwareEvaluationReport;
}

export interface LoadedLocalModelInfo {
  key: string;
  modelPath: string;
  contextLength: number;
  idleSeconds: number;
}

export interface LocalGpuLiveStats {
  detected: boolean;
  name: string;
  backend: HardwareAccelerator;
  vramTotalMb: number;
  vramUsedMb: number | null;
  utilizationPct: number | null;
  temperatureC: number | null;
}

export interface LocalResourceTelemetrySnapshot {
  timestamp: string;
  ram: {
    totalMb: number;
    usedMb: number;
    availableMb: number;
    usedPct: number;
    controlPlaneRssMb: number;
    sidecarRssMb: number;
  };
  gpu: LocalGpuLiveStats;
  storage: {
    targetDir: string;
    totalGb: number;
    freeGb: number;
    usedGb: number;
    usedPct: number;
    modelsBytes: number;
    readyModelsCount: number;
    totalModelsCount: number;
  };
  runtime: {
    gateway: string;
    sidecarStatus: string;
    cpuPercent: number;
    activeRequests: number;
    loadedLocalModels: LoadedLocalModelInfo[];
    localCapabilities?: {
      ggufReady: boolean;
      safetensorsReady: boolean;
    };
  };
}

export type UsageTimeWindow = "1h" | "24h" | "7d" | "30d";

export type ModelUsageStatus =
  "success" | "fallback" | "rate_limited" | "error";

export interface ModelUsageRecord {
  id: string;
  provider: AIProviderId;
  modelId: string;
  conversationId?: string;
  requestId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  status: ModelUsageStatus;
  fallbackFromProvider?: AIProviderId;
  fallbackFromModel?: string;
  errorCode?: string;
  resourceSaverMode?: ResourceSaverProfile;
  savedTokensEst?: number;
  createdAt: string;
}

export interface ResourceSaverMetrics {
  enabled: boolean;
  profile: ResourceSaverProfile;
  totalTokensSaved: number;
  turnsTrimmedCount: number;
  requestsOptimized: number;
  localModelsUnloaded: number;
  estimatedRamSavedMb: number;
}

export interface UsageTimeBucket {
  bucketStart: string;
  label: string;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  requestCount: number;
  byProvider: Record<string, number>;
}

export interface UsageBreakdownItem {
  key: string;
  provider: AIProviderId;
  modelId?: string;
  displayName: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  requestCount: number;
  avgTokensPerRequest: number;
  lastRequestAt: string | null;
  sharePct: number;
}

export interface ModelUsageSummary {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  totalRequests: number;
  avgTokensPerRequest: number;
  avgLatencyMs: number;
  fallbackCount: number;
  rateLimitCount: number;
  errorCount: number;
}

export interface ModelUsageDashboardSnapshot {
  window: UsageTimeWindow;
  generatedAt: string;
  summary: ModelUsageSummary;
  timeSeries: UsageTimeBucket[];
  providerShare: UsageBreakdownItem[];
  modelBreakdown: UsageBreakdownItem[];
  recentRequests: ModelUsageRecord[];
  resourceSaver: ResourceSaverMetrics;
}

export interface MemoryItem {
  id: string;
  category: "preference" | "fact" | "habit" | "interaction";
  content: string;
  createdAt: string;
  lastRecalledAt?: string;
  confidence: number;
  agentId?: string;
}

export type ChatAttachmentKind = "text" | "image" | "audio" | "url";

export interface ChatAttachment {
  id: string;
  kind: ChatAttachmentKind;
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  textContent?: string;
  dataBase64?: string;
  url?: string;
  excerpt?: string;
}

export interface ConversationSummary {
  id: string;
  agentId?: string;
  title: string;
  isPinned: boolean;
  titleCustomized: boolean;
  messageCount: number;
  lastMessagePreview?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  agentId?: string;
  conversationId?: string;
  status?: "sending" | "streaming" | "complete" | "error";
  attachments?: ChatAttachment[];
  toolExecutions?: ToolExecutionSummary[];
}

export type CodePreviewLanguage = "html" | "htm" | "svg" | "javascript" | "js";

export type CodeExecutionMode = "run" | "compile";

export type CodePackageSource = "pypi" | "cdn" | "local" | "stdlib";

export type CodePackageStatus =
  "ready" | "cached" | "installed" | "failed" | "skipped";

export interface CodePackageInfo {
  name: string;
  source: CodePackageSource;
  status: CodePackageStatus;
  version?: string;
  sizeBytes?: number;
  detail?: string;
}

export interface CodeCompileSessionDTO {
  sessionId: string;
  scopeKey?: string;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  idleTtlMs: number;
  pythonPackages: string[];
  webAssetCount: number;
  diskBytes: number;
  activeRuns: number;
}

export interface CodeCompileSessionCreateRequest {
  sessionId?: string;
  scopeKey?: string;
}

export interface CodePreviewCreateRequest {
  language: CodePreviewLanguage;
  code: string;
  sessionId?: string;
  scopeKey?: string;
  autoResolvePackages?: boolean;
}

export type CodeMissingLocalImportKind =
  "script" | "stylesheet" | "module" | "asset" | "style-asset";

export interface CodeMissingLocalImport {
  specifier: string;
  kind: CodeMissingLocalImportKind;
  suggestion: string;
}

export interface CodePreviewCreateResponse {
  previewId: string;
  previewPath: string;
  expiresAt: string;
  sessionId: string;
  sessionExpiresAt: string;
  resolvedPackages: CodePackageInfo[];
  missingLocalFiles?: CodeMissingLocalImport[];
  warnings?: string[];
}

export interface CodeExecutionRequest {
  language: "python";
  code: string;
  mode?: CodeExecutionMode;
  timeoutMs?: number;
  sessionId?: string;
  scopeKey?: string;
  packages?: string[];
  autoInstallPackages?: boolean;
}

export interface CodeExecutionResult {
  ok: boolean;
  language: "python";
  mode: CodeExecutionMode;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  compileOk: boolean;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
  peakMemoryKb?: number;
  pythonVersion?: string;
  sessionId?: string;
  sessionExpiresAt?: string;
  detectedPackages?: string[];
  installedPackages?: CodePackageInfo[];
  missingPackages?: string[];
  installDurationMs?: number;
  installLog?: string;
  errorCode?: string;
  errorMessage?: string;
}

export const AI_RUNTIME_PROTOCOL_VERSION = "1.0" as const;

export type AIProviderId = "gemini" | "openai" | "anthropic" | "local";

export type AIRuntimeMessageType =
  | "handshake"
  | "handshake_ack"
  | "health_check"
  | "health_status"
  | "provider_test_request"
  | "provider_test_result"
  | "chat_request"
  | "chat_delta"
  | "chat_complete"
  | "tool_call_request"
  | "tool_call_result"
  | "memory_rank_request"
  | "memory_rank_result"
  | "memory_extract_request"
  | "memory_extract_result"
  | "memory_route_request"
  | "memory_route_result"
  | "memory_ingest_request"
  | "memory_ingest_result"
  | "vision_load_model"
  | "vision_load_result"
  | "vision_unload_model"
  | "vision_unload_result"
  | "vision_infer_frame"
  | "vision_infer_result"
  | "local_unload_model"
  | "local_unload_result"
  | "cancel_request"
  | "error"
  | "shutdown"
  | "shutdown_ack";

export interface AIRuntimeEnvelope<
  TType extends AIRuntimeMessageType = AIRuntimeMessageType,
  TPayload = Record<string, unknown>,
> {
  protocolVersion: typeof AI_RUNTIME_PROTOCOL_VERSION;
  type: TType;
  requestId: string;
  correlationId: string;
  timestamp: string;
  payload: TPayload;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cachedPromptTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

export interface StructuredToolCall {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Opaque Gemini thinking-model signature required when replaying functionCall parts in subsequent turns. */
  thoughtSignature?: string;
}

export interface ToolExecutionSummary {
  callId: string;
  toolId: string;
  toolName?: string;
  args?: Record<string, unknown>;
  success: boolean;
  result?: unknown;
  error?: {
    code: ToolErrorCode;
    message: string;
  };
}

export interface ToolConfirmationPending {
  callId: string;
  toolId: string;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
}

export interface ChatTurnDelta {
  sequence: number;
  kind: "text_delta" | "tool_status" | "usage_delta";
  text?: string;
  toolCallId?: string;
  toolName?: string;
  toolStatus?:
    | "requested"
    | "executing"
    | "confirmation_required"
    | "completed"
    | "failed";
  usage?: TokenUsage;
}

export type ChatFinishReason =
  | "stop"
  | "length"
  | "tool_confirmation_required"
  | "cancelled"
  | "max_tool_turns";

export interface AIRuntimeHealthStatus {
  status: "healthy" | "degraded" | "draining";
  uptimeSeconds: number;
  activeRequests: number;
  queuedRequests: number;
  maxConcurrentRequests: number;
  totalRequests?: number;
  failedRequests?: number;
  rssMb?: number;
  cpuPercent?: number;
  telemetryAvailable?: boolean;
  pythonVersion?: string;
  pid?: number;
  computeBackend?: string;
  interpreterSource?: "env" | "bundled" | "venv" | "system";
  capabilities?: string[];
  dependencies?: Record<string, unknown>;
  degradedReasons?: string[];
  visionStatus?: Record<string, unknown>;
  loadedLocalModels?: LoadedLocalModelInfo[];
  memoryMetrics?: import("./neural-memory.js").MemoryRuntimeMetrics;
}

export interface DesktopAuthResult {
  user: UserProfile;
  sessionToken?: string;
  csrfToken?: string;
}

export interface DesktopAuthAPI {
  login: (credentials: {
    email: string;
    password: string;
    deviceName?: string;
  }) => Promise<DesktopAuthResult>;
  register: (credentials: {
    email: string;
    password: string;
    displayName?: string;
    deviceName?: string;
  }) => Promise<DesktopAuthResult>;
  logout: () => Promise<void>;
  getStoredSession: () => Promise<DesktopAuthResult | null>;
}

export interface DesktopStageAPI {
  getStatus: () => Promise<StageStatus>;
  getConfig: () => Promise<AvatarConfig>;
  show: () => Promise<StageStatus>;
  hide: () => Promise<StageStatus>;
  toggle: () => Promise<StageStatus>;
  setClickThrough: (enabled: boolean) => Promise<StageStatus>;
  setAlwaysOnTop: (enabled: boolean) => Promise<StageStatus>;
  setAnimationPaused: (paused: boolean) => Promise<StageStatus>;
  updateConfig: (config: Partial<AvatarConfig>) => Promise<AvatarConfig>;
  selectVrmFile: () => Promise<{
    canceled: boolean;
    filePath?: string;
    fileName?: string;
  }>;
  loadVrmBuffer: (
    filePath?: string,
  ) => Promise<{ data: ArrayBuffer; name: string }>;
  loadDefaultVrm?: () => Promise<{ data: ArrayBuffer; name: string }>;
  ensureSampleVrm: () => Promise<{
    success: boolean;
    filePath: string;
    fileName: string;
    cached: boolean;
    error?: string;
  }>;
  triggerTestBlink?: () => Promise<{
    success: boolean;
    mode?: string;
    error?: string;
  }>;
  getBlinkDiagnostic?: () => Promise<BlinkDiagnostic | null>;
  getBounds?: () => Promise<WindowBounds>;
  setBounds?: (bounds: Partial<WindowBounds>) => Promise<WindowBounds>;
  setIgnoreMouseEvents?: (ignore: boolean, forward?: boolean) => Promise<void>;
  reportModelStatus?: (status: {
    avatarLoaded: boolean;
    currentAvatarName?: string;
    vrmVersion?: string;
    orientationMode?: AvatarOrientationMode;
  }) => Promise<void>;
  onTriggerTestBlink?: (callback: () => void) => () => void;
  onStatusChanged?: (callback: (status: StageStatus) => void) => () => void;
  onConfigChanged?: (callback: (config: AvatarConfig) => void) => () => void;
  onCursorMove?: (callback: (data: GazeData) => void) => () => void;
}

export interface DesktopWorkspaceAPI {
  show: (tab?: string) => Promise<void>;
  hide: () => Promise<void>;
  toggle: () => Promise<void>;
  syncTheme?: (theme: "light" | "dark") => Promise<void>;
  getState?: () => Promise<WorkspaceWindowState>;
  syncState?: (
    partial: Partial<WorkspaceWindowState>,
  ) => Promise<WorkspaceWindowState>;
  showMenubar?: () => Promise<WorkspaceWindowState>;
  hideMenubar?: () => Promise<WorkspaceWindowState>;
  toggleMenubar?: (visible?: boolean) => Promise<WorkspaceWindowState>;
  setMenubarCollapsed?: (collapsed: boolean) => Promise<WorkspaceWindowState>;
  setMenubarDock?: (dock: MenubarDockPosition) => Promise<WorkspaceWindowState>;
  dragMenubar?: (input: MenubarDragInput) => Promise<WorkspaceWindowState>;
  showPanel?: (tab?: string) => Promise<WorkspaceWindowState>;
  hidePanel?: () => Promise<WorkspaceWindowState>;
  togglePanel?: (visible?: boolean) => Promise<WorkspaceWindowState>;
  navigateTab?: (tab: string) => Promise<WorkspaceWindowState>;
  resetLayout?: () => Promise<WorkspaceWindowState>;
  minimizeWindow?: () => Promise<void>;
  toggleMaximizeWindow?: () => Promise<void>;
  getWindowBounds?: () => Promise<WindowBounds>;
  setWindowBounds?: (bounds: Partial<WindowBounds>) => Promise<WindowBounds>;
  onStateChanged?: (
    callback: (state: WorkspaceWindowState) => void,
  ) => () => void;
}

export interface DesktopMemoryAPI {
  pickIngestFiles: () => Promise<
    import("./autonomous-memory.js").IngestSelectionGrantDTO
  >;
  pickIngestDirectory: () => Promise<
    import("./autonomous-memory.js").IngestSelectionGrantDTO
  >;
  onIngestionProgress?: (
    callback: (
      progress: import("./autonomous-memory.js").IngestionBatchDTO,
    ) => void,
  ) => () => void;
}

export interface DesktopAPI {
  getAppVersion: () => Promise<string>;
  getDiagnostics: () => Promise<DiagnosticsInfo>;
  ping: () => Promise<string>;
  getApiBaseUrl?: () => Promise<string>;
  isGuestPreviewAvailable?: () => Promise<boolean>;
  auth?: DesktopAuthAPI;
  stage?: DesktopStageAPI;
  workspace?: DesktopWorkspaceAPI;
  memory?: DesktopMemoryAPI;
  vision?: import("./agent-vision.js").DesktopVisionAPI;
  toolLibrary?: import("./solaris.js").DesktopToolLibraryAPI;
}

export const IPC_CHANNELS = {
  GET_VERSION: "app:get-version",
  GET_DIAGNOSTICS: "app:get-diagnostics",
  PING: "app:ping",
  GET_API_BASE_URL: "app:get-api-base-url",
  GUEST_PREVIEW_AVAILABLE: "app:guest-preview-available",
  AUTH_LOGIN: "app:auth-login",
  AUTH_REGISTER: "app:auth-register",
  AUTH_LOGOUT: "app:auth-logout",
  AUTH_GET_STORED_SESSION: "app:auth-get-stored-session",

  // Stage channels
  STAGE_GET_STATUS: "stage:get-status",
  STAGE_GET_CONFIG: "stage:get-config",
  STAGE_GET_BOUNDS: "stage:get-bounds",
  STAGE_SET_BOUNDS: "stage:set-bounds",
  STAGE_SHOW: "stage:show",
  STAGE_HIDE: "stage:hide",
  STAGE_TOGGLE: "stage:toggle",
  STAGE_SET_CLICKTHROUGH: "stage:set-clickthrough",
  STAGE_SET_IGNORE_MOUSE_EVENTS: "stage:set-ignore-mouse-events",
  STAGE_SET_ALWAYSONTOP: "stage:set-alwaysontop",
  STAGE_SET_ANIMATION_PAUSED: "stage:set-animation-paused",
  STAGE_UPDATE_CONFIG: "stage:update-config",
  STAGE_SELECT_VRM_FILE: "stage:select-vrm-file",
  STAGE_LOAD_VRM_BUFFER: "stage:load-vrm-buffer",
  STAGE_LOAD_DEFAULT_VRM: "stage:load-default-vrm",
  STAGE_ENSURE_SAMPLE_VRM: "stage:ensure-sample-vrm",
  STAGE_TRIGGER_TEST_BLINK: "stage:trigger-test-blink",
  STAGE_GET_BLINK_DIAGNOSTIC: "stage:get-blink-diagnostic",
  STAGE_REPORT_MODEL_STATUS: "stage:report-model-status",
  STAGE_STATUS_CHANGED: "stage:status-changed",
  STAGE_CONFIG_CHANGED: "stage:config-changed",
  STAGE_CURSOR_MOVE: "stage:cursor-move",

  // Workspace channels
  WORKSPACE_SHOW: "workspace:show",
  WORKSPACE_HIDE: "workspace:hide",
  WORKSPACE_TOGGLE: "workspace:toggle",
  WORKSPACE_SYNC_THEME: "workspace:sync-theme",
  WORKSPACE_GET_STATE: "workspace:get-state",
  WORKSPACE_SYNC_STATE: "workspace:sync-state",
  WORKSPACE_STATE_CHANGED: "workspace:state-changed",
  WORKSPACE_SHOW_MENUBAR: "workspace:show-menubar",
  WORKSPACE_HIDE_MENUBAR: "workspace:hide-menubar",
  WORKSPACE_TOGGLE_MENUBAR: "workspace:toggle-menubar",
  WORKSPACE_SET_MENUBAR_COLLAPSED: "workspace:set-menubar-collapsed",
  WORKSPACE_SET_MENUBAR_DOCK: "workspace:set-menubar-dock",
  WORKSPACE_DRAG_MENUBAR: "workspace:drag-menubar",
  WORKSPACE_SHOW_PANEL: "workspace:show-panel",
  WORKSPACE_HIDE_PANEL: "workspace:hide-panel",
  WORKSPACE_TOGGLE_PANEL: "workspace:toggle-panel",
  WORKSPACE_NAVIGATE_TAB: "workspace:navigate-tab",
  WORKSPACE_RESET_LAYOUT: "workspace:reset-layout",
  WORKSPACE_MINIMIZE_WINDOW: "workspace:minimize-window",
  WORKSPACE_TOGGLE_MAXIMIZE_WINDOW: "workspace:toggle-maximize-window",
  WORKSPACE_GET_WINDOW_BOUNDS: "workspace:get-window-bounds",
  WORKSPACE_SET_WINDOW_BOUNDS: "workspace:set-window-bounds",

  // Memory ingestion channels
  MEMORY_PICK_INGEST_FILES: "memory:pick-ingest-files",
  MEMORY_PICK_INGEST_DIRECTORY: "memory:pick-ingest-directory",
  MEMORY_INGESTION_PROGRESS: "memory:ingestion-progress",

  // Agent Vision channels
  VISION_PICK_ONNX_MODEL: "vision:pick-onnx-model",

  // Solaris Tool Library channels
  TOOL_LIBRARY_PICK_DIRECTORY: "tool-library:pick-directory",
  TOOL_LIBRARY_PICK_FILE: "tool-library:pick-file",
} as const;

export type IPCChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export * from "./neural-memory.js";
export * from "./autonomous-memory.js";
export * from "./agent-vision.js";
export * from "./solaris.js";
export * from "./context-management.js";
export * from "./acce.js";

declare global {
  interface Window {
    desktopAPI?: DesktopAPI;
  }
}
