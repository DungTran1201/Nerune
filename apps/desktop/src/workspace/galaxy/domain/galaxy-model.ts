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

export interface SystemOrbitDefinition {
  radius: number;
  inclination: number;
  orientation: number;
  spiralArmIndex: number;
  position: Vec3Coords;
  boundaryRadius: number;
}
