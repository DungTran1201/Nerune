import * as THREE from "three";
import type { GalaxyBounds } from "../domain/galaxy-model.js";
import type { GalaxyDefinition } from "../domain/star-system-model.js";
import { AndromedaGalaxy } from "./AndromedaGalaxy.js";
import { SharedCelestialResources } from "./CelestialBody.js";
import { GalaxyLighting } from "./GalaxyLighting.js";
import { resolveSystemLODPolicy } from "./GalaxyLOD.js";
import { HyperspaceTunnel } from "./HyperspaceTunnel.js";
import { LocalDeepSpace } from "./LocalDeepSpace.js";
import type {
  GalaxyEnvironmentMode,
  GalaxyQualityLevel,
  GalaxySimulationControls,
  GalaxyViewMode,
} from "./galaxy-types.js";
import { StarSystemScene } from "./StarSystemScene.js";

/**
 * Manages the unified Three.js Scene graph containing two strictly separated spatial environments
 * connected by a GPU Hyperspace Tunnel:
 * 1. Galaxy Environment: AndromedaGalaxy (78k+ points in Balanced) + 11 Star Systems + Galactic Orbits
 * 2. Hyperspace Tunnel: GPU vertex-shader directional star streaks aligned with camera travel vector
 * 3. Local Deep Space Environment: 3-tier LocalDeepSpace starfield + isolated origin-rebased Star System
 */
export class GalaxyScene {
  public readonly scene = new THREE.Scene();
  public readonly andromeda: AndromedaGalaxy;
  public readonly localSpace: LocalDeepSpace;
  public readonly hyperspace: HyperspaceTunnel;
  public readonly lighting: GalaxyLighting;
  public readonly sharedResources: SharedCelestialResources;
  public readonly systems = new Map<string, StarSystemScene>();
  public readonly bounds: GalaxyBounds;

  private environmentMode: GalaxyEnvironmentMode = "galaxy";
  private readonly systemsGroup = new THREE.Group();
  private readonly galacticOrbitLines = new Map<string, THREE.LineLoop>();
  private readonly tempVec = new THREE.Vector3();
  private readonly tempFocusedVec = new THREE.Vector3();

  constructor(
    galaxy: GalaxyDefinition,
    qualityLevel: GalaxyQualityLevel = "balanced",
  ) {
    this.scene.name = "AndromedaAgentGalaxyScene";
    this.systemsGroup.name = "StarSystemsRoot";
    this.bounds = { ...galaxy.bounds };

    this.sharedResources = new SharedCelestialResources();
    this.andromeda = new AndromedaGalaxy(3102026, qualityLevel);
    this.localSpace = new LocalDeepSpace(qualityLevel);
    this.hyperspace = new HyperspaceTunnel(qualityLevel);
    this.lighting = new GalaxyLighting();

    this.scene.add(
      this.andromeda.group,
      this.localSpace.group,
      this.hyperspace.group,
      this.lighting.group,
      this.systemsGroup,
    );

    this.rebuildSystems(galaxy);
  }

  public getEnvironmentMode(): GalaxyEnvironmentMode {
    return this.environmentMode;
  }

  public setQualityLevel(level: GalaxyQualityLevel): void {
    this.andromeda.setQualityLevel(level);
    this.localSpace.setQualityLevel(level);
    this.hyperspace.setQualityLevel(level);
  }

  public setPixelRatio(dpr: number): void {
    this.andromeda.setPixelRatio(dpr);
    this.localSpace.setPixelRatio(dpr);
  }

