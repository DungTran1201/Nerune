import type {
  AsteroidBeltDefinition,
  PlanetDefinition,
  StarDefinition,
} from "./celestial-body-model.js";
import type { GalaxyBounds, SystemOrbitDefinition } from "./galaxy-model.js";
import type {
  GalaxyRuleResource,
  GalaxySkillResource,
  GalaxyToolResource,
} from "./resource-bindings.js";

export interface StarSystemLayoutSignature {
  planetCount: number;
  satelliteCountsPerPlanet: number[];
  orbitBandProfile: string;
  skillBeltPattern: string;
  ruleBeltPattern: string;
  signatureKey: string;
}

export interface StarSystemDefinition {
  id: string;
  agentId: string;
  name: string;
  role: string;
  isDemo: boolean;
  star: StarDefinition;
  planets: PlanetDefinition[];
  skillBelt: AsteroidBeltDefinition;
  ruleBelt: AsteroidBeltDefinition;
  orbit: SystemOrbitDefinition;
  layoutType: string;
  seed: number;
  layoutSignature: StarSystemLayoutSignature;
  resources: {
    tools: GalaxyToolResource[];
    skills: GalaxySkillResource[];
    rules: GalaxyRuleResource[];
  };
}

export interface GalaxyDefinition {
  id: string;
  name: string;
  isDemo: boolean;
  bounds: GalaxyBounds;
  systems: StarSystemDefinition[];
}

export interface SpatialValidationIssue {
  systemId: string;
  code:
    | "star_belt_overlap"
    | "belt_planet_overlap"
    | "planet_orbit_overlap"
    | "moon_clearance_exceeded"
    | "planet_outer_belt_overlap"
    | "outer_belt_boundary_exceeded"
    | "asteroid_out_of_belt";
  message: string;
}

export function computePlanetSatelliteEnvelope(
  planet: PlanetDefinition,
): number {
  if (planet.tools.length === 0) {
    return planet.radius * (planet.hasRings ? 2.1 : 1.4);
  }
  let maxReach = planet.radius * (planet.hasRings ? 2.1 : 1.4);
  for (const sat of planet.tools) {
    const apoapsis =
      sat.orbit.semiMajorAxis * (1 + sat.orbit.eccentricity) + sat.radius;
    if (apoapsis > maxReach) maxReach = apoapsis;
  }
  return maxReach;
}

/**
 * Verifies strict astronomical containment and safe clearances from inside out:
 * Star -> Inner Skill Belt -> Planet + Moon Orbits -> Outer Rule Belt -> System Boundary.
 */
