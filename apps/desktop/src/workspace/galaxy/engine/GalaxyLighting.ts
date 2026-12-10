import * as THREE from "three";
import type { Vec3Coords } from "../domain/galaxy-model.js";

/**
 * Budgeted lighting rig for multi-system galaxies.
 * Uses a single pooled PointLight for the focused Star System (with shadows)
 * rather than creating 10+ PointLights across the scene.
 */
export class GalaxyLighting {
  public readonly group = new THREE.Group();
  private readonly ambientLight: THREE.AmbientLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly focusedStarLight: THREE.PointLight;

  constructor() {
    this.group.name = "GalaxyLightingRig";

    this.ambientLight = new THREE.AmbientLight(0xcbd5e1, 0.42);
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x050814, 0.38);

    this.rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.32);
    this.rimLight.position.set(120, 180, -140);

    // Pooled primary starlight moved to whichever Star System is currently focused
    this.focusedStarLight = new THREE.PointLight(0xfef3c7, 3.8, 130, 0.65);
    this.focusedStarLight.castShadow = true;
    this.focusedStarLight.shadow.mapSize.set(512, 512);
    this.focusedStarLight.shadow.bias = -0.0015;
    this.focusedStarLight.shadow.camera.near = 1.0;
    this.focusedStarLight.shadow.camera.far = 75;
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
      this.ambientLight.intensity = 0.56;
      return;
    }

    this.ambientLight.intensity = 0.28;
    this.focusedStarLight.position.set(
      params.position.x,
      params.position.y,
      params.position.z,
    );
    this.focusedStarLight.color.set(params.colorHex);
    this.focusedStarLight.intensity = Math.max(2.6, params.luminosity * 2.2);
    this.focusedStarLight.distance = Math.max(95, params.boundaryRadius * 2.4);
    this.focusedStarLight.castShadow = true;
    this.focusedStarLight.shadow.camera.far = Math.max(
      70,
      params.boundaryRadius * 1.4,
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
