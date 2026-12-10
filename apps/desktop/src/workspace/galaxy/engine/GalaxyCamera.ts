import * as THREE from "three";
import type { GalaxyViewMode } from "./galaxy-types.js";

export interface GalaxyCameraBounds {
  minDistance: number;
  maxDistance: number;
}

const OVERVIEW_BOUNDS: GalaxyCameraBounds = {
  minDistance: 120,
  maxDistance: 1050,
};

const SYSTEM_BOUNDS: GalaxyCameraBounds = {
  minDistance: 14,
  maxDistance: 195,
};

const PLANET_BOUNDS: GalaxyCameraBounds = {
  minDistance: 4.5,
  maxDistance: 48,
};

const RESOURCE_BOUNDS: GalaxyCameraBounds = {
  minDistance: 3.2,
  maxDistance: 34,
};

/**
 * Smoothly eased multi-scale camera controller for Agent Galaxy:
 * - Orbit (azimuth/polar)
 * - Pan (user offset clamped to galaxy bounds)
 * - Zoom (anti-clipping min distance per body)
 * - Focus Overview / Star System / Central Star / Planet / Resource
 * - Left-shift framing compensation when right-docked Inspector is open
 */
export class GalaxyCamera {
  private mode: GalaxyViewMode = "overview";
  private inspectorOpen = false;
  private inspectorShiftFactor = 0;

  private targetAnchor = new THREE.Vector3(0, 0, 0);
  private panOffset = new THREE.Vector3(0, 0, 0);
  private targetPanOffset = new THREE.Vector3(0, 0, 0);
  private currentLookAt = new THREE.Vector3(0, 0, 0);

  private azimuth = 0.48;
  private polar = 1.02;
  private distance = 580;

  private targetAzimuth = 0.48;
  private targetPolar = 1.02;
  private targetDistance = 580;
  private activeMinDistance = OVERVIEW_BOUNDS.minDistance;
  private activeMaxDistance = OVERVIEW_BOUNDS.maxDistance;