  public rebuildSystems(galaxy: GalaxyDefinition): void {
    for (const sysScene of this.systems.values()) {
      this.systemsGroup.remove(sysScene.root);
      sysScene.dispose();
    }
    this.systems.clear();

    for (const line of this.galacticOrbitLines.values()) {
      this.systemsGroup.remove(line);
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.galacticOrbitLines.clear();

    for (const sysDef of galaxy.systems) {
      this.addSystemScene(sysDef);
    }
  }

  private addSystemScene(sysDef: GalaxyDefinition["systems"][number]): void {
    const sysScene = new StarSystemScene(sysDef, this.sharedResources);
    this.systems.set(sysDef.id, sysScene);
    this.systemsGroup.add(sysScene.root);
    this.buildGalacticOrbitPath(sysScene);
  }

  private removeSystemScene(systemId: string): void {
    const existing = this.systems.get(systemId);
    if (existing) {
      this.systemsGroup.remove(existing.root);
      existing.dispose();
      this.systems.delete(systemId);
    }
    const line = this.galacticOrbitLines.get(systemId);
    if (line) {
      this.systemsGroup.remove(line);
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
      this.galacticOrbitLines.delete(systemId);
    }
  }

  private buildGalacticOrbitPath(sysScene: StarSystemScene): void {
    const p = sysScene.definition.orbit.placement;
    const pts: THREE.Vector3[] = [];
    const segs = 128;
    for (let i = 0; i < segs; i++) {
      const angle = (i / segs) * Math.PI * 2;
      const x = p.galacticRadius * Math.cos(angle);
      const z = p.galacticRadius * Math.sin(angle);
      const y =
        p.heightOffset +
        p.galacticRadius * Math.sin(p.orbitalInclination) * Math.sin(angle);
      pts.push(new THREE.Vector3(x, y, z));
    }

    const geom = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(sysScene.definition.star.colorHex),
      transparent: true,
      opacity: 0.14,
    });
    const loop = new THREE.LineLoop(geom, mat);
    loop.name = `GalacticOrbit_${sysScene.definition.id}`;
    this.systemsGroup.add(loop);
    this.galacticOrbitLines.set(sysScene.definition.id, loop);
  }

  private structuralSystemChanged(
    prev: GalaxyDefinition["systems"][number],
    next: GalaxyDefinition["systems"][number],
  ): boolean {
    if (
      prev.name !== next.name ||
      prev.role !== next.role ||
      prev.star.profile.name !== next.star.profile.name ||
      prev.star.colorHex !== next.star.colorHex ||
      prev.layoutSignature.planetCount !== next.layoutSignature.planetCount ||
      prev.layoutSignature.orbitBandProfile !==
        next.layoutSignature.orbitBandProfile ||
      prev.layoutSignature.satelliteCountsPerPlanet.join(",") !==
        next.layoutSignature.satelliteCountsPerPlanet.join(",") ||
      prev.orbit.position.x !== next.orbit.position.x ||
      prev.orbit.position.y !== next.orbit.position.y ||
      prev.orbit.position.z !== next.orbit.position.z
    ) {
      return true;
    }
    for (let i = 0; i < next.planets.length; i++) {
      const np = next.planets[i]!;
      const pp = prev.planets[i];
      if (!pp || pp.id !== np.id || pp.tools.length !== np.tools.length) {
        return true;
      }
      for (let j = 0; j < np.tools.length; j++) {
        const nt = np.tools[j]!;
        const pt = pp.tools[j];
        if (
          !pt ||
          pt.toolId !== nt.toolId ||
          pt.name !== nt.name ||
          pt.tool.status !== nt.tool.status ||
          pt.tool.enabled !== nt.tool.enabled
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Synchronizes updated GalaxyDefinition incrementally without tearing down
   * unaffected Star Systems or recreating WebGLRenderer.
   */
  public syncGalaxyData(nextGalaxy: GalaxyDefinition): void {
    const nextById = new Map(nextGalaxy.systems.map((s) => [s.id, s]));

    for (const existingId of [...this.systems.keys()]) {
      if (!nextById.has(existingId)) {
        this.removeSystemScene(existingId);
      }
    }

    for (const nextSys of nextGalaxy.systems) {
      const existing = this.systems.get(nextSys.id);
      if (!existing) {
        this.addSystemScene(nextSys);
        continue;
      }

      if (this.structuralSystemChanged(existing.definition, nextSys)) {
        const wasRebased = existing.isLocalRebased();
        this.removeSystemScene(nextSys.id);
        this.addSystemScene(nextSys);
        if (wasRebased) {
          this.systems.get(nextSys.id)?.setLocalRebaseActive(true);
        }
      } else {
        existing.syncBelts(nextSys.skillBelt, nextSys.ruleBelt);
      }
    }
  }

  public applyLODAndFocus(params: {
    mode: GalaxyViewMode;
    environmentMode?: GalaxyEnvironmentMode;
    galaxyFade?: number;
    nonTargetSystemsFade?: number;
    localSpaceFade?: number;
    localSystemReveal?: number;
    focusedSystemId: string | null;
    selectedPlanetId: string | null;
    selectedSatelliteId: string | null;
    selectedAsteroidResourceId: string | null;
    selectedAsteroidBeltType: "skills" | "rules" | null;
    hoveredKind: string | null;
    hoveredSystemId: string | null;
    hoveredId: string | null;
    controls: GalaxySimulationControls;
  }): void {
    const envMode =
      params.environmentMode ??
      (params.mode === "overview" || params.mode === "arm"
        ? "galaxy"
        : "local");
    this.environmentMode = envMode;

    const galaxyFade = params.galaxyFade ?? (envMode === "local" ? 0 : 1);
    const localSpaceFade =
      params.localSpaceFade ?? (envMode === "local" ? 1 : 0);
    const nonTargetFade =
      params.nonTargetSystemsFade ?? (envMode === "local" ? 0 : 1);
    const targetLocalReveal = params.localSystemReveal ?? 1;

    this.andromeda.setFadeFactor(galaxyFade);
    this.andromeda.setSpiralArmsVisible(params.controls.showSpiralArms);
    this.andromeda.setNebulaVisible(params.controls.showNebula);
    this.andromeda.setStarfieldVisible(params.controls.showStarfield);

    this.localSpace.setFadeFactor(localSpaceFade);

    for (const line of this.galacticOrbitLines.values()) {
      line.visible =
        envMode === "galaxy" &&
        galaxyFade > 0.15 &&
        params.controls.showSystemOrbits &&
        (params.mode === "overview" || params.mode === "arm");
    }

    const isolateFocusedSystem = envMode === "local";
    const inHyperspace = envMode === "hyperspace";

    const focusedSys = params.focusedSystemId
      ? this.systems.get(params.focusedSystemId)
      : null;

    if (focusedSys) {
      focusedSys.getSystemWorldPosition(this.tempFocusedVec);
    }

    for (const [sysId, sysScene] of this.systems.entries()) {
      let distToFocused: number | undefined;
      if (focusedSys && sysId !== params.focusedSystemId) {
        sysScene.getSystemWorldPosition(this.tempVec);
        distToFocused = this.tempVec.distanceTo(this.tempFocusedVec);
      }

      const policy = resolveSystemLODPolicy({
        systemId: sysId,
        mode: params.mode,
        focusedSystemId: params.focusedSystemId,
        hoveredSystemId: params.hoveredSystemId,
        distanceToFocusedSystem: distToFocused,
        controls: params.controls,
        isolateFocusedSystem,
        inHyperspace,
        nonTargetFade,
        targetLocalReveal,
      });

      sysScene.applyLOD(policy, {
        selectedPlanetId:
          params.focusedSystemId === sysId ? params.selectedPlanetId : null,
        selectedSatelliteId:
          params.focusedSystemId === sysId ? params.selectedSatelliteId : null,
        selectedAsteroidResourceId:
          params.focusedSystemId === sysId
            ? params.selectedAsteroidResourceId
            : null,
        selectedAsteroidBeltType:
          params.focusedSystemId === sysId
            ? params.selectedAsteroidBeltType
            : null,
        hoveredKind:
          params.hoveredSystemId === sysId ? params.hoveredKind : null,
        hoveredId: params.hoveredSystemId === sysId ? params.hoveredId : null,
      });
    }

    this.syncFocusedLight(params.mode, params.focusedSystemId);
  }

  public syncFocusedLight(
    mode: GalaxyViewMode,
    focusedSystemId: string | null,
  ): void {
    const focusedSys = focusedSystemId
      ? this.systems.get(focusedSystemId)
      : null;

    if (focusedSys && mode !== "overview" && mode !== "arm") {
      focusedSys.getSystemWorldPosition(this.tempFocusedVec);
      this.lighting.focusOnSystem({
        active: true,
        position: {
          x: this.tempFocusedVec.x,
          y: this.tempFocusedVec.y,
          z: this.tempFocusedVec.z,
        },
        colorHex: focusedSys.definition.star.colorHex,
        luminosity: focusedSys.definition.star.luminosity,
        boundaryRadius: focusedSys.definition.orbit.boundaryRadius,
      });
    } else {
      this.lighting.focusOnSystem({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        colorHex: "#ffffff",
        luminosity: 1,
        boundaryRadius: 50,
      });
    }
  }

  public getActiveHitTargets(): THREE.Object3D[] {
    const targets: THREE.Object3D[] = [];
    for (const sys of this.systems.values()) {
      for (const obj of sys.hitTargets) {
        if (obj.visible) targets.push(obj);
      }
    }
    return targets;
  }

  public getVisiblePointCount(): number {
    if (this.environmentMode === "local") {
      return this.localSpace.getPointCount();
    }
    if (this.environmentMode === "hyperspace") {
      return (
        (this.andromeda.group.visible ? this.andromeda.getPointCount() : 0) +
        (this.localSpace.group.visible ? this.localSpace.getPointCount() : 0) +
        this.hyperspace.getStreakCount()
      );
    }
    return this.andromeda.getPointCount();
  }

  public getTotalAsteroidInstances(): number {
    let total = 0;
    for (const sys of this.systems.values()) {
      if (!sys.root.visible) continue;
      total +=
        sys.skillBelt.getInstanceCount() + sys.ruleBelt.getInstanceCount();
    }
    return total;
  }

  /**
   * Advances Galactic Rotation (Andromeda shader + GalacticPositionAnchors) independently
   * from Local Star System orbits & axial rotations, plus LocalDeepSpace star twinkle.
   */
  public update(
    galacticTimeSeconds: number,
    localSimulationTimeSeconds: number,
  ): void {
    this.andromeda.update(galacticTimeSeconds);
    this.localSpace.update(localSimulationTimeSeconds);

    for (const sys of this.systems.values()) {
      sys.updateGalacticPosition(galacticTimeSeconds);
      if (sys.root.visible) {
        sys.update(localSimulationTimeSeconds);
      }
    }
  }

  public dispose(): void {
    for (const sys of this.systems.values()) {
      sys.dispose();
    }
    this.systems.clear();
    for (const line of this.galacticOrbitLines.values()) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.galacticOrbitLines.clear();
    this.andromeda.dispose();
    this.localSpace.dispose();
    this.hyperspace.dispose();
    this.lighting.dispose();
    this.sharedResources.dispose();
    this.scene.clear();
  }
}
