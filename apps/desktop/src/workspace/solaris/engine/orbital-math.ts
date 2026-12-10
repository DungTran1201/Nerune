import type {
  SolarisOrbitConfig,
  SolarisSatelliteOrbitConfig,
} from "@vrm/platform-contracts";

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

const TAU = Math.PI * 2;

export function wrapPhase(phase: number): number {
  const mod = phase % TAU;
  return mod < 0 ? mod + TAU : mod;
}

export function advancePhase(
  currentPhase: number,
  angularSpeed: number,
  multiplier: number,
  dt: number,
): number {
  if (!Number.isFinite(dt) || dt <= 0) return wrapPhase(currentPhase);
  return wrapPhase(currentPhase + angularSpeed * multiplier * dt);
}

/**
 * Computes 3D elliptical orbital coordinates rotated by inclination (X)
 * and ascending node (Y). Does not depend on axial self-rotation.
 */
export function computeEllipticalOrbitPosition(
  orbit: SolarisOrbitConfig,
  phase: number,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const a = orbit.semiMajorAxis;
  const e = Math.max(0, Math.min(0.85, orbit.eccentricity));
  const b = a * Math.sqrt(1 - e * e);

  // Focal offset so the Sun sits at one focus of the stylized ellipse
  const localX = a * Math.cos(phase) - a * e;
  const localZ = b * Math.sin(phase);

  // Rotate around X by inclination
  const cosInc = Math.cos(orbit.inclination);
  const sinInc = Math.sin(orbit.inclination);
  const incY = -localZ * sinInc;
  const incZ = localZ * cosInc;

  // Rotate around Y by ascendingNode
  const cosAsc = Math.cos(orbit.ascendingNode);
  const sinAsc = Math.sin(orbit.ascendingNode);

  out.x = localX * cosAsc + incZ * sinAsc;
  out.y = incY;
  out.z = -localX * sinAsc + incZ * cosAsc;
  return out;
}

/**
 * Computes local satellite coordinates relative to its parent PlanetPositionAnchor.
 */
export function computeSatelliteOrbitPosition(
  sat: SolarisSatelliteOrbitConfig,
  phase: number,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const r = sat.orbitRadius;
  const localX = r * Math.cos(phase);
  const localZ = r * Math.sin(phase);

  const cosInc = Math.cos(sat.inclination);
  const sinInc = Math.sin(sat.inclination);
  const incY = -localZ * sinInc;
  const incZ = localZ * cosInc;

  const cosAsc = Math.cos(sat.ascendingNode);
  const sinAsc = Math.sin(sat.ascendingNode);

  out.x = localX * cosAsc + incZ * sinAsc;
  out.y = incY;
  out.z = -localX * sinAsc + incZ * cosAsc;
  return out;
}

export function sampleOrbitPathPoints(
  orbit: SolarisOrbitConfig,
  segments = 128,
): Vec3Like[] {
  const pts: Vec3Like[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * TAU;
    pts.push(computeEllipticalOrbitPosition(orbit, theta));
  }
  return pts;
}

export function sampleSatelliteOrbitPoints(
  sat: SolarisSatelliteOrbitConfig,
  segments = 72,
): Vec3Like[] {
  const pts: Vec3Like[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * TAU;
    pts.push(computeSatelliteOrbitPosition(sat, theta));
  }
  return pts;
}