  private readonly rightAxis = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly forwardAxis = new THREE.Vector3();
  private readonly desiredOffset = new THREE.Vector3();
  private readonly composedTarget = new THREE.Vector3();
  private readonly panRight = new THREE.Vector3();
  private readonly panForward = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.syncImmediate();
  }

  public focusOverview(galaxyRadius = 460): void {
    this.mode = "overview";
    this.targetAnchor.set(0, 0, 0);
    this.targetPanOffset.set(0, 0, 0);
    this.activeMinDistance = OVERVIEW_BOUNDS.minDistance;
    this.activeMaxDistance = Math.max(
      OVERVIEW_BOUNDS.maxDistance,
      galaxyRadius * 2.2,
    );
    this.targetAzimuth = 0.48;
    this.targetPolar = 1.0;
    this.targetDistance = Math.max(460, galaxyRadius * 1.25);
  }

  public focusSystem(
    systemPos: { x: number; y: number; z: number },
    boundaryRadius: number,
  ): void {
    this.mode = "system";
    this.targetAnchor.set(systemPos.x, systemPos.y, systemPos.z);
    this.targetPanOffset.set(0, 0, 0);
    this.activeMinDistance = Math.max(
      SYSTEM_BOUNDS.minDistance,
      boundaryRadius * 0.28,
    );
    this.activeMaxDistance = Math.max(
      SYSTEM_BOUNDS.maxDistance,
      boundaryRadius * 3.2,
    );
    this.targetAzimuth = 0.54;
    this.targetPolar = 1.08;
    // Frame entire Outer Asteroid Belt + System Boundary cleanly inside viewport
    this.targetDistance = Math.max(66, boundaryRadius * 1.95);
  }

  public focusStar(
    starPos: { x: number; y: number; z: number },
    starRadius: number,
    boundaryRadius: number,
  ): void {
    this.mode = "system";
    this.targetAnchor.set(starPos.x, starPos.y, starPos.z);
    this.targetPanOffset.set(0, 0, 0);
    // Prevent zooming inside the Central Star
    this.activeMinDistance = Math.max(starRadius * 2.6, 7.5);
    this.activeMaxDistance = Math.max(
      SYSTEM_BOUNDS.maxDistance,
      boundaryRadius * 3.0,
    );
    this.targetDistance = Math.max(starRadius * 6.5, 24);
  }

  public focusPlanet(
    planetPos: { x: number; y: number; z: number },
    planetRadius: number,
  ): void {
    this.mode = "planet";
    this.targetAnchor.set(planetPos.x, planetPos.y, planetPos.z);
    this.targetPanOffset.set(0, 0, 0);
    this.activeMinDistance = Math.max(
      PLANET_BOUNDS.minDistance,
      planetRadius * 2.5,
    );
    this.activeMaxDistance = PLANET_BOUNDS.maxDistance;
    this.targetDistance = Math.max(10.5, planetRadius * 6.4);
  }

  public focusResource(
    worldPos: { x: number; y: number; z: number },
    radius = 0.6,
  ): void {
    this.mode = "resource";
    this.targetAnchor.set(worldPos.x, worldPos.y, worldPos.z);
    this.targetPanOffset.set(0, 0, 0);
    this.activeMinDistance = Math.max(
      RESOURCE_BOUNDS.minDistance,
      radius * 4.0,
    );
    this.activeMaxDistance = RESOURCE_BOUNDS.maxDistance;
    this.targetDistance = Math.max(7.2, radius * 12);
  }

  public setTrackingPosition(worldPos: {
    x: number;
    y: number;
    z: number;
  }): void {
    this.targetAnchor.set(worldPos.x, worldPos.y, worldPos.z);
  }

  public setInspectorOpen(open: boolean): void {
    this.inspectorOpen = open;
  }

  public applyOrbitDelta(deltaAzimuth: number, deltaPolar: number): void {
    this.targetAzimuth += deltaAzimuth;
    this.targetPolar = Math.max(
      0.24,
      Math.min(Math.PI - 0.24, this.targetPolar + deltaPolar),
    );
    this.azimuth = this.targetAzimuth;
    this.polar = this.targetPolar;
  }

  public applyPanDelta(deltaX: number, deltaY: number): void {
    const panScale = this.distance * 0.0014;
    this.panRight
      .set(Math.cos(this.azimuth), 0, -Math.sin(this.azimuth))
      .normalize();
    this.panForward
      .set(-Math.sin(this.azimuth), 0, -Math.cos(this.azimuth))
      .normalize();

    this.targetPanOffset.addScaledVector(this.panRight, -deltaX * panScale);
    this.targetPanOffset.addScaledVector(this.panForward, deltaY * panScale);

    // Clamp pan offset so user never gets lost outside galaxy envelope
    const maxPan = this.mode === "overview" ? 420 : 68;
    if (this.targetPanOffset.length() > maxPan) {
      this.targetPanOffset.setLength(maxPan);
    }
  }

  public applyZoomDelta(delta: number): void {
    const step = delta * Math.max(0.08, this.targetDistance * 0.0018);
    this.targetDistance = Math.max(
      this.activeMinDistance,
      Math.min(this.activeMaxDistance, this.targetDistance + step),
    );
  }

  public resetView(boundaryRadius = 48): void {
    this.targetPanOffset.set(0, 0, 0);
    if (this.mode === "overview") {
      this.focusOverview();
    } else if (this.mode === "system") {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.08;
      this.targetDistance = Math.max(66, boundaryRadius * 1.95);
    } else if (this.mode === "planet") {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.08;
      this.targetDistance = 12.5;
    } else {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.08;
      this.targetDistance = 8.2;
    }
  }

  public update(dt: number): void {
    const safeDt = Number.isFinite(dt)
      ? Math.max(0, Math.min(0.05, dt))
      : 0.016;
    const followAlpha = 1 - Math.exp(-5.4 * safeDt);
    const angleAlpha = 1 - Math.exp(-8.0 * safeDt);

    this.panOffset.lerp(this.targetPanOffset, followAlpha);
    const desiredCenter = this.desiredOffset
      .copy(this.targetAnchor)
      .add(this.panOffset);
    this.currentLookAt.lerp(desiredCenter, followAlpha);

    this.azimuth += (this.targetAzimuth - this.azimuth) * angleAlpha;
    this.polar += (this.targetPolar - this.polar) * angleAlpha;
    this.distance += (this.targetDistance - this.distance) * angleAlpha;

    const targetShift = this.inspectorOpen ? 1 : 0;
    this.inspectorShiftFactor +=
      (targetShift - this.inspectorShiftFactor) * (1 - Math.exp(-6.0 * safeDt));

    const sinPolar = Math.sin(this.polar);
    this.desiredOffset.set(
      this.distance * sinPolar * Math.sin(this.azimuth),
      this.distance * Math.cos(this.polar),
      this.distance * sinPolar * Math.cos(this.azimuth),
    );

    this.forwardAxis.copy(this.desiredOffset).negate().normalize();
    this.rightAxis.crossVectors(this.forwardAxis, this.camUp).normalize();
    // Shift lookAt slightly right in world space -> places focused Star System to the left of right-side Inspector
    const shiftAmount = this.inspectorShiftFactor * this.distance * 0.17;

    this.composedTarget
      .copy(this.currentLookAt)
      .addScaledVector(this.rightAxis, shiftAmount);

    this.camera.position.copy(this.composedTarget).add(this.desiredOffset);
    this.camera.lookAt(this.composedTarget);
  }

  public syncImmediate(): void {
    this.panOffset.copy(this.targetPanOffset);
    this.currentLookAt.copy(this.targetAnchor).add(this.panOffset);
    this.azimuth = this.targetAzimuth;
    this.polar = this.targetPolar;
    this.distance = this.targetDistance;
    this.inspectorShiftFactor = this.inspectorOpen ? 1 : 0;
    this.update(0.05);
  }

  public getSnapshot() {
    return {
      mode: this.mode,
      lookAt: {
        x: this.composedTarget.x,
        y: this.composedTarget.y,
        z: this.composedTarget.z,
      },
      position: {
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
      },
      distance: this.distance,
      azimuth: this.azimuth,
      polar: this.polar,
    };
  }
}
