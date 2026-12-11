import * as THREE from "three";
import type { SolarisViewMode } from "./types.js";

export interface CameraRigSnapshot {
  lookAt: { x: number; y: number; z: number };
  position: { x: number; y: number; z: number };
  azimuth: number;
  polar: number;
  distance: number;
  overlayOffset: number;
}

const OVERVIEW_DEFAULTS = {
  azimuth: 0.42,
  polar: 1.06,
  distance: 42,
  minDistance: 18,
  maxDistance: 72,
};

const PLANET_FOCUS_DEFAULTS = {
  azimuth: 0.55,
  polar: 1.12,
  distance: 15.5,
  minDistance: 8,
  maxDistance: 34,
};

/**
 * Decoupled Follow Camera Rig.
 * Tracks planet orbital translation without ever coupling to planet axial rotation.
 * Preserves manual orbit/zoom angles across continuous tracking and smoothly shifts
 * the composition left when the right-docked ToolWorkbenchOverlay is open.
 */
export class SolarisCameraController {
  private mode: SolarisViewMode = "overview";
  private overlayOpen = false;

  private targetWorldPos = new THREE.Vector3(0, 0, 0);
  private currentLookAt = new THREE.Vector3(0, 0, 0);
  private smoothedPosition = new THREE.Vector3(0, 20, 38);

  private azimuth = OVERVIEW_DEFAULTS.azimuth;
  private polar = OVERVIEW_DEFAULTS.polar;
  private distance = OVERVIEW_DEFAULTS.distance;

  private targetAzimuth = OVERVIEW_DEFAULTS.azimuth;
  private targetPolar = OVERVIEW_DEFAULTS.polar;
  private targetDistance = OVERVIEW_DEFAULTS.distance;

