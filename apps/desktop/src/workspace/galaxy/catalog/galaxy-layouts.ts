import type {
  AsteroidBeltBandConfig,
  AsteroidBeltDefinition,
  AsteroidDefinition,
  BeltLayoutPattern,
  SpectralType,
} from "../domain/celestial-body-model.js";
import type {
  GalacticZone,
  GalaxyBounds,
  GalaxyPlacement,
  Vec3Coords,
} from "../domain/galaxy-model.js";
import type {
  GalaxyRuleResource,
  GalaxySkillResource,
} from "../domain/resource-bindings.js";

/**
 * Deterministic 32-bit FNV-1a hash for stable resourceId -> asteroid geometry/orbit seeding.
 */
export function hashStringToUint32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG.
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SpectralStarStyle {
  spectralType: SpectralType;
  colorHex: string;
  emissiveHex: string;
  glowHex: string;
  luminosity: number;
}

export const SPECTRAL_STAR_STYLES: Record<SpectralType, SpectralStarStyle> = {
  O: {
    spectralType: "O",
    colorHex: "#bfdbfe",
    emissiveHex: "#60a5fa",
    glowHex: "rgba(96, 165, 250, 0.92)",
    luminosity: 2.6,
  },
  B: {
    spectralType: "B",
    colorHex: "#dbeafe",
    emissiveHex: "#38bdf8",
    glowHex: "rgba(56, 189, 248, 0.9)",
    luminosity: 2.35,
  },
  A: {
    spectralType: "A",
    colorHex: "#f0f9ff",
    emissiveHex: "#7dd3fc",
    glowHex: "rgba(125, 211, 252, 0.88)",
    luminosity: 2.1,
  },
  F: {
    spectralType: "F",
    colorHex: "#fef9c3",
    emissiveHex: "#fde047",
    glowHex: "rgba(253, 224, 71, 0.86)",
    luminosity: 1.9,
  },
  G: {
    spectralType: "G",
    colorHex: "#fef3c7",
    emissiveHex: "#fbbf24",
    glowHex: "rgba(251, 191, 36, 0.88)",
    luminosity: 1.85,
  },
  K: {
    spectralType: "K",
    colorHex: "#fed7aa",
    emissiveHex: "#f59e0b",
    glowHex: "rgba(245, 158, 11, 0.84)",
    luminosity: 1.65,
  },
  M: {
    spectralType: "M",
    colorHex: "#fecaca",
    emissiveHex: "#f87171",
    glowHex: "rgba(248, 113, 113, 0.82)",
    luminosity: 1.45,
  },
};

export interface BeltBlueprint {
  pattern: BeltLayoutPattern;
  innerRadius: number;
  outerRadius: number;
  inclination: number;
  density: number;
  baseColorHex: string;
  accentColorHex: string;
  bandCount: 1 | 2 | 3;
}

export function buildBeltBands(
  blueprint: BeltBlueprint,
): AsteroidBeltBandConfig[] {
  const span = blueprint.outerRadius - blueprint.innerRadius;
  const bands: AsteroidBeltBandConfig[] = [];
  if (blueprint.bandCount === 1) {
    bands.push({
      bandIndex: 0,
      innerRadius: blueprint.innerRadius,
      outerRadius: blueprint.outerRadius,
      verticalThickness: span * 0.28,
      inclination: blueprint.inclination,
      angularOffset: 0,
    });
    return bands;
  }

  const gap = span * 0.14;
  const bandWidth =
    (span - gap * (blueprint.bandCount - 1)) / blueprint.bandCount;
  for (let i = 0; i < blueprint.bandCount; i++) {
    const start = blueprint.innerRadius + i * (bandWidth + gap);
    bands.push({
      bandIndex: i,
      innerRadius: Number(start.toFixed(2)),
      outerRadius: Number((start + bandWidth).toFixed(2)),
      verticalThickness: span * (0.2 + i * 0.06),
      inclination: blueprint.inclination + (i % 2 === 0 ? 0.03 : -0.04),
      angularOffset: i * (Math.PI / blueprint.bandCount),
    });
  }
  return bands;
}

