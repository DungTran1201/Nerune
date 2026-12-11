import type {
  GalaxyLODTier,
  GalaxySimulationControls,
  GalaxyViewMode,
} from "./galaxy-types.js";

export interface SystemLODPolicy {
  tier: GalaxyLODTier;
  visible: boolean;
  fadeFactor: number;
  localReveal: number;
  showDetailedPlanets: boolean;
  showSatellites: boolean;
  showPlanetOrbits: boolean;
  showAsteroidBelts: boolean;
  showBoundaryRing: boolean;
  showGalacticOrbitLine: boolean;
  castShadows: boolean;
  starGlowScale: number;
  starHitScale: number;
  dimmed: boolean;
}

/**
 * Resolves 4-tier Level of Detail & hard dual-environment isolation per Star System:
 * - galaxy environment (overview / arm / fade transitions): shows Andromeda beacons
 * - hyperspace environment: hides non-target clutter while driving camera streaks
 * - local environment (arrival / reveal / focus / object): hides all non-selected systems completely
 */
export function resolveSystemLODPolicy(params: {
  systemId: string;
  mode: GalaxyViewMode;
  focusedSystemId: string | null;
  hoveredSystemId: string | null;
  distanceToFocusedSystem?: number;
  controls: GalaxySimulationControls;
  isolateFocusedSystem?: boolean;
  inHyperspace?: boolean;
  nonTargetFade?: number;
  targetLocalReveal?: number;
}): SystemLODPolicy {
  const {
    systemId,
    mode,
    focusedSystemId,
    hoveredSystemId,
    distanceToFocusedSystem,
    controls,
    isolateFocusedSystem = false,
    inHyperspace = false,
    nonTargetFade = 1,
    targetLocalReveal = 1,
  } = params;

  const isHovered = hoveredSystemId === systemId;
  const isFocused = focusedSystemId === systemId;

  if (inHyperspace) {
    if (!isFocused) {
      return {
        tier: "overview",
        visible: false,
        fadeFactor: 0,
        localReveal: 0,
        showDetailedPlanets: false,
        showSatellites: false,
        showPlanetOrbits: false,
        showAsteroidBelts: false,
        showBoundaryRing: false,
        showGalacticOrbitLine: false,
        castShadows: false,
        starGlowScale: 1,
        starHitScale: 1,
        dimmed: true,
      };
    }
    return {
      tier: "overview",
      visible: targetLocalReveal > 0.02,
      fadeFactor: Math.min(1, targetLocalReveal * 4),
      localReveal: 1,
      showDetailedPlanets: false,
      showSatellites: false,
      showPlanetOrbits: false,
      showAsteroidBelts: false,
      showBoundaryRing: false,
      showGalacticOrbitLine: false,
      castShadows: false,
      starGlowScale: 2.2,
      starHitScale: 1.55,
      dimmed: false,
    };
  }

  if (isolateFocusedSystem) {
    if (!isFocused) {
      return {
        tier: "overview",
        visible: false,
        fadeFactor: 0,
        localReveal: 0,
        showDetailedPlanets: false,
        showSatellites: false,
        showPlanetOrbits: false,
        showAsteroidBelts: false,
        showBoundaryRing: false,
        showGalacticOrbitLine: false,
        castShadows: false,
        starGlowScale: 1,
        starHitScale: 1,
        dimmed: true,
      };
    }

    const isObjectFocus = mode === "planet" || mode === "resource";
    return {
      tier: isObjectFocus ? "object" : "system",
      visible: targetLocalReveal > 0.01,
      fadeFactor: 1,
      localReveal: targetLocalReveal,
      showDetailedPlanets: true,
      showSatellites: true,
      showPlanetOrbits: controls.showPlanetOrbits,
      showAsteroidBelts: controls.showAsteroidBelts,
      showBoundaryRing: true,
      showGalacticOrbitLine: false,
      castShadows: true,
      starGlowScale: 1.0,
      starHitScale: 1.55,
      dimmed: false,
    };
  }

  if (mode === "overview" || !focusedSystemId) {
    return {
      tier: "overview",
      visible: nonTargetFade > 0.01,
      fadeFactor: nonTargetFade,
      localReveal: 1,
      showDetailedPlanets: false,
      showSatellites: false,
      showPlanetOrbits: false,
      showAsteroidBelts: false,
      showBoundaryRing: isHovered,
      showGalacticOrbitLine: controls.showSystemOrbits && nonTargetFade > 0.1,
      castShadows: false,
      starGlowScale: isHovered ? 4.4 : 3.2,
      starHitScale: 4.8,
      dimmed: false,
    };
  }

  if (mode === "arm") {
    const isNearArm =
      isFocused ||
      (distanceToFocusedSystem !== undefined && distanceToFocusedSystem < 560);
    const fade = isFocused ? 1 : nonTargetFade;
    return {
      tier: "arm",
      visible: fade > 0.01,
      fadeFactor: fade,
      localReveal: 1,
      showDetailedPlanets: isNearArm && fade > 0.35,
      showSatellites: false,
      showPlanetOrbits: isNearArm && controls.showPlanetOrbits && fade > 0.35,
      showAsteroidBelts: false,
      showBoundaryRing: (isHovered || isFocused) && fade > 0.35,
      showGalacticOrbitLine: controls.showSystemOrbits && fade > 0.25,
      castShadows: false,
      starGlowScale: isFocused ? 2.6 : 2.0,
      starHitScale: 3.4,
      dimmed: !isNearArm,
    };
  }

  if (isFocused) {
    const isObjectFocus = mode === "planet" || mode === "resource";
    return {
      tier: isObjectFocus ? "object" : "system",
      visible: true,
      fadeFactor: 1,
      localReveal: targetLocalReveal,
      showDetailedPlanets: true,
      showSatellites: true,
      showPlanetOrbits: controls.showPlanetOrbits,
      showAsteroidBelts: controls.showAsteroidBelts,
      showBoundaryRing: true,
      showGalacticOrbitLine: false,
      castShadows: true,
      starGlowScale: 1.1,
      starHitScale: 1.55,
      dimmed: false,
    };
  }

  // During outbound transition before local arrival isolation completes
  return {
    tier: "overview",
    visible: nonTargetFade > 0.01,
    fadeFactor: nonTargetFade,
    localReveal: 1,
    showDetailedPlanets: false,
    showSatellites: false,
    showPlanetOrbits: false,
    showAsteroidBelts: false,
    showBoundaryRing: false,
    showGalacticOrbitLine: false,
    castShadows: false,
    starGlowScale: 2.2,
    starHitScale: 4.2,
    dimmed: true,
  };
}
