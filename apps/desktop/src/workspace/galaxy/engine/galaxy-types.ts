export type GalaxyViewMode = "overview" | "system" | "planet" | "resource";

export type GalaxyLODTier = "overview" | "peripheral" | "focused";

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
  visible: boolean;
  isFocused: boolean;
  isHovered: boolean;
}

export interface GalaxySimulationControls {
  paused: boolean;
  speedMultiplier: number;
  showOrbits: boolean;
  showAsteroidBelts: boolean;
}

export interface GalaxyPerformanceStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activeLights: number;
  systemCount: number;
  lastTransitionMs: number;
}

export interface GalaxyEngineStateSnapshot {
  mode: GalaxyViewMode;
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
