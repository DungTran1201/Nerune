import * as THREE from "three";
import type {
  AsteroidBeltDefinition,
  AsteroidDefinition,
} from "../domain/celestial-body-model.js";
import { diffAsteroidBeltItems } from "../application/galaxy-scene-sync.js";
import type { SharedCelestialResources } from "./CelestialBody.js";

const INITIAL_CAPACITY = 64;

/**
 * High-performance InstancedMesh Asteroid Belt (Skills Inner Belt or Rules Outer Belt).
 * Maps each Asteroid strictly by `resourceId` (never array index) so adding, removing,
 * or updating Skills/Rules dynamically synchronizes instances without disturbing siblings.
 */
export class AsteroidBelt {
  public readonly group = new THREE.Group();
  public readonly beltType: "skills" | "rules";
  public readonly systemId: string;

  private mesh: THREE.InstancedMesh;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly guideLines: THREE.LineLoop[] = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private capacity = INITIAL_CAPACITY;
  private items: AsteroidDefinition[] = [];
  private resourceIdToIndex = new Map<string, number>();
  private indexToResourceId: string[] = [];
  private itemsByResourceId = new Map<string, AsteroidDefinition>();

  private selectedResourceId: string | null = null;
  private hoveredResourceId: string | null = null;
  private lastSimulationTime = 0;

  private readonly tempMatrix = new THREE.Matrix4();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempAxis = new THREE.Vector3();
  private readonly tempScale = new THREE.Vector3();
  private readonly tempColor = new THREE.Color();

