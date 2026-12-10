import * as THREE from "three";
import { GalaxyEnvironment } from "../../solaris/engine/galaxy-environment.js";
import type { GalaxyDefinition } from "../domain/star-system-model.js";
import { SharedCelestialResources } from "./CelestialBody.js";
import { GalaxyLighting } from "./GalaxyLighting.js";
import { resolveSystemLODPolicy } from "./GalaxyLOD.js";
import type {
  GalaxySimulationControls,
  GalaxyViewMode,
} from "./galaxy-types.js";
import { StarSystemScene } from "./StarSystemScene.js";

/**
 * Manages the unified Three.js Scene graph containing all 10+ Star Systems,
 * shared backdrop, pooled lighting, LOD switching, and incremental belt sync.
 */
export class GalaxyScene {
  public readonly scene = new THREE.Scene();
  public readonly environment: GalaxyEnvironment;
  public readonly lighting: GalaxyLighting;
  public readonly sharedResources: SharedCelestialResources;
  public readonly systems = new Map<string, StarSystemScene>();

  private readonly systemsGroup = new THREE.Group();
  private readonly spiralArmLines: THREE.Line[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(galaxy: GalaxyDefinition) {
    this.scene.name = "AgentGalaxyScene";
    this.systemsGroup.name = "StarSystemsRoot";

    this.sharedResources = new SharedCelestialResources();
    this.environment = new GalaxyEnvironment();
    this.environment.group.scale.setScalar(5.8);

    this.lighting = new GalaxyLighting();

    this.scene.add(
      this.environment.group,
      this.lighting.group,
      this.systemsGroup,
    );

    this.rebuildSystems(galaxy);
  }

  public rebuildSystems(galaxy: GalaxyDefinition): void {
    for (const sysScene of this.systems.values()) {
      this.systemsGroup.remove(sysScene.root);
      sysScene.dispose();
    }
    this.systems.clear();

    for (const line of this.spiralArmLines) {
      this.systemsGroup.remove(line);
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.spiralArmLines.length = 0;

    for (const sysDef of galaxy.systems) {
      const sysScene = new StarSystemScene(sysDef, this.sharedResources);
      this.systems.set(sysDef.id, sysScene);
      this.systemsGroup.add(sysScene.root);
    }

    this.buildGalacticSpiralGuides(galaxy);
  }

  private buildGalacticSpiralGuides(galaxy: GalaxyDefinition): void {
    const byArm = new Map<number, THREE.Vector3[]>();
    for (const sys of galaxy.systems) {
      const list = byArm.get(sys.orbit.spiralArmIndex) ?? [];
      list.push(
        new THREE.Vector3(
          sys.orbit.position.x,
          sys.orbit.position.y,
          sys.orbit.position.z,
        ),
      );
      byArm.set(sys.orbit.spiralArmIndex, list);
    }

    for (const points of byArm.values()) {
      if (points.length < 2) continue;
      points.sort((a, b) => a.length() - b.length());
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        ...points,
      ]);
      const sampled = curve.getPoints(48);
      const geom = new THREE.BufferGeometry().setFromPoints(sampled);
      const mat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.14,
      });
      const line = new THREE.Line(geom, mat);
      this.systemsGroup.add(line);
      this.spiralArmLines.push(line);
    }
  }

  /**
   * Synchronizes updated GalaxyDefinition without tearing down unchanged Star Systems.
   * When Skills or Rules change for an agent, only its AsteroidBelts sync incrementally.
   */
  public syncGalaxyData(nextGalaxy: GalaxyDefinition): void {
    const nextIds = new Set(nextGalaxy.systems.map((s) => s.id));
    const currentIds = new Set(this.systems.keys());

    // If system roster changed, rebuild cleanly
    if (
      nextIds.size !== currentIds.size ||
      [...nextIds].some((id) => !currentIds.has(id))
    ) {
      this.rebuildSystems(nextGalaxy);
      return;
    }

    for (const nextSys of nextGalaxy.systems) {
      const existing = this.systems.get(nextSys.id);
      if (!existing) continue;
      existing.syncBelts(nextSys.skillBelt, nextSys.ruleBelt);
    }
  }

  public applyLODAndFocus(params: {
    mode: GalaxyViewMode;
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
    for (const line of this.spiralArmLines) {
      line.visible = params.controls.showOrbits && params.mode === "overview";
    }

    for (const [sysId, sysScene] of this.systems.entries()) {
      const policy = resolveSystemLODPolicy({
        systemId: sysId,
        mode: params.mode,
        focusedSystemId: params.focusedSystemId,
        hoveredSystemId: params.hoveredSystemId,
        showOrbits: params.controls.showOrbits,
        showAsteroidBelts: params.controls.showAsteroidBelts,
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

    const focusedSys = params.focusedSystemId
      ? this.systems.get(params.focusedSystemId)
      : null;

    if (focusedSys && params.mode !== "overview") {
      this.lighting.focusOnSystem({
        active: true,
        position: focusedSys.definition.orbit.position,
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

  public update(
    simulationTimeSeconds: number,
    dt: number,
    motionScale: number,
  ): void {
    this.environment.update(dt, motionScale * 0.45);
    for (const sys of this.systems.values()) {
      sys.update(simulationTimeSeconds);
    }
  }

  public getMaxGalaxyRadius(): number {
    let maxR = 260;
    for (const sys of this.systems.values()) {
      const d =
        Math.hypot(
          sys.definition.orbit.position.x,
          sys.definition.orbit.position.y,
          sys.definition.orbit.position.z,
        ) + sys.definition.orbit.boundaryRadius;
      if (d > maxR) maxR = d;
    }
    return maxR;
  }

  public dispose(): void {
    for (const sys of this.systems.values()) {
      sys.dispose();
    }
    this.systems.clear();
    for (const line of this.spiralArmLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    this.spiralArmLines.length = 0;
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.environment.dispose();
    this.lighting.dispose();
    this.sharedResources.dispose();
    this.scene.clear();
  }
}