export function validateStarSystemClearance(
  system: StarSystemDefinition,
): SpatialValidationIssue[] {
  const issues: SpatialValidationIssue[] = [];

  if (system.star.radius >= system.skillBelt.innerRadius) {
    issues.push({
      systemId: system.id,
      code: "star_belt_overlap",
      message: `Star radius (${system.star.radius}) overlaps skill belt innerRadius (${system.skillBelt.innerRadius})`,
    });
  }

  for (const ast of system.skillBelt.items) {
    if (
      ast.orbitalRadius < system.skillBelt.innerRadius - 0.01 ||
      ast.orbitalRadius > system.skillBelt.outerRadius + 0.01
    ) {
      issues.push({
        systemId: system.id,
        code: "asteroid_out_of_belt",
        message: `Skill asteroid ${ast.resourceId} radius (${ast.orbitalRadius}) outside [${system.skillBelt.innerRadius}, ${system.skillBelt.outerRadius}]`,
      });
    }
  }

  for (const ast of system.ruleBelt.items) {
    if (
      ast.orbitalRadius < system.ruleBelt.innerRadius - 0.01 ||
      ast.orbitalRadius > system.ruleBelt.outerRadius + 0.01
    ) {
      issues.push({
        systemId: system.id,
        code: "asteroid_out_of_belt",
        message: `Rule asteroid ${ast.resourceId} radius (${ast.orbitalRadius}) outside [${system.ruleBelt.innerRadius}, ${system.ruleBelt.outerRadius}]`,
      });
    }
  }

  const sortedPlanets = [...system.planets].sort(
    (a, b) => a.orbit.semiMajorAxis - b.orbit.semiMajorAxis,
  );

  for (let i = 0; i < sortedPlanets.length; i++) {
    const planet = sortedPlanets[i]!;
    const envelope = computePlanetSatelliteEnvelope(planet);
    const periapsis =
      planet.orbit.semiMajorAxis * (1 - planet.orbit.eccentricity);
    const apoapsis =
      planet.orbit.semiMajorAxis * (1 + planet.orbit.eccentricity);

    if (periapsis - envelope <= system.skillBelt.outerRadius) {
      issues.push({
        systemId: system.id,
        code: "belt_planet_overlap",
        message: `Planet ${planet.id} inner envelope (${(periapsis - envelope).toFixed(2)}) overlaps skill belt (${system.skillBelt.outerRadius})`,
      });
    }

    if (apoapsis + envelope >= system.ruleBelt.innerRadius) {
      issues.push({
        systemId: system.id,
        code: "planet_outer_belt_overlap",
        message: `Planet ${planet.id} outer envelope (${(apoapsis + envelope).toFixed(2)}) overlaps rule belt (${system.ruleBelt.innerRadius})`,
      });
    }

    if (i > 0) {
      const prev = sortedPlanets[i - 1]!;
      const prevEnvelope = computePlanetSatelliteEnvelope(prev);
      const prevOuter =
        prev.orbit.semiMajorAxis * (1 + prev.orbit.eccentricity) + prevEnvelope;
      const currInner = periapsis - envelope;
      if (prevOuter >= currInner) {
        issues.push({
          systemId: system.id,
          code: "planet_orbit_overlap",
          message: `Planet ${prev.id} outer reach (${prevOuter.toFixed(2)}) collides with ${planet.id} inner reach (${currInner.toFixed(2)})`,
        });
      }
    }

    // Moon clearance relative to adjacent planet gap
    for (const sat of planet.tools) {
      const satReach =
        sat.orbit.semiMajorAxis * (1 + sat.orbit.eccentricity) + sat.radius;
      if (satReach <= planet.radius * 1.15) {
        issues.push({
          systemId: system.id,
          code: "moon_clearance_exceeded",
          message: `Moon ${sat.id} too close to planet ${planet.id} surface`,
        });
      }
    }
  }

  if (system.ruleBelt.outerRadius >= system.orbit.boundaryRadius) {
    issues.push({
      systemId: system.id,
      code: "outer_belt_boundary_exceeded",
      message: `Rule belt outerRadius (${system.ruleBelt.outerRadius}) exceeds system boundary (${system.orbit.boundaryRadius})`,
    });
  }

  return issues;
}

export function validateGalaxyLayoutUniqueness(
  systems: readonly StarSystemDefinition[],
): string[] {
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const sys of systems) {
    const key = sys.layoutSignature.signatureKey;
    const prev = seen.get(key);
    if (prev) {
      duplicates.push(
        `Systems "${prev}" and "${sys.id}" share identical layoutSignature (${key})`,
      );
    } else {
      seen.set(key, sys.id);
    }
  }
  return duplicates;
}

export interface GalacticSpacingIssue {
  systemA: string;
  systemB: string;
  distance: number;
  requiredDistance: number;
}

/**
 * Validates that every pair of Star Systems maintains at least
 * `systemA.boundaryRadius + systemB.boundaryRadius + minimumGap` separation
 * and lies strictly inside the Andromeda Galactic Disk bounds.
 */
export function validateGalaxySpatialDistribution(
  galaxy: GalaxyDefinition,
  minimumGap = galaxy.bounds.minInterSystemGap,
): { spacingIssues: GalacticSpacingIssue[]; outOfBoundsSystems: string[] } {
  const spacingIssues: GalacticSpacingIssue[] = [];
  const outOfBoundsSystems: string[] = [];

  for (const sys of galaxy.systems) {
    const r = Math.hypot(
      sys.orbit.position.x,
      sys.orbit.position.y,
      sys.orbit.position.z,
    );
    if (r + sys.orbit.boundaryRadius > galaxy.bounds.diskRadius + 120) {
      outOfBoundsSystems.push(sys.id);
    }
  }

  for (let i = 0; i < galaxy.systems.length; i++) {
    for (let j = i + 1; j < galaxy.systems.length; j++) {
      const a = galaxy.systems[i]!;
      const b = galaxy.systems[j]!;
      const dist = Math.hypot(
        a.orbit.position.x - b.orbit.position.x,
        a.orbit.position.y - b.orbit.position.y,
        a.orbit.position.z - b.orbit.position.z,
      );
      const required =
        a.orbit.boundaryRadius + b.orbit.boundaryRadius + minimumGap;
      if (dist < required) {
        spacingIssues.push({
          systemA: a.id,
          systemB: b.id,
          distance: Number(dist.toFixed(2)),
          requiredDistance: Number(required.toFixed(2)),
        });
      }
    }
  }

  return { spacingIssues, outOfBoundsSystems };
}
