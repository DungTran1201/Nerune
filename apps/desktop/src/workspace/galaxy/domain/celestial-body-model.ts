import type { AgentProfile } from "@vrm/platform-contracts";
import type { OrbitDefinition, Vec3Coords } from "./galaxy-model.js";
import type { GalaxyToolResource } from "./resource-bindings.js";

export type SpectralType = "O" | "B" | "A" | "F" | "G" | "K" | "M";

export type PlanetMaterialStyle =
  | "cyber-titanium"
  | "terracotta-archive"
  | "obsidian-relay"
  | "cryo-silicate"
  | "basalt-forge";

export type BeltLayoutPattern =
  | "single-ring"
  | "dual-stream"
  | "split-torus"
  | "fortress-arcs"
  | "inclined-ribbon";

export interface StarDefinition {
  id: string;
  profile: AgentProfile;
  spectralType: SpectralType;
  colorHex: string;
  emissiveHex: string;
  glowHex: string;
  radius: number;
  rotationPeriod: number;
  rotationDirection: 1 | -1;
  axialTilt: number;
  luminosity: number;
  isDemo: boolean;
}

export interface ToolSatelliteDefinition {
  id: string;
  toolId: string;
  name: string;
  tool: GalaxyToolResource;
  orbit: OrbitDefinition;
  radius: number;
  rotationPeriod: number;
  rotationDirection: 1 | -1;
  colorHex: string;
}

export interface PlanetDefinition {
  id: string;
  name: string;
  category: string;
  description: string;
  accentColor: string;
  secondaryColor: string;
  atmosphereColor: string;
  orbitColor: string;
  materialStyle: PlanetMaterialStyle;
  hasRings: boolean;
  ringColor?: string;
  tools: ToolSatelliteDefinition[];
  orbit: OrbitDefinition;
  radius: number;
  rotationPeriod: number;
  rotationDirection: 1 | -1;
  axialTilt: number;
}

export interface AsteroidBeltBandConfig {
  bandIndex: number;
  innerRadius: number;
  outerRadius: number;
  verticalThickness: number;
  inclination: number;
  angularOffset: number;
}

export interface AsteroidDefinition {
  id: string;
  resourceId: string;
  resourceType: "skill" | "rule";
  name: string;
  description?: string;
  category?: string;
  content: string;
  scope?: "global" | "agent";
  applicableAgentId?: string;
  priority?: number;
  skillSource?: string;
  pluginId?: string;
  pluginName?: string;
  version?: string;
  enabled: boolean;
  isDemo: boolean;
  bandIndex: number;
  orbitalRadius: number;
  orbitalAngle: number;
  orbitalSpeed: number;
  heightOffset: number;
  size: number;
  rotationSpeed: number;
  rotationAxis: Vec3Coords;
  colorHex: string;
  reflectivity: number;
}

export interface AsteroidBeltDefinition {
  id: string;
  type: "skills" | "rules";
  layoutPattern: BeltLayoutPattern;
  items: AsteroidDefinition[];
  bands: AsteroidBeltBandConfig[];
  innerRadius: number;
  outerRadius: number;
  inclination: number;
  density: number;
  baseColorHex: string;
  accentColorHex: string;
}
