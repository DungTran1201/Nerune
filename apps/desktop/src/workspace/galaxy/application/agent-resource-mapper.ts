import type {
  AgentProfile,
  AgentSolarisToolBinding,
  RuleItem,
  SolarisToolDefinition,
  ToolItem,
  ToolParameterSchema,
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
  const binding = agent.toolBindings?.find((b) => b.toolId === tool.id);
  const bound = Boolean(binding || agent.associatedToolIds.includes(tool.id));
  const bindingEnabled = binding ? binding.enabled : true;
  const effectiveStatus =
    tool.handlerAvailable === false || tool.executionSource === "metadata-only"
      ? "not_executable"
      : !bindingEnabled
        ? "disabled"
        : tool.status;
  return {
    ...tool,
    status: effectiveStatus,
    source: isDemo ? "demo-fixture" : "f08-companion",
    agentAuthorized: bound,
    isDemo,
    binding,
    bindingEnabled,
    confirmationPolicy: binding?.confirmationPolicy ?? "inherit",
  };
}

function mapSolarisCategoryToGalaxy(
  categoryId: SolarisToolDefinition["categoryId"],
): ToolItem["category"] {
  switch (categoryId) {
    case "filesystem":
      return "Filesystem";
    case "memory":
      return "Memory & Knowledge";
    case "system":
    default:
      return "System";
  }
}

function buildSolarisParameterRecord(
  solarisTool: SolarisToolDefinition,
): Record<string, ToolParameterSchema> {
  const params: Record<string, ToolParameterSchema> = {};
  for (const field of solarisTool.inputSchema) {
    const type: ToolParameterSchema["type"] =
      field.type === "number" ||
      field.type === "boolean" ||
      field.type === "array" ||
      field.type === "object"
        ? field.type
        : "string";
    params[field.key] = {
      type,
      description: field.description,
      required: Boolean(field.required),
      ...(field.defaultValue !== undefined
        ? { default: field.defaultValue }
        : {}),
      ...(field.enumOptions && field.enumOptions.length > 0
        ? { enum: field.enumOptions.map((o) => o.value) }
        : {}),
      ...(field.type === "array"
        ? {
            items: {
              type: "string",
              description: field.itemLabel || "Item",
            },
          }
        : {}),
    };
  }
  return params;
}

/**
 * Projects an F13 SOLARIS tool definition into Galaxy inspection & bridge metadata.
 * Preserves domain separation: never auto-authorizes via F08 associatedToolIds;
 * authorization requires an explicit AgentSolarisToolBinding from agent_solaris_tool_bindings.
 */
export function adaptF13SolarisToolToGalaxy(
  solarisTool: SolarisToolDefinition,
  _agent?: AgentProfile,
  solarisBinding?: AgentSolarisToolBinding,
): GalaxyToolResource {
  const explicitlyAuthorized = Boolean(solarisBinding);
  const bindingEnabled = solarisBinding ? solarisBinding.enabled : false;
  const available = solarisTool.availability === "available";
  const status: ToolItem["status"] = !solarisBinding
    ? available
      ? "ready"
      : solarisTool.availability === "limited"
        ? "needs-config"
        : "disabled"
    : !solarisBinding.enabled
      ? "disabled"
      : available
        ? "ready"
        : solarisTool.availability === "limited"
          ? "needs-config"
          : "disabled";
  const confirmationPolicy = solarisBinding?.confirmationPolicy ?? "inherit";
  const requiresConfirmation =
    Boolean(solarisTool.requiresConfirmation) ||
    confirmationPolicy === "always";
  const permissionLevel =
    solarisTool.permissionScope === "scoped-action"
      ? "user-action"
      : "read-only";

  return {
    id: solarisTool.id,
    name: solarisTool.name,
    description: solarisTool.shortDescription,
    category: mapSolarisCategoryToGalaxy(solarisTool.categoryId),
    permissionLevel,
    requiresConfirmation,
    enabled: solarisBinding ? solarisBinding.enabled && available : available,
    status,
    executionSource: "f13-solaris",
    handlerAvailable: available,
    sourceType: "solaris-catalog",
    parameters: buildSolarisParameterRecord(solarisTool),
    source: "f13-solaris",
    agentAuthorized: explicitlyAuthorized,
    isDemo: false,
    binding: solarisBinding
      ? {
          id: solarisBinding.id,
          agentId: solarisBinding.agentId,
          toolId: solarisBinding.solarisToolId,
          enabled: bindingEnabled,
          priority: solarisBinding.priority,
          confirmationPolicy,
          createdAt: solarisBinding.createdAt,
          updatedAt: solarisBinding.updatedAt,
        }
      : undefined,
    bindingEnabled: solarisBinding ? bindingEnabled : undefined,
    confirmationPolicy,
  };
}

