import type {
  AgentProfile,
  RuleItem,
  SolarisToolDefinition,
  ToolItem,
  SkillItem,
} from "@vrm/platform-contracts";
import type {
  PlanetDefinition,
  PlanetMaterialStyle,
  SpectralType,
  ToolSatelliteDefinition,
} from "../domain/celestial-body-model.js";
import type {
  AgentResourceBundle,
  GalaxyRuleResource,
  GalaxySkillResource,
  GalaxyToolResource,
} from "../domain/resource-bindings.js";
import type { StarSystemDefinition } from "../domain/star-system-model.js";
import {
  SPECTRAL_STAR_STYLES,
  computeGalacticSpiralPosition,
  createSeededRng,
  hashStringToUint32,
  mapRulesToAsteroidBelt,
  mapSkillsToAsteroidBelt,
  type BeltBlueprint,
} from "../catalog/galaxy-layouts.js";

export interface PlanetCategoryPreset {
  category: string;
  description: string;
  accentColor: string;
  secondaryColor: string;
  atmosphereColor: string;
  orbitColor: string;
  materialStyle: PlanetMaterialStyle;
  radius: number;
  eccentricity: number;
  inclination: number;
  longitudeOfAscendingNode: number;
  argumentOfPeriapsis: number;
  orbitalPeriod: number;
  initialMeanAnomaly: number;
  rotationPeriod: number;
  rotationDirection: 1 | -1;
  axialTilt: number;
  hasRings: boolean;
  ringColor?: string;
}

export interface StarSystemBlueprint {
  systemId: string;
  name: string;
  role: string;
  layoutType: string;
  seed: number;
  spectralType: SpectralType;
  starRadius: number;
  starRotationPeriod: number;
  starRotationDirection: 1 | -1;
  starAxialTilt: number;
  skillBelt: BeltBlueprint;
  ruleBelt: BeltBlueprint;
  boundaryRadius: number;
  planets: PlanetCategoryPreset[];
}

/**
 * Read-only adapter: wraps an F08 Companion ToolItem without altering ToolExecutor.
 */
export function adaptF08ToolToGalaxy(
  tool: ToolItem,
  agent: AgentProfile,
  isDemo = false,
): GalaxyToolResource {
  return {
    ...tool,
    source: isDemo ? "demo-fixture" : "f08-companion",
    agentAuthorized: agent.associatedToolIds.includes(tool.id),
    isDemo,
  };
}

/**
 * Read-only adapter: projects an F13 SOLARIS tool definition into Galaxy inspection metadata.
 * Preserves domain separation: never grants agent execution capability automatically.
 */
export function adaptF13SolarisToolToGalaxy(
  solarisTool: SolarisToolDefinition,
  agent?: AgentProfile,
): GalaxyToolResource {
  const explicitlyAuthorized = Boolean(
    agent?.associatedToolIds.includes(solarisTool.id),
  );
  return {
    id: solarisTool.id,
    name: solarisTool.name,
    description: solarisTool.shortDescription,
    category:
      solarisTool.categoryId === "system" ? "System" : "Filesystem (Read-Only)",
    permissionLevel: "read-only",
    requiresConfirmation: true,
    enabled: solarisTool.availability !== "unavailable",
    status:
      solarisTool.availability === "available"
        ? "ready"
        : solarisTool.availability === "limited"
          ? "needs-config"
          : "disabled",
    source: "f13-solaris",
    agentAuthorized: explicitlyAuthorized,
    isDemo: false,
  };
}

/**
 * Builds an AgentResourceBundle from live store / repository data without duplicating
 * global vs agent-specific rules or conflating F08 and F13 tools.
 */
