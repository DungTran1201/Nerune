import type {
  AgentProfile,
  AgentSolarisToolBinding,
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
  solarisBindings?: readonly AgentSolarisToolBinding[];
}

const LIVE_SPECTRAL_POOL = ["G", "B", "A", "F", "K", "O", "M"] as const;

function buildLiveBlueprint(
  agent: AgentProfile,
  index: number,
): StarSystemBlueprint {
  const safeId = `live_${agent.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  let idHash = 0;
  for (let i = 0; i < agent.id.length; i++) {
    idHash = (idHash * 31 + agent.id.charCodeAt(i)) >>> 0;
  }
  const spectralType =
    agent.galaxyLayout?.spectralType ||
    LIVE_SPECTRAL_POOL[idHash % LIVE_SPECTRAL_POOL.length] ||
    "G";
  const seed =
    agent.galaxyLayout?.seed ?? 99000 + (idHash % 90000) + index * 37;

  return {
    systemId: safeId,
    name: `${agent.name} System`,
    role: agent.role?.trim() || "Personal Companion",
    layoutType: agent.galaxyLayout?.layoutType || "live-companion-system",
    seed,
    spectralType,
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
      {
        category: "Filesystem",
        description:
          "Read-only Solaris workspace exploration and search bounded by Directory Grants",
        accentColor: "#f59e0b",
        secondaryColor: "#78350f",
        atmosphereColor: "#fde68a",
        orbitColor: "#f59e0b",
        materialStyle: "basalt-forge",
        radius: 1.75,
        eccentricity: 0.05,
        inclination: -0.06,
        longitudeOfAscendingNode: 5.1,
        argumentOfPeriapsis: 1.8,
        orbitalPeriod: 74,
        initialMeanAnomaly: 1.1,
        rotationPeriod: 14,
        rotationDirection: -1,
        axialTilt: 0.18,
        hasRings: false,
      },
      {
        category: "Memory & Knowledge",
        description:
          "Autonomous Neural Memory retrieval, topic/synapse inspection, and grant-based ingestion",
        accentColor: "#ec4899",
        secondaryColor: "#831843",
        atmosphereColor: "#fbcfe8",
        orbitColor: "#ec4899",
        materialStyle: "cryo-silicate",
        radius: 1.9,
        eccentricity: 0.04,
        inclination: 0.08,
        longitudeOfAscendingNode: 1.3,
        argumentOfPeriapsis: 3.1,
        orbitalPeriod: 95,
        initialMeanAnomaly: 3.8,
        rotationPeriod: 16,
        rotationDirection: 1,
        axialTilt: 0.22,
        hasRings: true,
        ringColor: "#f472b6",
      },
      {
        category: "Computer Vision",
        description:
          "F12 YOLO ONNX object detection, segmentation, pose estimation, and real OCR text extraction",
        accentColor: "#10b981",
        secondaryColor: "#064e3b",
        atmosphereColor: "#6ee7b7",
        orbitColor: "#34d399",
        materialStyle: "cyber-titanium",
        radius: 1.8,
        eccentricity: 0.05,
        inclination: -0.07,
        longitudeOfAscendingNode: 2.7,
        argumentOfPeriapsis: 0.9,
        orbitalPeriod: 112,
        initialMeanAnomaly: 1.9,
        rotationPeriod: 13,
        rotationDirection: 1,
        axialTilt: 0.16,
        hasRings: true,
        ringColor: "#6ee7b7",
      },
      {
        category: "Screen Understanding",
        description:
          "One-shot grant-authorized screen capture, UI OCR, element location, layout understanding, and diffing",
        accentColor: "#06b6d4",
        secondaryColor: "#164e63",
        atmosphereColor: "#67e8f9",
        orbitColor: "#22d3ee",
        materialStyle: "cryo-silicate",
        radius: 1.75,
        eccentricity: 0.04,
        inclination: 0.06,
        longitudeOfAscendingNode: 4.5,
        argumentOfPeriapsis: 2.4,
        orbitalPeriod: 130,
        initialMeanAnomaly: 5.1,
        rotationPeriod: 11,
        rotationDirection: -1,
        axialTilt: 0.14,
        hasRings: false,
      },
    ],
  };
}

/**
 * Loads the Agent Galaxy from live CompanionRepository agents by default (production mode),
 * and optionally appends the 10 deterministic DEMO star systems when Demo Mode is explicitly enabled.
 */
export function loadAgentGalaxy(
  options: GalaxyLoadOptions = {},
): GalaxyDefinition {
  const includeDemo = options.includeDemoSystems === true;
  const demoSystems = includeDemo ? buildDemoGalaxy().systems : [];
  const liveAgents = (options.liveAgents ?? []).filter(
    (a) => a.status !== "archived",
  );

  const totalCount = demoSystems.length + liveAgents.length;
  const liveSystems: StarSystemDefinition[] = liveAgents.map((agent, idx) => {
    const bundle = buildLiveAgentBundle({
      agent,
      role: agent.role,
      skills: options.liveSkills ?? [],
      rules: options.liveRules ?? [],
      tools: options.liveTools ?? [],
      solarisTools: options.solarisCatalogTools ?? [],
      solarisBindings: options.solarisBindings ?? [],
    });
    const blueprint = buildLiveBlueprint(agent, idx);
    return mapBundleToStarSystem({
      bundle,
      blueprint,
      galaxyIndex: includeDemo ? demoSystems.length + idx : idx,
      totalSystems: totalCount,
    });
  });

  const systems: StarSystemDefinition[] =
    liveSystems.length === 0 ? demoSystems : [...liveSystems, ...demoSystems];

  return {
    id: "solaris_agent_galaxy",
    name: "SOLARIS — Agent Galaxy",
    isDemo: includeDemo && liveSystems.length === 0,
    bounds: { ...ANDROMEDA_GALAXY_BOUNDS },
    systems,
  };
}