/**
 * Generates stable, resourceId-seeded AsteroidDefinitions for Skills (Inner Belt)
 * so adding/removing one skill never randomizes or moves sibling asteroids.
 */
export function mapSkillsToAsteroidBelt(
  systemId: string,
  systemSeed: number,
  skills: readonly GalaxySkillResource[],
  blueprint: BeltBlueprint,
): AsteroidBeltDefinition {
  const bands = buildBeltBands(blueprint);
  const items: AsteroidDefinition[] = skills.map((skill) => {
    const itemSeed =
      hashStringToUint32(`${systemId}:skill:${skill.id}`) ^ systemSeed;
    const rng = createSeededRng(itemSeed);
    const bandIndex = Math.floor(rng() * bands.length);
    const band = bands[bandIndex]!;
    const orbitalRadius =
      band.innerRadius +
      rng() * Math.max(0.15, band.outerRadius - band.innerRadius);
    const orbitalAngle = rng() * Math.PI * 2;
    const heightOffset = (rng() - 0.5) * band.verticalThickness;
    const size = skill.enabled ? 0.28 + rng() * 0.2 : 0.2 + rng() * 0.12;
    const orbitalSpeed =
      (0.14 + rng() * 0.12) * (bandIndex % 2 === 0 ? 1 : 0.86);
    const rotationSpeed = (0.55 + rng() * 1.15) * (rng() > 0.5 ? 1 : -1);

    const ax = rng() - 0.5;
    const ay = rng() + 0.25;
    const az = rng() - 0.5;
    const len = Math.hypot(ax, ay, az) || 1;

    return {
      id: `ast_skill_${systemId}_${skill.id}`,
      resourceId: skill.id,
      resourceType: "skill",
      name: skill.name,
      description: skill.description,
      category: skill.category,
      content: skill.content,
      skillSource: skill.skillSource,
      pluginId: skill.pluginId,
      pluginName: skill.pluginName,
      version: skill.version,
      enabled: skill.enabled,
      isDemo: skill.isDemo,
      bandIndex,
      orbitalRadius: Number(orbitalRadius.toFixed(3)),
      orbitalAngle: Number(orbitalAngle.toFixed(4)),
      orbitalSpeed: Number(orbitalSpeed.toFixed(4)),
      heightOffset: Number(heightOffset.toFixed(3)),
      size: Number(size.toFixed(3)),
      rotationSpeed: Number(rotationSpeed.toFixed(3)),
      rotationAxis: { x: ax / len, y: ay / len, z: az / len },
      colorHex: skill.enabled ? blueprint.baseColorHex : "#64748b",
      reflectivity: skill.enabled ? 0.48 + rng() * 0.25 : 0.22,
    };
  });

  return {
    id: `${systemId}_skill_belt`,
    type: "skills",
    layoutPattern: blueprint.pattern,
    items,
    bands,
    innerRadius: blueprint.innerRadius,
    outerRadius: blueprint.outerRadius,
    inclination: blueprint.inclination,
    density: blueprint.density,
    baseColorHex: blueprint.baseColorHex,
    accentColorHex: blueprint.accentColorHex,
  };
}

/**
 * Generates stable, resourceId-seeded AsteroidDefinitions for Rules (Outer Belt).
 * Visually and structurally differentiates Global Rules from Agent-Specific Rules.
 */
