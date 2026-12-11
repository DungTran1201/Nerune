export type SolarisCategoryId =
  "system" | "filesystem" | "memory" | "vision" | "screen";

export type SolarisToolAvailability = "available" | "limited" | "unavailable";

export type SolarisPermissionScope = "read-only" | "scoped-action";

export type SolarisMotionIntensity = "full" | "balanced" | "minimal";

export type SolarisSchemaFieldType =
  | "string"
  | "number"
  | "boolean"
  | "enum"
  | "file_path"
  | "directory_path"
  | "array"
  | "object";

export interface SolarisOrbitConfig {
  semiMajorAxis: number;
  eccentricity: number;
  inclination: number;
  ascendingNode: number;
  orbitalSpeed: number;
  initialPhase: number;
}

export interface SolarisRotationConfig {
  axialTilt: number;
  rotationSpeed: number;
  rotationDirection: 1 | -1;
}

export interface SolarisPlanetPresentation {
  radius: number;
  primaryColor: string;
  secondaryColor: string;
  atmosphereColor: string;
  orbitColor: string;
  materialStyle: "cyber-titanium" | "terracotta-archive" | "cryo-silicate";
  hasRings: boolean;
  ringColor?: string;
}

export interface SolarisCategoryDefinition {
  id: SolarisCategoryId;
  displayName: string;
  shortLabel: string;
  description: string;
  accentColor: string;
  planetPresentation: SolarisPlanetPresentation;
  orbitConfig: SolarisOrbitConfig;
  rotationConfig: SolarisRotationConfig;
}

export interface SolarisSatelliteOrbitConfig {
  orbitRadius: number;
  inclination: number;
  ascendingNode: number;
  orbitalSpeed: number;
  initialPhase: number;
  radius: number;
  colorHex: string;
}

export interface SolarisSchemaField {
  key: string;
  label: string;
  type: SolarisSchemaFieldType;
  description: string;
  required?: boolean;
  defaultValue?: unknown;
  enumOptions?: Array<{ label: string; value: string }>;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  itemLabel?: string;
  properties?: SolarisSchemaField[];
  uiHint?: {
    widget?:
      | "text"
      | "number"
      | "slider"
      | "switch"
      | "select"
      | "directory-grant"
      | "file-grant"
      | "tag-list"
      | "group";
    group?: string;
    helperText?: string;
    unit?: string;
    advanced?: boolean;
  };
}

export interface SolarisOutputFieldSpec {
  key: string;
  label: string;
  type: string;
  description: string;
}

export interface SolarisToolPreset {
  id: string;
  label: string;
  description: string;
  args: Record<string, unknown>;
}

export interface SolarisToolDefinition {
  id: string;
  name: string;
  shortDescription: string;
  purpose: string;
  categoryId: SolarisCategoryId;
  capabilities: string[];
  tags: string[];
  version: string;
  sourceType:
    | "builtin-system"
    | "builtin-filesystem"
    | "builtin-memory"
    | "builtin-vision"
    | "builtin-screen";
  permissionScope: SolarisPermissionScope;
  requiresConfirmation?: boolean;
  availability: SolarisToolAvailability;
  availabilityNote?: string;
  constraints: string[];
  inputSchema: SolarisSchemaField[];
  outputSchema: SolarisOutputFieldSpec[];
  configSchema: SolarisSchemaField[];
  defaultConfig: Record<string, unknown>;
  presets: SolarisToolPreset[];
  satelliteOrbit: SolarisSatelliteOrbitConfig;
}

export interface SolarisToolConfiguration {
  toolId: string;
  userId: string;
  values: Record<string, unknown>;
  schemaVersion: number;
  updatedAt: string;
}

export interface SolarisDirectoryGrantDTO {
  grantId: string;
  kind: "directory" | "file";
  label: string;
  createdAt: string;
}

export interface SolarisGrantSelectionResult {
  canceled: boolean;
  grant?: SolarisDirectoryGrantDTO;
  errorCode?: string;
  errorMessage?: string;
}

export interface SolarisScreenGrantDTO {
  grantId: string;
  sourceId: string;
  sourceName: string;
  sourceKind: "screen" | "window";
  createdAt: string;
}

export interface SolarisScreenGrantSelectionResult {
  canceled: boolean;
  grant?: SolarisScreenGrantDTO;
  sources?: Array<{
    sourceId: string;
    name: string;
    kind: "screen" | "window";
  }>;
  errorCode?: string;
  errorMessage?: string;
}

export interface SolarisToolTestRun {
  id: string;
  toolId: string;
  status: "success" | "error";
  durationMs: number;
  inputSummary: Record<string, unknown>;
  resultSummary: Record<string, unknown>;
  errorCode?: string | null;
  errorMessage?: string | null;
  executedAt: string;
}

export interface SolarisToolTestError {
  code: string;
  message: string;
  remediation?: string;
}

export interface SolarisToolTestResult {
  success: boolean;
  toolId: string;
  durationMs: number;
  output?: Record<string, unknown>;
  error?: SolarisToolTestError;
  run?: SolarisToolTestRun;
}

export interface SolarisCatalogSnapshot {
  categories: SolarisCategoryDefinition[];
  tools: SolarisToolDefinition[];
  configurations: Record<string, SolarisToolConfiguration>;
  grants: SolarisDirectoryGrantDTO[];
}

export interface SolarisToolDetailSnapshot {
  tool: SolarisToolDefinition;
  configuration: SolarisToolConfiguration;
  recentRuns: SolarisToolTestRun[];
  grants: SolarisDirectoryGrantDTO[];
}

export interface DesktopToolLibraryAPI {
  pickDirectory: () => Promise<SolarisGrantSelectionResult>;
  pickFile: () => Promise<SolarisGrantSelectionResult>;
  pickScreenSource?: () => Promise<SolarisScreenGrantSelectionResult>;
}

export interface AgentSolarisToolBinding {
  id: string;
  userId: string;
  agentId: string;
  solarisToolId: string;
  enabled: boolean;
  permissionScope: SolarisPermissionScope;
  confirmationPolicy: "inherit" | "always";
  priority: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSolarisToolsResponse {
  agentId: string;
  bindings: AgentSolarisToolBinding[];
  catalog: SolarisToolDefinition[];
  grants: SolarisDirectoryGrantDTO[];
}
