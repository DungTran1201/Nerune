import type { OrbitDefinition, Vec3Coords } from "../domain/galaxy-model.js";

const TAU = Math.PI * 2;

export function wrapRadians(angle: number): number {
  const mod = angle % TAU;
  return mod < 0 ? mod + TAU : mod;
}

/**
 * Solves Kepler's Equation M = E - e * sin(E) for Eccentric Anomaly E
 * via Newton-Raphson iteration. Converges to < 1e-10 for e <= 0.85.
 */
export function solveKeplerEquation(
  meanAnomaly: number,
  eccentricity: number,
  iterations = 7,
): number {
  const e = Math.max(0, Math.min(0.85, eccentricity));
  const M = wrapRadians(meanAnomaly);
  if (e < 1e-6) return M;

  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < iterations; i++) {
    const f = E - e * Math.sin(E) - M;
    const fPrime = 1 - e * Math.cos(E);
    const delta = f / Math.max(1e-6, fPrime);
    E -= delta;
    if (Math.abs(delta) < 1e-10) break;
  }
  return E;
}

/**
 * Computes 3D Cartesian coordinates in the parent body's reference frame
 * from full Keplerian elements at a given simulation time (in seconds).
 */
export function computeKeplerPositionAtTime(
  orbit: OrbitDefinition,
  simulationTimeSeconds: number,
  out: Vec3Coords = { x: 0, y: 0, z: 0 },
): Vec3Coords {
  const period = Math.max(0.5, orbit.orbitalPeriod);
  const meanMotion = TAU / period;
  const M = orbit.initialMeanAnomaly + meanMotion * simulationTimeSeconds;
  return computeKeplerPositionAtMeanAnomaly(orbit, M, out);
}

export function computeKeplerPositionAtMeanAnomaly(
  orbit: OrbitDefinition,
  meanAnomaly: number,
  out: Vec3Coords = { x: 0, y: 0, z: 0 },
): Vec3Coords {
  const a = orbit.semiMajorAxis;
  const e = Math.max(0, Math.min(0.85, orbit.eccentricity));
  const E = solveKeplerEquation(meanAnomaly, e);

  // Orbital plane coordinates with parent focus at origin
  const orbX = a * (Math.cos(E) - e);
  const orbZ = a * Math.sqrt(1 - e * e) * Math.sin(E);

  // 1. Argument of periapsis (omega) in the orbital plane (rotation around Y)
  const cosW = Math.cos(orbit.argumentOfPeriapsis);
  const sinW = Math.sin(orbit.argumentOfPeriapsis);
  const wX = orbX * cosW - orbZ * sinW;
  const wZ = orbX * sinW + orbZ * cosW;

  // 2. Orbital inclination (i) around X axis
  const cosI = Math.cos(orbit.inclination);
  const sinI = Math.sin(orbit.inclination);
  const iY = -wZ * sinI;
  const iZ = wZ * cosI;

  // 3. Longitude of ascending node (Omega) around Y axis
  const cosO = Math.cos(orbit.longitudeOfAscendingNode);
  const sinO = Math.sin(orbit.longitudeOfAscendingNode);

  out.x = wX * cosO + iZ * sinO;
  out.y = iY;
  out.z = -wX * sinO + iZ * cosO;
  return out;
}

/**
 * Samples closed-loop points along a Keplerian orbit for Three.js LineLoop rendering.
 */
export function sampleKeplerOrbitPoints(
  orbit: OrbitDefinition,
  segments = 120,
): Vec3Coords[] {
  const pts: Vec3Coords[] = [];
  for (let i = 0; i < segments; i++) {
    const M = (i / segments) * TAU;
    pts.push(computeKeplerPositionAtMeanAnomaly(orbit, M));
  }
  return pts;
}

/**
 * Computes axial rotation angle from simulation time, period, and spin direction.
 */
export function computeAxialRotationAngle(
  rotationPeriod: number,
  direction: 1 | -1,
  simulationTimeSeconds: number,
): number {
  const period = Math.max(0.25, rotationPeriod);
  return wrapRadians((TAU / period) * direction * simulationTimeSeconds);
}