export function mapRulesToAsteroidBelt(
  systemId: string,
  systemSeed: number,
  rules: readonly GalaxyRuleResource[],
  blueprint: BeltBlueprint,
): AsteroidBeltDefinition {
  const bands = buildBeltBands(blueprint);
  const items: AsteroidDefinition[] = rules.map((rule) => {
    const itemSeed =
      hashStringToUint32(`${systemId}:rule:${rule.id}`) ^ systemSeed;
    const rng = createSeededRng(itemSeed);

    // Global rules occupy the outermost defensive band; agent-specific rules sit in the inner-outer band
    const bandIndex =
      bands.length > 1
        ? rule.scope === "global"
          ? bands.length - 1
          : Math.min(bands.length - 2, Math.floor(rng() * (bands.length - 1)))
        : 0;
    const band = bands[bandIndex]!;
    const orbitalRadius =
      band.innerRadius +
      rng() * Math.max(0.2, band.outerRadius - band.innerRadius);
    const orbitalAngle =
      blueprint.pattern === "fortress-arcs"
        ? (rule.scope === "global" ? 0 : Math.PI) + (rng() - 0.5) * 2.1
        : rng() * Math.PI * 2;
    const heightOffset = (rng() - 0.5) * band.verticalThickness;

    // Global rules are larger crystalline/octahedral sentinels; agent rules are tighter perimeter shards
    const baseSize =
      rule.scope === "global" ? 0.55 + rng() * 0.23 : 0.36 + rng() * 0.18;
    const size = rule.enabled ? baseSize : baseSize * 0.72;
    const orbitalSpeed =
      (0.045 + rng() * 0.045) * (rule.scope === "global" ? -1 : 1);
    const rotationSpeed = (0.35 + rng() * 0.85) * (rng() > 0.5 ? 1 : -1);

    const ax = rng() - 0.5;
    const ay = rng() + 0.35;
    const az = rng() - 0.5;
    const len = Math.hypot(ax, ay, az) || 1;

    return {
      id: `ast_rule_${systemId}_${rule.id}`,
      resourceId: rule.id,
      resourceType: "rule",
      name: rule.name,
      content: rule.content,
      scope: rule.scope,
      applicableAgentId: rule.applicableAgentId,
      priority: rule.priority,
      enabled: rule.enabled,
      isDemo: rule.isDemo,
      bandIndex,
      orbitalRadius: Number(orbitalRadius.toFixed(3)),
      orbitalAngle: Number(orbitalAngle.toFixed(4)),
      orbitalSpeed: Number(orbitalSpeed.toFixed(4)),
      heightOffset: Number(heightOffset.toFixed(3)),
      size: Number(size.toFixed(3)),
      rotationSpeed: Number(rotationSpeed.toFixed(3)),
      rotationAxis: { x: ax / len, y: ay / len, z: az / len },
      colorHex: !rule.enabled
        ? "#475569"
        : rule.scope === "global"
          ? blueprint.accentColorHex
          : blueprint.baseColorHex,
      reflectivity: rule.scope === "global" ? 0.78 : 0.45,
    };
  });

  return {
    id: `${systemId}_rule_belt`,
    type: "rules",
    layoutPattern: blueprint.pattern,
    items,
    bands,
    innerRadius: blueprint.innerRadius,
    outerRadius: blueprint.outerRadius,
    inclination: blueprint.inclination,
    density: blueprint.density,
    baseColorHex: blueprint.baseColorHex,
    accentColorHex: blueprint.accentColorHex,
  };
}

export const ANDROMEDA_SPIRAL_R0 = 155;
export const ANDROMEDA_SPIRAL_B = 0.29;
export const ANDROMEDA_ARM_COUNT = 2;
export const ANDROMEDA_VMAX = 14.0;
export const ANDROMEDA_CORE_SOFTENING = 240;

export const ANDROMEDA_GALAXY_BOUNDS: GalaxyBounds = {
  coreRadius: 210,
  diskRadius: 2650,
  haloRadius: 3650,
  deepSpaceRadius: 7200,
  minInterSystemGap: 140,
};

/**
 * Logarithmic spiral radius: r(theta) = r0 * exp(b * theta)
 */
export function computeLogarithmicSpiralRadius(theta: number): number {
  return ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);
}

/**
 * Inverse logarithmic spiral angle for a desired galactic radius r.
 */
export function computeLogarithmicSpiralAngleForRadius(radius: number): number {
  const safeR = Math.max(ANDROMEDA_SPIRAL_R0, radius);
  return Math.log(safeR / ANDROMEDA_SPIRAL_R0) / ANDROMEDA_SPIRAL_B;
}

