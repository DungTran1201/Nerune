import type {
  AsteroidDefinition,
  PlanetDefinition,
  ToolSatelliteDefinition,
} from "../domain/celestial-body-model.js";
import type {
  GalaxyDefinition,
  StarSystemDefinition,
} from "../domain/star-system-model.js";

export interface GalaxyOverviewMetrics {
  totalSystems: number;
  totalAgents: number;
  totalPlanets: number;
  totalTools: number;
  totalSkills: number;
  totalRules: number;
  demoSystems: number;
  liveSystems: number;
}

export type GalaxySelection =
  | { kind: "overview" }
  | { kind: "arm"; systemId: string }
  | { kind: "system"; systemId: string }
  | { kind: "star"; systemId: string }
  | { kind: "planet"; systemId: string; planetId: string }
  | {
      kind: "satellite";
      systemId: string;
      planetId: string;
      satelliteId: string;
    }
  | {
      kind: "asteroid";
      systemId: string;
      beltType: "skills" | "rules";
      resourceId: string;
    };

export function computeGalaxyOverviewMetrics(
  galaxy: GalaxyDefinition,
): GalaxyOverviewMetrics {
  let totalPlanets = 0;
  let totalTools = 0;
  let totalSkills = 0;
  let totalRules = 0;
  let demoSystems = 0;
  let liveSystems = 0;

  for (const sys of galaxy.systems) {
    if (sys.isDemo) demoSystems += 1;
    else liveSystems += 1;
    totalPlanets += sys.planets.length;
    totalTools += sys.planets.reduce((sum, p) => sum + p.tools.length, 0);
    totalSkills += sys.skillBelt.items.length;
    totalRules += sys.ruleBelt.items.length;
  }

  return {
    totalSystems: galaxy.systems.length,
    totalAgents: galaxy.systems.length,
    totalPlanets,
    totalTools,
    totalSkills,
    totalRules,
    demoSystems,
    liveSystems,
  };
}

export function resolveGalaxySelection(
  galaxy: GalaxyDefinition,
  selection: GalaxySelection,
): {
  system: StarSystemDefinition | null;
  planet: PlanetDefinition | null;
  satellite: ToolSatelliteDefinition | null;
  asteroid: AsteroidDefinition | null;
} {
  if (selection.kind === "overview") {
    return { system: null, planet: null, satellite: null, asteroid: null };
  }

  const system =
    galaxy.systems.find((s) => s.id === selection.systemId) ?? null;
  if (!system) {
    return { system: null, planet: null, satellite: null, asteroid: null };
  }

  if (
    selection.kind === "system" ||
    selection.kind === "arm" ||
    selection.kind === "star"
  ) {
    return { system, planet: null, satellite: null, asteroid: null };
  }

  if (selection.kind === "planet") {
    const planet =
      system.planets.find((p) => p.id === selection.planetId) ?? null;
    return { system, planet, satellite: null, asteroid: null };
  }

  if (selection.kind === "satellite") {
    const planet =
      system.planets.find((p) => p.id === selection.planetId) ?? null;
    const satellite =
      planet?.tools.find((t) => t.id === selection.satelliteId) ?? null;
    return { system, planet, satellite, asteroid: null };
  }

  const belt =
    selection.beltType === "skills" ? system.skillBelt : system.ruleBelt;
  const asteroid =
    belt.items.find((a) => a.resourceId === selection.resourceId) ?? null;
  return { system, planet: null, satellite: null, asteroid };
}
