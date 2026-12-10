import type {
  AgentProfile,
  RuleItem,
  SkillItem,
  SolarisToolDefinition,
  ToolItem,
} from "@vrm/platform-contracts";
import type {
  GalaxyDefinition,
  StarSystemDefinition,
} from "../domain/star-system-model.js";
import { buildDemoGalaxy } from "../catalog/demo-galaxy.js";
import { ANDROMEDA_GALAXY_BOUNDS } from "../catalog/galaxy-layouts.js";
import {
  buildLiveAgentBundle,
  mapBundleToStarSystem,
  type StarSystemBlueprint,
} from "./agent-resource-mapper.js";
import { createBeltBlueprintSafe } from "./live-system-blueprint.js";

export interface GalaxyLoadOptions {
  includeDemoSystems?: boolean;
  liveAgents?: readonly AgentProfile[];
  liveSkills?: readonly SkillItem[];
  liveRules?: readonly RuleItem[];
  liveTools?: readonly ToolItem[];
  solarisCatalogTools?: readonly SolarisToolDefinition[];
}

function buildLiveBlueprint(
  agent: AgentProfile,
  index: number,
): StarSystemBlueprint {
  const safeId = `live_${agent.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  return {
    systemId: safeId,
    name: `${agent.name} System`,
    role: "Active Companion (Repository)",
    layoutType: "live-companion-triad",
    seed: 99000 + index * 37,
    spectralType: "G",
    starRadius: 2.75,
    starRotationPeriod: 16,
    starRotationDirection: 1,
    starAxialTilt: 0.1,
    skillBelt: createBeltBlueprintSafe(
      "dual-stream",
      4.5,
      6.9,
      0.07,
      0.78,
      "#38bdf8",
      "#a5f3fc",
      2,
    ),
    ruleBelt: createBeltBlueprintSafe(
      "dual-stream",
      35.0,
      40.5,
      -0.06,
      0.78,
      "#fbbf24",
      "#38bdf8",
      2,
    ),
    boundaryRadius: 46,
    planets: [
      {
        category: "Presentation",
        description: "Avatar stage expression and presentation tools",
        accentColor: "#a78bfa",
        secondaryColor: "#2e1065",
        atmosphereColor: "#ddd6fe",
        orbitColor: "#a78bfa",
        materialStyle: "cryo-silicate",
        radius: 1.5,
        eccentricity: 0.04,
        inclination: 0.05,
        longitudeOfAscendingNode: 0.4,
        argumentOfPeriapsis: 0.3,
        orbitalPeriod: 24,
        initialMeanAnomaly: 0.6,
        rotationPeriod: 9,
        rotationDirection: 1,
        axialTilt: 0.15,
        hasRings: false,
      },
      {
        category: "Context",
        description: "Memory recall and contextual inspection tools",
        accentColor: "#2dd4bf",
        secondaryColor: "#134e4a",
        atmosphereColor: "#99f6e4",
        orbitColor: "#2dd4bf",
        materialStyle: "cyber-titanium",
        radius: 1.7,
        eccentricity: 0.06,
        inclination: -0.07,
        longitudeOfAscendingNode: 2.1,
        argumentOfPeriapsis: 1.2,
        orbitalPeriod: 39,
        initialMeanAnomaly: 2.4,
        rotationPeriod: 12,
        rotationDirection: -1,
        axialTilt: 0.2,
        hasRings: true,
        ringColor: "#5eead4",
      },
      {
        category: "System",
        description:
          "Desktop runtime diagnostics and read-only system capabilities",
        accentColor: "#38bdf8",
        secondaryColor: "#0c4a6e",
        atmosphereColor: "#bae6fd",
        orbitColor: "#38bdf8",
        materialStyle: "terracotta-archive",
        radius: 1.85,
        eccentricity: 0.05,
        inclination: 0.09,
        longitudeOfAscendingNode: 3.9,
        argumentOfPeriapsis: 2.3,
        orbitalPeriod: 56,
        initialMeanAnomaly: 4.5,
        rotationPeriod: 10,
        rotationDirection: 1,
        axialTilt: 0.12,
        hasRings: false,
      },
    ],
  };
}

/**
 * Loads the Agent Galaxy combining the 10 deterministic DEMO star systems
 * and optionally any live CompanionRepository agents from the workspace store.
 */
export function loadAgentGalaxy(
  options: GalaxyLoadOptions = {},
): GalaxyDefinition {
  const includeDemo = options.includeDemoSystems !== false;
  const demoSystems = includeDemo ? buildDemoGalaxy().systems : [];
  const liveAgents = options.liveAgents ?? [];

  const totalCount = demoSystems.length + liveAgents.length;
  const liveSystems: StarSystemDefinition[] = liveAgents.map((agent, idx) => {
    const bundle = buildLiveAgentBundle({
      agent,
      skills: options.liveSkills ?? [],
      rules: options.liveRules ?? [],
      tools: options.liveTools ?? [],
      solarisTools: options.solarisCatalogTools,
    });
    const blueprint = buildLiveBlueprint(agent, idx);
    return mapBundleToStarSystem({
      bundle,
      blueprint,
      galaxyIndex: demoSystems.length + idx,
      totalSystems: totalCount,
    });
  });

  // Re-index galactic coordinates across the combined total if live systems are included
  const systems: StarSystemDefinition[] =
    liveSystems.length === 0 ? demoSystems : [...liveSystems, ...demoSystems];

  return {
    id: "solaris_agent_galaxy",
    name: "SOLARIS — Agent Galaxy",
    isDemo: liveSystems.length === 0,
    bounds: { ...ANDROMEDA_GALAXY_BOUNDS },
    systems,
  };
}