/**
 * Builds an AgentResourceBundle from live store / repository data using ONLY
 * explicitly bound skills/tools and applicable global + agent-specific rules.
 * Never auto-includes unbound catalog tools or all skills when bindings are empty.
 */
export function buildLiveAgentBundle(params: {
  agent: AgentProfile;
  role?: string;
  skills: readonly SkillItem[];
  rules: readonly RuleItem[];
  tools: readonly ToolItem[];
  solarisTools?: readonly SolarisToolDefinition[];
  solarisBindings?: readonly AgentSolarisToolBinding[];
}): AgentResourceBundle {
  const { agent, skills, rules, tools } = params;

  const skillBindingMap = new Map(
    (agent.skillBindings || []).map((b) => [b.skillId, b]),
  );
  const boundSkillIds = new Set<string>([
    ...agent.associatedSkillIds,
    ...skillBindingMap.keys(),
  ]);

  const seenSkillIds = new Set<string>();
  const boundSkills: GalaxySkillResource[] = [];
  for (const s of skills) {
    if (seenSkillIds.has(s.id)) continue;
    if (!boundSkillIds.has(s.id)) continue;
    seenSkillIds.add(s.id);
    const binding = skillBindingMap.get(s.id);
    const bindingEnabled = binding ? binding.enabled : true;
    const effectiveEnabled = Boolean(s.enabled && bindingEnabled);
    const { source: skillSource, ...restSkill } = s;
    boundSkills.push({
      ...restSkill,
      content: binding?.instructionOverride?.trim()
        ? binding.instructionOverride
        : s.content,
      enabled: effectiveEnabled,
      source: "repository",
      skillSource,
      isDemo: false,
      binding,
      bindingEnabled,
      globalEnabled: s.enabled,
      instructionOverride: binding?.instructionOverride,
      priority: binding?.priority ?? 1,
      position: binding?.position ?? 0,
    });
  }
  boundSkills.sort(
    (a, b) =>
      (a.priority ?? 1) - (b.priority ?? 1) ||
      (a.position ?? 0) - (b.position ?? 0),
  );

  const seenRuleIds = new Set<string>();
  const applicableRules: GalaxyRuleResource[] = [];
  for (const r of rules) {
    if (seenRuleIds.has(r.id)) continue;
    if (r.scope === "global" || r.applicableAgentId === agent.id) {
      seenRuleIds.add(r.id);
      applicableRules.push({ ...r, source: "repository", isDemo: false });
    }
  }
  applicableRules.sort((a, b) => a.priority - b.priority);

  const toolBindingMap = new Map(
    (agent.toolBindings || []).map((b) => [b.toolId, b]),
  );
  const boundToolIds = new Set<string>([
    ...agent.associatedToolIds,
    ...toolBindingMap.keys(),
  ]);

  const seenToolIds = new Set<string>();
  const galaxyTools: GalaxyToolResource[] = [];
  for (const t of tools) {
    if (seenToolIds.has(t.id)) continue;
    if (!boundToolIds.has(t.id)) continue;
    seenToolIds.add(t.id);
    galaxyTools.push(adaptF08ToolToGalaxy(t, agent, false));
  }

  if (params.solarisTools && params.solarisBindings) {
    const solarisById = new Map(params.solarisTools.map((s) => [s.id, s]));
    const orderedSolarisBindings = [...params.solarisBindings]
      .filter((b) => b.agentId === agent.id)
      .sort((a, b) => b.priority - a.priority);
    for (const binding of orderedSolarisBindings) {
      if (seenToolIds.has(binding.solarisToolId)) continue;
      const def = solarisById.get(binding.solarisToolId);
      if (!def) continue;
      seenToolIds.add(def.id);
      galaxyTools.push(adaptF13SolarisToolToGalaxy(def, agent, binding));
    }
  }

  return {
    agent,
    role: params.role || agent.role?.trim() || "Personal Companion",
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
    const baseOrbit = planetRadius * 2.75;
    const stepOrbit = Math.max(0.75, planetRadius * 0.95);
    const orbitRadius =
      baseOrbit + idx * stepOrbit + rng() * (planetRadius * 0.28);
    const orbitalPeriod = 5.4 + idx * 2.2 + rng() * 1.2;
    const initialMeanAnomaly =
      ((idx / Math.max(1, count)) * Math.PI * 2 + rng() * 0.35) % (Math.PI * 2);

    return {
      id: `sat_${systemId}_${tool.id}`,
      toolId: tool.id,
      name: tool.name,
      tool,
      radius: Number(
        Math.max(
          0.09,
          Math.min(0.24, planetRadius * (0.095 + rng() * 0.055)),
        ).toFixed(3),
      ),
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

  // For Demo fixtures, show all blueprint category planets; for Live agents,
  // only build Planets for categories that have bound tools so empty agents show accurate counts.
  const categoryOrder: PlanetCategoryPreset[] = bundle.isDemo
    ? [...blueprint.planets]
    : blueprint.planets.filter((p) => toolsByCategory.has(p.category));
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
        radius: 0.78,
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

  // Normalize legacy compact blueprints (e.g. demo fixtures) to astronomical proportions
  const isLegacyCompact = blueprint.starRadius < 4.8;
  const effectiveStarRadius = isLegacyCompact
    ? Number((blueprint.starRadius * 2.15).toFixed(2))
    : blueprint.starRadius;
  const effectiveSkillBelt: BeltBlueprint = isLegacyCompact
    ? {
        ...blueprint.skillBelt,
        innerRadius: Number(
          Math.max(
            blueprint.skillBelt.innerRadius * 2.75,
            effectiveStarRadius * 2.25,
          ).toFixed(2),
        ),
        outerRadius: Number(
          Math.max(
            blueprint.skillBelt.outerRadius * 2.75,
            effectiveStarRadius * 2.25 + 5.5,
          ).toFixed(2),
        ),
      }
    : blueprint.skillBelt;

  // Compute safe non-overlapping semi-major axes outward from Skill Belt outerRadius
  let cursorRadius = effectiveSkillBelt.outerRadius + 4.2;
  const planets: PlanetDefinition[] = [];

  for (let i = 0; i < categoryOrder.length; i++) {
    const preset = categoryOrder[i]!;
    const effectiveRadius = isLegacyCompact
      ? Number(
          (preset.radius < 1.35
            ? preset.radius * 0.52
            : preset.radius > 1.7
              ? preset.radius * 0.78
              : preset.radius * 0.64
          ).toFixed(2),
        )
      : preset.radius;
    const planetId = `planet_${blueprint.systemId}_${preset.category
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")}`;
    const catTools = toolsByCategory.get(preset.category) ?? [];
    const satellites = buildSatellitesForPlanet(
      blueprint.systemId,
      planetId,
      effectiveRadius,
      catTools,
    );

    const maxMoonReach = satellites.reduce(
      (max, sat) => {
        const reach =
          sat.orbit.semiMajorAxis * (1 + sat.orbit.eccentricity) + sat.radius;
        return Math.max(max, reach);
      },
      effectiveRadius * (preset.hasRings ? 2.45 : 1.75),
    );

    const ecc = Math.max(0, Math.min(0.28, preset.eccentricity));
    const orbitGap = 2.4 + i * 1.25;
    // Guarantee periapsis = a * (1 - e) >= cursorRadius + maxMoonReach + orbitGap
    const minSemiMajor = (cursorRadius + maxMoonReach + orbitGap) / (1 - ecc);
    const semiMajorAxis = Number(
      Math.max(
        minSemiMajor,
        cursorRadius + maxMoonReach + orbitGap + 0.4,
      ).toFixed(2),
    );
    const apoapsis = semiMajorAxis * (1 + ecc);
    cursorRadius = apoapsis + maxMoonReach + 1.6 + i * 0.7;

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
      radius: effectiveRadius,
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
    cursorRadius + 5.5,
  );
  const adjustedRuleBeltBlueprint: BeltBlueprint = {
    ...blueprint.ruleBelt,
    innerRadius: Number(minRuleInner.toFixed(2)),
    outerRadius: Number(
      (
        minRuleInner + Math.max(8.5, ruleSpan * (isLegacyCompact ? 1.55 : 1))
      ).toFixed(2),
    ),
  };

  const skillBelt = mapSkillsToAsteroidBelt(
    blueprint.systemId,
    blueprint.seed,
    bundle.skills,
    effectiveSkillBelt,
  );
  const ruleBelt = mapRulesToAsteroidBelt(
    blueprint.systemId,
    blueprint.seed,
    bundle.rules,
    adjustedRuleBeltBlueprint,
  );

  const boundaryRadius = Number(
    Math.max(blueprint.boundaryRadius, ruleBelt.outerRadius + 6.5).toFixed(2),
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
      radius: effectiveStarRadius,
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