/**
 * Differential galactic angular speed: omega(r) = vmax / sqrt(r^2 + coreRadius^2)
 */
export function computeDifferentialGalacticOmega(radius: number): number {
  return (
    ANDROMEDA_VMAX /
    Math.sqrt(
      radius * radius + ANDROMEDA_CORE_SOFTENING * ANDROMEDA_CORE_SOFTENING,
    )
  );
}

const GALACTIC_RING_RADII = [420, 810, 1210, 1620, 2040, 2470];

/**
 * Computes deterministic non-overlapping 3D Andromeda coordinates along two
 * logarithmic spiral arms (k = 0, 1) with wide radial band separation so
 * differential rotation never causes Star Systems to collide.
 */
export function computeGalacticSpiralPosition(
  systemId: string,
  index: number,
  seed: number,
): {
  position: Vec3Coords;
  radius: number;
  inclination: number;
  orientation: number;
  spiralArmIndex: number;
  placement: GalaxyPlacement;
} {
  const armIndex = (index % ANDROMEDA_ARM_COUNT) as 0 | 1;
  const bandIdx = Math.floor(index / ANDROMEDA_ARM_COUNT);
  const galacticRadius =
    bandIdx < GALACTIC_RING_RADII.length
      ? GALACTIC_RING_RADII[bandIdx]!
      : 2470 + (bandIdx - GALACTIC_RING_RADII.length + 1) * 430;

  const armBaseOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
  const spiralTheta = computeLogarithmicSpiralAngleForRadius(galacticRadius);

  // Subtle deterministic transition-spur offset for selected outer/mid systems
  const zone: GalacticZone =
    bandIdx === 0
      ? "inner-arm"
      : bandIdx === 3
        ? "transition-spur"
        : bandIdx >= 4
          ? "outer-arm"
          : "mid-arm";

  const angularOffset =
    zone === "transition-spur"
      ? armIndex === 0
        ? 0.24
        : -0.2
      : ((index % 3) - 1) * 0.04;

  const baseAngle = armBaseOffset + spiralTheta;
  const heightOffset = Number(
    (
      Math.sin(index * 1.85 + armIndex * 1.1) *
      (26 + Math.min(34, bandIdx * 6))
    ).toFixed(2),
  );
  const orbitalInclination = Number((((index % 5) - 2) * 0.022).toFixed(4));
  const angularVelocity = Number(
    computeDifferentialGalacticOmega(galacticRadius).toFixed(6),
  );

  const placement: GalaxyPlacement = {
    systemId,
    armIndex,
    zone,
    baseAngle: Number(baseAngle.toFixed(4)),
    galacticRadius: Number(galacticRadius.toFixed(2)),
    angularOffset: Number(angularOffset.toFixed(4)),
    heightOffset,
    orbitalInclination,
    angularVelocity,
    layoutSeed: seed,
  };

  const position = computeGalacticPositionAtTime(placement, 0);

  return {
    position,
    radius: placement.galacticRadius,
    inclination: orbitalInclination,
    orientation: Number((baseAngle + angularOffset).toFixed(4)),
    spiralArmIndex: armIndex,
    placement,
  };
}

/**
 * Evaluates a Star System's world coordinates at simulationTimeSeconds under
 * differential galactic rotation: angle(t) = initialAngle + omega(r) * t.
 */
export function computeGalacticPositionAtTime(
  placement: GalaxyPlacement,
  simulationTimeSeconds: number,
  out: Vec3Coords = { x: 0, y: 0, z: 0 },
): Vec3Coords {
  const angle =
    placement.baseAngle +
    placement.angularOffset +
    placement.angularVelocity * simulationTimeSeconds;
  const r = placement.galacticRadius;
  const x = r * Math.cos(angle);
  const z = r * Math.sin(angle);
  const y =
    placement.heightOffset +
    r * Math.sin(placement.orbitalInclination) * Math.sin(angle);

  out.x = Number(x.toFixed(2));
  out.y = Number(y.toFixed(2));
  out.z = Number(z.toFixed(2));
  return out;
}