export function buildLiveAgentBundle(params: {
  agent: AgentProfile;
  role?: string;
  skills: readonly SkillItem[];
  rules: readonly RuleItem[];
  tools: readonly ToolItem[];
  solarisTools?: readonly SolarisToolDefinition[];
}): AgentResourceBundle {
  const { agent, skills, rules, tools, solarisTools } = params;

  const seenSkillIds = new Set<string>();
  const boundSkills: GalaxySkillResource[] = [];
  for (const s of skills) {
    if (seenSkillIds.has(s.id)) continue;
    if (
      agent.associatedSkillIds.length === 0 ||
      agent.associatedSkillIds.includes(s.id)
    ) {
      seenSkillIds.add(s.id);
      boundSkills.push({ ...s, source: "repository", isDemo: false });
    }
  }

  const seenRuleIds = new Set<string>();
  const applicableRules: GalaxyRuleResource[] = [];
  for (const r of rules) {
    if (seenRuleIds.has(r.id)) continue;
    if (r.scope === "global" || r.applicableAgentId === agent.id) {
      seenRuleIds.add(r.id);
      applicableRules.push({ ...r, source: "repository", isDemo: false });
    }
  }

  const seenToolIds = new Set<string>();
  const galaxyTools: GalaxyToolResource[] = [];
  for (const t of tools) {
    if (seenToolIds.has(t.id)) continue;
    seenToolIds.add(t.id);
    galaxyTools.push(adaptF08ToolToGalaxy(t, agent, false));
  }

  if (solarisTools && solarisTools.length > 0) {
    for (const st of solarisTools) {
      if (seenToolIds.has(st.id)) continue;
      seenToolIds.add(st.id);
      galaxyTools.push(adaptF13SolarisToolToGalaxy(st, agent));
    }
  }

  return {
    agent,
    role: params.role || "Personal Companion",
    isDemo: false,
    tools: galaxyTools,
    skills: boundSkills,
    rules: applicableRules,
  };
}

const SATELLITE_PALETTE = [
  "#93c5fd",
  "#5eead4",
  "#fcd34d",
  "#c4b5fd",
  "#fda4af",
  "#67e8f9",
];

function buildSatellitesForPlanet(
  systemId: string,
  planetId: string,
  planetRadius: number,
  tools: readonly GalaxyToolResource[],
): ToolSatelliteDefinition[] {
  const count = tools.length;
  return tools.map((tool, idx) => {
    const satSeed = hashStringToUint32(`${systemId}:${planetId}:${tool.id}`);
    const rng = createSeededRng(satSeed);
    const orbitRadius = planetRadius * 1.95 + idx * 0.62 + rng() * 0.18;
    const orbitalPeriod = 4.8 + idx * 1.8 + rng() * 1.1;
    const initialMeanAnomaly =
      ((idx / Math.max(1, count)) * Math.PI * 2 + rng() * 0.35) % (Math.PI * 2);

    return {
      id: `sat_${systemId}_${tool.id}`,
      toolId: tool.id,
      name: tool.name,
      tool,
      radius: Number((0.24 + rng() * 0.11).toFixed(3)),
      rotationPeriod: Number((3.2 + rng() * 4.5).toFixed(2)),
      rotationDirection: idx % 2 === 0 ? 1 : -1,
      colorHex: SATELLITE_PALETTE[satSeed % SATELLITE_PALETTE.length]!,
      orbit: {
        semiMajorAxis: Number(orbitRadius.toFixed(3)),
        eccentricity: Number((0.02 + rng() * 0.08).toFixed(3)),
        inclination: Number(
          (((idx % 3) - 1) * 0.22 + (rng() - 0.5) * 0.1).toFixed(3),
        ),
        longitudeOfAscendingNode: Number((rng() * Math.PI * 2).toFixed(4)),
        argumentOfPeriapsis: Number((rng() * Math.PI * 2).toFixed(4)),
        orbitalPeriod: Number(orbitalPeriod.toFixed(2)),
        initialMeanAnomaly: Number(initialMeanAnomaly.toFixed(4)),
      },
    };
  });
}

/**
 * Maps an AgentResourceBundle and a deterministic StarSystemBlueprint into a
 * spatially validated StarSystemDefinition with non-overlapping Kepler orbits.
 */