  constructor(
    systemId: string,
    belt: AsteroidBeltDefinition,
    shared: SharedCelestialResources,
  ) {
    this.systemId = systemId;
    this.beltType = belt.type;
    this.group.name = `${systemId}_${belt.type}_belt`;

    this.capacity = Math.max(INITIAL_CAPACITY, belt.items.length * 2);
    const geometry =
      belt.type === "skills"
        ? shared.skillAsteroidGeometry
        : shared.ruleAsteroidGeometry;

    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: belt.type === "skills" ? 0.58 : 0.42,
      metalness: belt.type === "skills" ? 0.32 : 0.55,
      flatShading: true,
    });
    this.disposables.push(this.material);

    this.mesh = this.createInstancedMesh(geometry, this.capacity);
    this.group.add(this.mesh);

    this.buildBeltGuideLines(belt);
    this.sync(belt);
  }

  private createInstancedMesh(
    geometry: THREE.BufferGeometry,
    capacity: number,
  ): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geometry, this.material, capacity);
    inst.name = `${this.systemId}_${this.beltType}_instanced`;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.frustumCulled = false;
    inst.userData = {
      kind: "asteroid-belt",
      systemId: this.systemId,
      beltType: this.beltType,
    };
    return inst;
  }

  private buildBeltGuideLines(belt: AsteroidBeltDefinition): void {
    const color =
      belt.type === "skills"
        ? new THREE.Color(belt.baseColorHex)
        : new THREE.Color(belt.accentColorHex);
    const opacity = belt.type === "skills" ? 0.16 : 0.22;

    for (const band of belt.bands) {
      const midR = (band.innerRadius + band.outerRadius) * 0.5;
      const pts: THREE.Vector3[] = [];
      const segs = 96;
      for (let i = 0; i < segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        const x = Math.cos(theta) * midR;
        const z = Math.sin(theta) * midR;
        const y = -z * Math.sin(band.inclination);
        const rz = z * Math.cos(band.inclination);
        pts.push(new THREE.Vector3(x, y, rz));
      }
      const geom = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity,
      });
      const line = new THREE.LineLoop(geom, mat);
      this.group.add(line);
      this.guideLines.push(line);
      this.disposables.push(geom, mat);
    }
  }

  public getInstancedMesh(): THREE.InstancedMesh {
    return this.mesh;
  }

  public getInstanceCount(): number {
    return this.mesh.count;
  }

  public getResourceIds(): string[] {
    return [...this.indexToResourceId];
  }

  public getAsteroidByInstanceId(
    instanceId: number,
  ): AsteroidDefinition | null {
    const resId = this.indexToResourceId[instanceId];
    if (!resId) return null;
    return this.itemsByResourceId.get(resId) ?? null;
  }

  public getAsteroidByResourceId(
    resourceId: string,
  ): AsteroidDefinition | null {
    return this.itemsByResourceId.get(resourceId) ?? null;
  }

  /**
   * Synchronizes instances incrementally by `resourceId` without shifting
   * or altering positions/seeds of unchanged Skill or Rule asteroids.
   */
  public sync(nextBelt: AsteroidBeltDefinition): {
    added: number;
    removed: number;
    updated: number;
  } {
    const diff = diffAsteroidBeltItems(this.items, nextBelt.items);

    if (nextBelt.items.length > this.capacity) {
      const newCap = Math.max(nextBelt.items.length * 2, this.capacity * 2);
      const geom = this.mesh.geometry;
      this.group.remove(this.mesh);
      this.mesh.dispose();
      this.capacity = newCap;
      this.mesh = this.createInstancedMesh(geom, this.capacity);
      this.group.add(this.mesh);
    }

    this.items = [...nextBelt.items];
    this.resourceIdToIndex.clear();
    this.indexToResourceId = [];
    this.itemsByResourceId.clear();

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]!;
      this.resourceIdToIndex.set(item.resourceId, i);
      this.indexToResourceId.push(item.resourceId);
      this.itemsByResourceId.set(item.resourceId, item);
    }

    this.mesh.count = this.items.length;
    this.applyInstanceColors();
    this.update(this.lastSimulationTime);

    return {
      added: diff.added.length,
      removed: diff.removed.length,
      updated: diff.updated.length,
    };
  }

  public setHighlight(
    selectedResourceId: string | null,
    hoveredResourceId: string | null,
  ): void {
    if (
      this.selectedResourceId === selectedResourceId &&
      this.hoveredResourceId === hoveredResourceId
    ) {
      return;
    }
    this.selectedResourceId = selectedResourceId;
    this.hoveredResourceId = hoveredResourceId;
    this.applyInstanceColors();
    this.update(this.lastSimulationTime);
  }

  public setGuideLinesVisible(visible: boolean): void {
    for (const line of this.guideLines) {
      line.visible = visible;
    }
  }

  private applyInstanceColors(): void {
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]!;
      this.tempColor.set(item.colorHex);
      if (item.resourceId === this.selectedResourceId) {
        this.tempColor.lerp(new THREE.Color("#ffffff"), 0.55);
      } else if (item.resourceId === this.hoveredResourceId) {
        this.tempColor.lerp(new THREE.Color("#e0f2fe"), 0.38);
      } else if (!item.enabled) {
        this.tempColor.multiplyScalar(0.55);
      }
      this.mesh.setColorAt(i, this.tempColor);
    }
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  public computeAsteroidLocalPosition(
    item: AsteroidDefinition,
    simulationTimeSeconds: number,
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    const theta = item.orbitalAngle + item.orbitalSpeed * simulationTimeSeconds;
    const x = Math.cos(theta) * item.orbitalRadius;
    const z = Math.sin(theta) * item.orbitalRadius;
    // Slight belt inclination tilt
    const inc = item.resourceType === "skill" ? 0.06 : -0.05;
    const y = item.heightOffset - z * Math.sin(inc);
    const rz = z * Math.cos(inc);
    return out.set(x, y, rz);
  }

  public getAsteroidWorldPosition(
    resourceId: string,
    out = new THREE.Vector3(),
  ): THREE.Vector3 | null {
    const item = this.itemsByResourceId.get(resourceId);
    if (!item) return null;
    this.computeAsteroidLocalPosition(item, this.lastSimulationTime, out);
    return this.group.localToWorld(out);
  }

  public update(simulationTimeSeconds: number): void {
    this.lastSimulationTime = simulationTimeSeconds;
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]!;
      this.computeAsteroidLocalPosition(
        item,
        simulationTimeSeconds,
        this.tempPos,
      );
      this.tempAxis.set(
        item.rotationAxis.x,
        item.rotationAxis.y,
        item.rotationAxis.z,
      );
      if (this.tempAxis.lengthSq() < 1e-6) {
        this.tempAxis.set(0, 1, 0);
      } else {
        this.tempAxis.normalize();
      }
      this.tempQuat.setFromAxisAngle(
        this.tempAxis,
        item.rotationSpeed * simulationTimeSeconds,
      );

      const isSelected = item.resourceId === this.selectedResourceId;
      const isHovered = item.resourceId === this.hoveredResourceId;
      const scaleMul = isSelected ? 1.55 : isHovered ? 1.32 : 1.0;
      const s = item.size * scaleMul;
      // Non-uniform rock proportions for natural asteroid silhouettes
      this.tempScale.set(s * 1.18, s * 0.86, s * 1.04);

      this.tempMatrix.compose(this.tempPos, this.tempQuat, this.tempScale);
      this.mesh.setMatrixAt(i, this.tempMatrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  }

  public dispose(): void {
    this.mesh.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.guideLines.length = 0;
    this.resourceIdToIndex.clear();
    this.indexToResourceId = [];
    this.itemsByResourceId.clear();
  }
}
