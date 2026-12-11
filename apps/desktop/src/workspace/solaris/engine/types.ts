import type {
  SolarisCategoryDefinition,
  SolarisCategoryId,
  SolarisMotionIntensity,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";

export type SolarisViewMode = "overview" | "planet" | "workbench";

export type SolarisMotionState =
  "ambient" | "focus" | "inspection" | "overlay" | "inactive";

export interface SolarisMotionMultipliers {
  planetOrbit: number;
  axialRotation: number;
  satelliteOrbit: number;
}

export interface SolarisProjectedTooltip {
  kind: "planet" | "tool" | "sun";
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

export interface SolarisHoverTarget {
  kind: "sun" | "planet" | "tool";
  id: string;
  categoryId?: SolarisCategoryId;
  screenX: number;
  screenY: number;
}

export interface SolarisEngineStateSnapshot {
  mode: SolarisViewMode;
  selectedCategoryId: SolarisCategoryId | null;
  selectedToolId: string | null;
  hoveredTarget: SolarisHoverTarget | null;
  motionState: SolarisMotionState;
  motionIntensity: SolarisMotionIntensity;
  reducedMotion: boolean;
  webglSupported: boolean;
}

export interface SolarisEngineCallbacks {
  onSelectSun?: () => void;
  onSelectCategory?: (categoryId: SolarisCategoryId) => void;
  onSelectTool?: (toolId: string, categoryId: SolarisCategoryId) => void;
  onHoverChange?: (hover: SolarisHoverTarget | null) => void;
  onStateChange?: (snapshot: SolarisEngineStateSnapshot) => void;
  onWebGLUnavailable?: () => void;
}

export interface SolarisCatalogSceneData {
  categories: SolarisCategoryDefinition[];
  tools: SolarisToolDefinition[];
}