export function mapBundleToStarSystem(params: {
  bundle: AgentResourceBundle;
  blueprint: StarSystemBlueprint;
  galaxyIndex: number;
  totalSystems?: number;
}): StarSystemDefinition {
  const { bundle, blueprint, galaxyIndex } = params;
  const starStyle = SPECTRAL_STAR_STYLES[blueprint.spectralType];

  // Group tools by category deterministically
  const toolsByCategory = new Map<string, GalaxyToolResource[]>();
  for (const tool of bundle.tools) {
    const list = toolsByCategory.get(tool.category) ?? [];
    list.push(tool);
    toolsByCategory.set(tool.category, list);
  }

  // Ensure every configured blueprint planet exists, and append any extra live categories safely
  const categoryOrder: PlanetCategoryPreset[] = [...blueprint.planets];
  for (const catName of toolsByCategory.keys()) {
    if (!categoryOrder.some((p) => p.category === catName)) {
      const idx = categoryOrder.length;
      categoryOrder.push({
        category: catName,
        description: `Tool category: ${catName}`,
        accentColor: "#38bdf8",
        secondaryColor: "#0f172a",
        atmosphereColor: "#7dd3fc",
        orbitColor: "#38bdf8",
        materialStyle: "cyber-titanium",
        radius: 1.35,
        eccentricity: 0.05,
        inclination: 0.08 * ((idx % 3) - 1),
        longitudeOfAscendingNode: idx * 0.9,
        argumentOfPeriapsis: idx * 0.7,
        orbitalPeriod: 32 + idx * 11,
        initialMeanAnomaly: (idx * 1.4) % (Math.PI * 2),
        rotationPeriod: 9 + idx * 2,
        rotationDirection: idx % 2 === 0 ? 1 : -1,
        axialTilt: 0.18,
        hasRings: false,
      });
    }
  }

  // Compute safe non-overlapping semi-major axes outward from Skill Belt outerRadius
  let cursorRadius = blueprint.skillBelt.outerRadius + 2.4;
  const planets: PlanetDefinition[] = [];

  for (let i = 0; i < categoryOrder.length; i++) {
    const preset = categoryOrder[i]!;
    const planetId = `planet_${blueprint.systemId}_${preset.category
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")}`;
    const catTools = toolsByCategory.get(preset.category) ?? [];
    const satellites = buildSatellitesForPlanet(
      blueprint.systemId,
      planetId,
      preset.radius,
      catTools,
    );

    const maxMoonReach = satellites.reduce(
      (max, sat) => {
        const reach =
          sat.orbit.semiMajorAxis * (1 + sat.orbit.eccentricity) + sat.radius;
        return Math.max(max, reach);
      },
      preset.radius * (preset.hasRings ? 2.15 : 1.45),
    );

    const ecc = Math.max(0, Math.min(0.28, preset.eccentricity));
    // Guarantee periapsis = a * (1 - e) >= cursorRadius + maxMoonReach + margin
    const minSemiMajor = (cursorRadius + maxMoonReach + 0.9) / (1 - ecc);
    const semiMajorAxis = Number(
      Math.max(minSemiMajor, cursorRadius + maxMoonReach + 1.1).toFixed(2),
    );
    const apoapsis = semiMajorAxis * (1 + ecc);
    cursorRadius = apoapsis + maxMoonReach + 1.4;

    planets.push({
      id: planetId,
      name: preset.category,
      category: preset.category,
      description: preset.description,
      accentColor: preset.accentColor,
      secondaryColor: preset.secondaryColor,
      atmosphereColor: preset.atmosphereColor,
      orbitColor: preset.orbitColor,
      materialStyle: preset.materialStyle,
      hasRings: preset.hasRings,
      ringColor: preset.ringColor,
      tools: satellites,
      radius: preset.radius,
      rotationPeriod: preset.rotationPeriod,
      rotationDirection: preset.rotationDirection,
      axialTilt: preset.axialTilt,
      orbit: {
        semiMajorAxis,
        eccentricity: ecc,
        inclination: preset.inclination,
        longitudeOfAscendingNode: preset.longitudeOfAscendingNode,
        argumentOfPeriapsis: preset.argumentOfPeriapsis,
        orbitalPeriod: preset.orbitalPeriod,
        initialMeanAnomaly: preset.initialMeanAnomaly,
      },
    });
  }

  // Ensure Outer Rule Belt strictly encloses outermost planet + moons
  const ruleSpan =
    blueprint.ruleBelt.outerRadius - blueprint.ruleBelt.innerRadius;
  const minRuleInner = Math.max(
    blueprint.ruleBelt.innerRadius,
    cursorRadius + 1.6,
  );
  const adjustedRuleBeltBlueprint: BeltBlueprint = {
    ...blueprint.ruleBelt,
    innerRadius: Number(minRuleInner.toFixed(2)),
    outerRadius: Number((minRuleInner + Math.max(3.6, ruleSpan)).toFixed(2)),
  };

  const skillBelt = mapSkillsToAsteroidBelt(
    blueprint.systemId,
    blueprint.seed,
    bundle.skills,
    blueprint.skillBelt,
  );
  const ruleBelt = mapRulesToAsteroidBelt(
    blueprint.systemId,
    blueprint.seed,
    bundle.rules,
    adjustedRuleBeltBlueprint,
  );

  const boundaryRadius = Number(
    Math.max(blueprint.boundaryRadius, ruleBelt.outerRadius + 4.5).toFixed(2),
  );
  const galacticOrbit = computeGalacticSpiralPosition(
    blueprint.systemId,
    galaxyIndex,
    blueprint.seed,
  );

  const satCounts = planets.map((p) => p.tools.length);
  const orbitBandProfile = planets
    .map(
      (p) =>
        `${Math.round(p.orbit.semiMajorAxis)}:${p.orbit.eccentricity.toFixed(2)}`,
    )
    .join("|");
  const signatureKey = [
    `P=${planets.length}`,
    `S=[${satCounts.join(",")}]`,
    `O=${orbitBandProfile}`,
    `SB=${skillBelt.layoutPattern}:${skillBelt.bands.length}`,
    `RB=${ruleBelt.layoutPattern}:${ruleBelt.bands.length}`,
  ].join(";");

  return {
    id: blueprint.systemId,
    agentId: bundle.agent.id,
    name: blueprint.name,
    role: bundle.role,
    isDemo: bundle.isDemo,
    star: {
      id: `star_${blueprint.systemId}`,
      profile: bundle.agent,
      spectralType: blueprint.spectralType,
      colorHex: starStyle.colorHex,
      emissiveHex: starStyle.emissiveHex,
      glowHex: starStyle.glowHex,
      radius: blueprint.starRadius,
      rotationPeriod: blueprint.starRotationPeriod,
      rotationDirection: blueprint.starRotationDirection,
      axialTilt: blueprint.starAxialTilt,
      luminosity: starStyle.luminosity,
      isDemo: bundle.isDemo,
    },
    planets,
    skillBelt,
    ruleBelt,
    orbit: {
      radius: galacticOrbit.radius,
      inclination: galacticOrbit.inclination,
      orientation: galacticOrbit.orientation,
      spiralArmIndex: galacticOrbit.spiralArmIndex,
      position: galacticOrbit.position,
      boundaryRadius,
      placement: galacticOrbit.placement,
    },
    layoutType: blueprint.layoutType,
    seed: blueprint.seed,
    layoutSignature: {
      planetCount: planets.length,
      satelliteCountsPerPlanet: satCounts,
      orbitBandProfile,
      skillBeltPattern: `${skillBelt.layoutPattern}:${skillBelt.bands.length}`,
      ruleBeltPattern: `${ruleBelt.layoutPattern}:${ruleBelt.bands.length}`,
      signatureKey,
    },
    resources: {
      tools: bundle.tools,
      skills: bundle.skills,
      rules: bundle.rules,
    },
  };
}
