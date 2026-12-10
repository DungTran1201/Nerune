export interface Vec3Coords {
  x: number;
  y: number;
  z: number;
}

export interface OrbitDefinition {
  semiMajorAxis: number;
  eccentricity: number;
  /** Inclination in radians around X axis */
  inclination: number;
  /** Longitude of ascending node (Omega) in radians around Y axis */
  longitudeOfAscendingNode: number;
  /** Argument of periapsis (omega) in radians in the orbital plane */
  argumentOfPeriapsis: number;
  /** Orbital period in simulation seconds */
  orbitalPeriod: number;
  /** Initial mean anomaly M0 in radians [0, 2*PI) */
  initialMeanAnomaly: number;
}

export type GalacticZone =
  "inner-arm" | "mid-arm" | "outer-arm" | "transition-spur";

export interface GalaxyPlacement {
  systemId: string;
  armIndex: 0 | 1;
  zone: GalacticZone;
  baseAngle: number;
  galacticRadius: number;
  angularOffset: number;
  heightOffset: number;
  orbitalInclination: number;
  /** Differential angular speed omega(r) = vmax / sqrt(r^2 + coreRadius^2) */
  angularVelocity: number;
  layoutSeed: number;
}

export interface SystemOrbitDefinition {
  radius: number;
  inclination: number;
  orientation: number;
  spiralArmIndex: number;
  position: Vec3Coords;
  boundaryRadius: number;
  placement: GalaxyPlacement;
}

export interface GalaxyBounds {
  coreRadius: number;
  diskRadius: number;
  haloRadius: number;
  deepSpaceRadius: number;
  minInterSystemGap: number;
}
