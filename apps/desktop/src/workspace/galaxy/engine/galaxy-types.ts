export type GalaxyViewMode =
  "overview" | "arm" | "system" | "planet" | "resource";

/**
 * Spatial isolation regime:
 * - galaxy:     Overview / Arm view showing full Andromeda disk, core, and all 11 systems
 * - hyperspace: Interstellar travel transition with directional star streaks
 * - local:      Isolated single Star System at (0,0,0) surrounded strictly by Local Deep Space
 */
export type GalaxyEnvironmentMode = "galaxy" | "hyperspace" | "local";

/**
 * Complete Outbound & Return Hyperspace Navigation State Machine.
 */
export type HyperspacePhase =
  | "GALAXY_OVERVIEW"
  | "GALAXY_ARM_VIEW"
  | "TARGET_LOCK"
  | "GALAXY_FADE_OUT"
  | "HYPERSPACE_ACCELERATION"
  | "INTERSTELLAR_TRAVEL"
  | "HYPERSPACE_DECELERATION"
  | "SYSTEM_ARRIVAL"
  | "LOCAL_ENVIRONMENT_REVEAL"
  | "STAR_SYSTEM_FOCUS"
  | "SYSTEM_FADE_OUT"
  | "INTERSTELLAR_RETURN"
  | "GALAXY_REVEAL";

export type GalaxyQualityLevel = "performance" | "balanced" | "cinematic";

export interface GalaxyDensityProfile {
  coreDensity: number;
  innerDiskDensity: number;
  spiralArmDensity: number;
  interArmDensity: number;
  haloDensity: number;
  clusterCount: number;
  dustLaneIntensity: number;
  nebulaIntensity: number;
}

export interface HyperspaceStateSnapshot {
  active: boolean;
  locked: boolean;
  direction: "idle" | "outbound" | "return";
  phase: HyperspacePhase;
  phaseLabel: string;
  progress: number;
  targetSystemId: string | null;
  targetSystemName: string | null;
  targetAgentName: string | null;
}

/**
 * 4-tier LOD hierarchy:
 * - overview: LOD 0 (Galaxy Overview)
 * - arm:      LOD 1 (Galactic Arm View)
 * - system:   LOD 2 (Star System Focus)
 * - object:   LOD 3 (Planet / Satellite / Asteroid Close Inspection)
 */
export type GalaxyLODTier = "overview" | "arm" | "system" | "object";

export interface GalaxyHoverTarget {
  kind: "star" | "planet" | "satellite" | "asteroid";
  systemId: string;
  id: string;
  label: string;
  subLabel?: string;
  planetId?: string;
  beltType?: "skills" | "rules";
  resourceId?: string;
  screenX: number;
  screenY: number;
}

export interface GalaxyProjectedSystemLabel {
  systemId: string;
  name: string;
  agentName: string;
  role: string;
  isDemo: boolean;
  planetCount: number;
  toolCount: number;
  skillCount: number;
  ruleCount: number;
  x: number;
  y: number;
  distanceToCamera: number;
  visible: boolean;
  isFocused: boolean;
  isHovered: boolean;
}

export interface GalaxySimulationControls {
  paused: boolean;
  speedMultiplier: number;
  qualityLevel: GalaxyQualityLevel;
  galaxyRotationEnabled: boolean;
  showSpiralArms: boolean;
  showNebula: boolean;
  showStarfield: boolean;
  showSystemOrbits: boolean;
  showPlanetOrbits: boolean;
  showAsteroidBelts: boolean;
  showLabels: boolean;
}

export interface GalaxyPerformanceStats {
  fps: number;
  cpuFrameMs: number;
  drawCalls: number;
  triangles: number;
  pointsCount: number;
  instanceCount: number;
  geometries: number;
  textures: number;
  activeLights: number;
  systemCount: number;
  lodTierLabel: string;
  lastTransitionMs: number;
  gpuTelemetryStatus: string;
}

export interface GalaxyEngineStateSnapshot {
  mode: GalaxyViewMode;
  environmentMode: GalaxyEnvironmentMode;
  hyperspace: HyperspaceStateSnapshot;
  focusedSystemId: string | null;
  selectedPlanetId: string | null;
  selectedSatelliteId: string | null;
  selectedAsteroidResourceId: string | null;
  selectedAsteroidBeltType: "skills" | "rules" | null;
  hoveredTarget: GalaxyHoverTarget | null;
  controls: GalaxySimulationControls;
  reducedMotion: boolean;
  webglSupported: boolean;
  inspectorOpen: boolean;
  stats: GalaxyPerformanceStats;
}

export interface GalaxyEngineCallbacks {
  onSelectOverview?: () => void;
  onSelectSystem?: (systemId: string) => void;
  onSelectStar?: (systemId: string) => void;
  onSelectPlanet?: (systemId: string, planetId: string) => void;
  onSelectSatellite?: (
    systemId: string,
    planetId: string,
    satelliteId: string,
  ) => void;
  onSelectAsteroid?: (
    systemId: string,
    beltType: "skills" | "rules",
    resourceId: string,
  ) => void;
  onHoverChange?: (hover: GalaxyHoverTarget | null) => void;
  onLabelsUpdate?: (labels: GalaxyProjectedSystemLabel[]) => void;
  onStateChange?: (snapshot: GalaxyEngineStateSnapshot) => void;
  onWebGLUnavailable?: () => void;
}