  private overlayShiftFactor = 0;
  private hasUserOrbited = false;
  private readonly rightAxis = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly forwardAxis = new THREE.Vector3();
  private readonly desiredOffset = new THREE.Vector3();
  private readonly composedTarget = new THREE.Vector3();

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.syncImmediate();
  }

  public setMode(mode: SolarisViewMode, planetRadius = 2.2): void {
    const prevMode = this.mode;
    this.mode = mode;

    if (mode === "overview") {
      this.overlayOpen = false;
      this.hasUserOrbited = false;
      this.targetAzimuth = OVERVIEW_DEFAULTS.azimuth;
      this.targetPolar = OVERVIEW_DEFAULTS.polar;
      this.targetDistance = OVERVIEW_DEFAULTS.distance;
    } else if (mode === "planet") {
      this.overlayOpen = false;
      if (prevMode === "overview") {
        this.hasUserOrbited = false;
        this.targetAzimuth = PLANET_FOCUS_DEFAULTS.azimuth;
        this.targetPolar = PLANET_FOCUS_DEFAULTS.polar;
        this.targetDistance = Math.max(13, planetRadius * 6.8);
      }
    } else if (mode === "workbench") {
      this.overlayOpen = true;
      if (prevMode === "overview") {
        this.targetAzimuth = PLANET_FOCUS_DEFAULTS.azimuth;
        this.targetPolar = PLANET_FOCUS_DEFAULTS.polar;
        this.targetDistance = Math.max(14, planetRadius * 7.1);
      }
    }
  }

  public transitionToPlanet(planetRadius = 2.2): void {
    // Direct planet-to-planet transition without returning to Sun
    if (this.mode === "overview") {
      this.mode = "planet";
    }
    if (!this.hasUserOrbited) {
      this.targetAzimuth = PLANET_FOCUS_DEFAULTS.azimuth;
      this.targetPolar = PLANET_FOCUS_DEFAULTS.polar;
    }
    this.targetDistance = Math.max(13.5, planetRadius * 6.8);
  }

  public setOverlayOpen(open: boolean): void {
    this.overlayOpen = open;
    if (open && this.mode === "planet") {
      this.mode = "workbench";
    } else if (!open && this.mode === "workbench") {
      this.mode = "planet";
    }
  }

  public setTrackingTarget(worldPos: {
    x: number;
    y: number;
    z: number;
  }): void {
    this.targetWorldPos.set(worldPos.x, worldPos.y, worldPos.z);
  }

  public applyManualOrbitDelta(deltaAzimuth: number, deltaPolar: number): void {
    this.hasUserOrbited = true;
    this.targetAzimuth += deltaAzimuth;
    this.targetPolar = Math.max(
      0.32,
      Math.min(Math.PI - 0.32, this.targetPolar + deltaPolar),
    );
    // Keep immediate responsiveness during user drag while still tracking target
    this.azimuth = this.targetAzimuth;
    this.polar = this.targetPolar;
  }

  public applyZoomDelta(deltaDistance: number): void {
    const bounds =
      this.mode === "overview" ? OVERVIEW_DEFAULTS : PLANET_FOCUS_DEFAULTS;
    this.targetDistance = Math.max(
      bounds.minDistance,
      Math.min(bounds.maxDistance, this.targetDistance + deltaDistance),
    );
  }

  public resetFraming(planetRadius = 2.2): void {
    this.hasUserOrbited = false;
    if (this.mode === "overview") {
      this.targetAzimuth = OVERVIEW_DEFAULTS.azimuth;
      this.targetPolar = OVERVIEW_DEFAULTS.polar;
      this.targetDistance = OVERVIEW_DEFAULTS.distance;
    } else {
      this.targetAzimuth = PLANET_FOCUS_DEFAULTS.azimuth;
      this.targetPolar = PLANET_FOCUS_DEFAULTS.polar;
      this.targetDistance = Math.max(13.5, planetRadius * 6.8);
    }
  }

  public update(dt: number): void {
    const safeDt = Number.isFinite(dt)
      ? Math.max(0, Math.min(0.05, dt))
      : 0.016;
    const followAlpha = 1 - Math.exp(-4.8 * safeDt);
    const angleAlpha = 1 - Math.exp(-7.5 * safeDt);

    // Smoothly track the moving planet's world position (translation only)
    this.currentLookAt.lerp(this.targetWorldPos, followAlpha);
    this.azimuth += (this.targetAzimuth - this.azimuth) * angleAlpha;
    this.polar += (this.targetPolar - this.polar) * angleAlpha;
    this.distance += (this.targetDistance - this.distance) * angleAlpha;

    const targetShift = this.overlayOpen ? 1 : 0;
    this.overlayShiftFactor +=
      (targetShift - this.overlayShiftFactor) * (1 - Math.exp(-5.5 * safeDt));

    const sinPolar = Math.sin(this.polar);
    this.desiredOffset.set(
      this.distance * sinPolar * Math.sin(this.azimuth),
      this.distance * Math.cos(this.polar),
      this.distance * sinPolar * Math.cos(this.azimuth),
    );

    // Compute camera right axis to shift planet leftward when right-docked Workbench is open
    this.forwardAxis.copy(this.desiredOffset).negate().normalize();
    this.rightAxis.crossVectors(this.forwardAxis, this.camUp).normalize();
    const shiftWorldUnits = this.overlayShiftFactor * this.distance * 0.21;

    this.composedTarget
      .copy(this.currentLookAt)
      .addScaledVector(this.rightAxis, shiftWorldUnits);

    this.smoothedPosition.copy(this.composedTarget).add(this.desiredOffset);
    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.composedTarget);
  }

  public syncImmediate(): void {
    this.currentLookAt.copy(this.targetWorldPos);
    this.azimuth = this.targetAzimuth;
    this.polar = this.targetPolar;
    this.distance = this.targetDistance;
    this.overlayShiftFactor = this.overlayOpen ? 1 : 0;
    this.update(0.05);
  }

  public getSnapshot(): CameraRigSnapshot {
    return {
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
      azimuth: this.azimuth,
      polar: this.polar,
      distance: this.distance,
      overlayOffset: this.overlayShiftFactor,
    };
  }
}
