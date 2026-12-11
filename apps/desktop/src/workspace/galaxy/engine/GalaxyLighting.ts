import * as THREE from "three";
import type { Vec3Coords } from "../domain/galaxy-model.js";

/**
 * Budgeted lighting rig for the Andromeda-scale multi-system galaxy.
 * Uses 3 global lights + 1 pooled shadow-casting PointLight moved dynamically
 * to the focused Star System (maximum 4 lights total).
 */
export class GalaxyLighting {
  public readonly group = new THREE.Group();
  private readonly ambientLight: THREE.AmbientLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly focusedStarLight: THREE.PointLight;

  constructor() {
    this.group.name = "GalaxyLightingRig";

    this.ambientLight = new THREE.AmbientLight(0xcbd5e1, 0.46);
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x050814, 0.36);

    this.rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.3);
    this.rimLight.position.set(420, 680, -480);

    this.focusedStarLight = new THREE.PointLight(0xfef3c7, 3.8, 150, 0.65);
    this.focusedStarLight.castShadow = true;
    this.focusedStarLight.shadow.mapSize.set(512, 512);
    this.focusedStarLight.shadow.bias = -0.0015;
    this.focusedStarLight.shadow.camera.near = 1.0;
    this.focusedStarLight.shadow.camera.far = 80;
    this.focusedStarLight.intensity = 0;

    this.group.add(
      this.ambientLight,
      this.hemiLight,
      this.rimLight,
      this.focusedStarLight,
    );
  }

  public focusOnSystem(params: {
    active: boolean;
    position: Vec3Coords;
    colorHex: string;
    luminosity: number;
    boundaryRadius: number;
  }): void {
    if (!params.active) {
      this.focusedStarLight.intensity = 0;
      this.focusedStarLight.castShadow = false;
      this.ambientLight.intensity = 0.58;
      return;
    }

    this.ambientLight.intensity = 0.28;
    this.focusedStarLight.position.set(
      params.position.x,
      params.position.y,
      params.position.z,
    );
    this.focusedStarLight.color.set(params.colorHex);
    this.focusedStarLight.intensity = Math.max(2.8, params.luminosity * 2.25);
    this.focusedStarLight.distance = Math.max(105, params.boundaryRadius * 2.5);
    this.focusedStarLight.castShadow = true;
    this.focusedStarLight.shadow.camera.far = Math.max(
      75,
      params.boundaryRadius * 1.45,
    );
  }

  public getActiveLightCount(): number {
    return this.focusedStarLight.intensity > 0 ? 4 : 3;
  }

  public dispose(): void {
    this.focusedStarLight.shadow.map?.dispose();
    this.group.clear();
  }
}
