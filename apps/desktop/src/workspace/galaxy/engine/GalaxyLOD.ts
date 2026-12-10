import type { GalaxyLODTier, GalaxyViewMode } from "./galaxy-types.js";

export interface SystemLODPolicy {
  tier: GalaxyLODTier;
  showDetailedPlanets: boolean;
  showSatellites: boolean;
  showPlanetOrbits: boolean;
  showAsteroidBelts: boolean;
  showBoundaryRing: boolean;
  castShadows: boolean;
  starGlowScale: number;
  dimmed: boolean;
}

/**
 * Resolves rendering detail per Star System based on active mode and focus target.
 */
export function resolveSystemLODPolicy(params: {
  systemId: string;
  mode: GalaxyViewMode;
  focusedSystemId: string | null;
  hoveredSystemId: string | null;
  showOrbits: boolean;
  showAsteroidBelts: boolean;
}): SystemLODPolicy {
  const {
    systemId,
    mode,
    focusedSystemId,
    hoveredSystemId,
    showOrbits,
    showAsteroidBelts,
  } = params;

  if (mode === "overview" || !focusedSystemId) {
    const isHovered = hoveredSystemId === systemId;
    return {
      tier: "overview",
      showDetailedPlanets: true,
      showSatellites: false,
      showPlanetOrbits: showOrbits && isHovered,
      showAsteroidBelts: false,
      showBoundaryRing: true,
      castShadows: false,
      starGlowScale: isHovered ? 1.25 : 1.0,
      dimmed: false,
    };
  }

  if (systemId === focusedSystemId) {
    return {
      tier: "focused",
      showDetailedPlanets: true,
      showSatellites: true,
      showPlanetOrbits: showOrbits,
      showAsteroidBelts,
      showBoundaryRing: true,
      castShadows: true,
      starGlowScale: 1.0,
      dimmed: false,
    };
  }

  // Non-focused systems remain alive in scene at low draw-call LOD
  return {
    tier: "peripheral",
    showDetailedPlanets: false,
    showSatellites: false,
    showPlanetOrbits: false,
    showAsteroidBelts: false,
    showBoundaryRing: false,
    castShadows: false,
    starGlowScale: 0.72,
    dimmed: true,
  };
}
