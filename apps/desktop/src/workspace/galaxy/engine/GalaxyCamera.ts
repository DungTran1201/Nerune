import * as THREE from "three";
import { ANDROMEDA_GALAXY_BOUNDS } from "../catalog/galaxy-layouts.js";
import type { GalaxyBounds } from "../domain/galaxy-model.js";
import type { SavedCameraSnapshot } from "./HyperspaceController.js";
import type { GalaxyViewMode } from "./galaxy-types.js";

export interface GalaxyCameraBounds {
  minDistance: number;
  maxDistance: number;
}

const OVERVIEW_BOUNDS: GalaxyCameraBounds = {
  minDistance: 680,
  maxDistance: 4600,
};

const ARM_BOUNDS: GalaxyCameraBounds = {
  minDistance: 240,
  maxDistance: 1200,
};

const SYSTEM_BOUNDS: GalaxyCameraBounds = {
  minDistance: 14,
  maxDistance: 560,
};

const PLANET_BOUNDS: GalaxyCameraBounds = {
  minDistance: 2.2,
  maxDistance: 84,
};

const RESOURCE_BOUNDS: GalaxyCameraBounds = {
  minDistance: 1.5,
  maxDistance: 48,
};

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Multi-scale Andromeda Camera Rig:
 * - 4 distinct distance bands (Overview, Galactic Arm View, Star System Focus, Planet/Object Focus)
 * - Dynamic near/far clipping updated from Galaxy Bounds & current scale
 * - Curved Bezier flight arc for long-distance A -> B transitions (avoiding Galactic Core traversal)
 * - Continuous tracking while Star Systems undergo differential galactic rotation
 * - Left-shift composition compensation when the right-hand Inspector drawer is open
 */
export class GalaxyCamera {
  private mode: GalaxyViewMode = "overview";
  private inspectorOpen = false;
  private inspectorShiftFactor = 0;

  private targetAnchor = new THREE.Vector3(0, 0, 0);
  private panOffset = new THREE.Vector3(0, 0, 0);
  private targetPanOffset = new THREE.Vector3(0, 0, 0);
  private currentLookAt = new THREE.Vector3(0, 0, 0);

  // Curved Bezier flight state for cross-galaxy A -> B navigation
  private flightActive = false;
  private flightProgress = 1;
  private flightDuration = 1.05;
  private flightStart = new THREE.Vector3();
  private flightControl = new THREE.Vector3();
  private flightEnd = new THREE.Vector3();

  private azimuth = 0.52;
  private polar = 0.94;
  private distance = 2280;

  private targetAzimuth = 0.52;
  private targetPolar = 0.94;
  private targetDistance = 2280;
  private activeMinDistance = OVERVIEW_BOUNDS.minDistance;
  private activeMaxDistance = OVERVIEW_BOUNDS.maxDistance;

  // Hyperspace driven interpolation state
  private hyperspaceDriven = false;
  private hyperspaceAlpha = 0;
  private flightStartAzimuth = 0.52;
  private flightStartPolar = 0.94;
  private flightStartDistance = 2280;
  private baseFov = 44;

  private galaxyBounds: GalaxyBounds = { ...ANDROMEDA_GALAXY_BOUNDS };

  private readonly rightAxis = new THREE.Vector3();
  private readonly camUp = new THREE.Vector3(0, 1, 0);
  private readonly forwardAxis = new THREE.Vector3();
  private readonly desiredOffset = new THREE.Vector3();
  private readonly composedTarget = new THREE.Vector3();
  private readonly panRight = new THREE.Vector3();
  private readonly panForward = new THREE.Vector3();
  private readonly tempBezier = new THREE.Vector3();
  private readonly prevCamPos = new THREE.Vector3();
  private readonly travelDirection = new THREE.Vector3(0, 0, -1);

  constructor(private readonly camera: THREE.PerspectiveCamera) {
    this.baseFov = camera.fov || 44;
    this.syncImmediate();
    this.prevCamPos.copy(this.camera.position);
  }

  public setGalaxyBounds(bounds: GalaxyBounds): void {
    this.galaxyBounds = { ...bounds };
  }

  private updateDynamicClipping(near: number, far: number): void {
    if (
      Math.abs(this.camera.near - near) > 0.05 ||
      Math.abs(this.camera.far - far) > 10
    ) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  private beginCurvedFlightTo(
    destination: {
      x: number;
      y: number;
      z: number;
    },
    forceBezier = false,
  ): void {
    const dest = new THREE.Vector3(destination.x, destination.y, destination.z);
    const travelDist = this.currentLookAt.distanceTo(dest);

    this.flightStart.copy(this.currentLookAt);
    this.flightEnd.copy(dest);

    if (travelDist < 120 && !forceBezier) {
      this.flightControl
        .addVectors(this.flightStart, this.flightEnd)
        .multiplyScalar(0.5);
      this.flightActive = false;
      this.targetAnchor.copy(dest);
      return;
    }

    const mid = new THREE.Vector3()
      .addVectors(this.flightStart, this.flightEnd)
      .multiplyScalar(0.5);

    // Elevate midpoint and push away from Galactic Core (0,0,0) if flight passes close to Core
    const coreDist = Math.hypot(mid.x, mid.z);
    if (coreDist < this.galaxyBounds.coreRadius * 1.45) {
      const pushDir = new THREE.Vector2(mid.x, mid.z);
      if (pushDir.lengthSq() < 1) {
        pushDir.set(1, 0.5);
      }
      pushDir.normalize().multiplyScalar(this.galaxyBounds.coreRadius * 1.55);
      mid.x = pushDir.x;
      mid.z = pushDir.y;
    }
    mid.y += Math.min(340, travelDist * 0.22);

    this.flightControl.copy(mid);
    this.flightDuration = Math.max(0.75, Math.min(1.55, travelDist / 1200));
    this.flightProgress = 0;
    this.flightActive = true;
    this.targetAnchor.copy(dest);
  }

  public fitGalaxy(bounds: GalaxyBounds = this.galaxyBounds): void {
    this.hyperspaceDriven = false;
    this.galaxyBounds = { ...bounds };
    this.mode = "overview";
    this.targetPanOffset.set(0, 0, 0);
    this.beginCurvedFlightTo({ x: 0, y: 0, z: 0 });

    const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const fitDistance =
      (bounds.diskRadius * 1.04) / Math.max(0.25, Math.tan(halfFovRad));

    this.activeMinDistance = OVERVIEW_BOUNDS.minDistance;
    this.activeMaxDistance = Math.max(
      OVERVIEW_BOUNDS.maxDistance,
      bounds.deepSpaceRadius * 0.95,
    );
    this.targetAzimuth = 0.52;
    this.targetPolar = 0.84;
    this.targetDistance = Math.max(2100, Math.min(2800, fitDistance));
    this.updateDynamicClipping(2.5, bounds.deepSpaceRadius * 2.4);
  }

  public focusArm(
    armCenterWorldPos: { x: number; y: number; z: number },
    armSpan = 520,
  ): void {
    this.hyperspaceDriven = false;
    this.mode = "arm";
    this.targetPanOffset.set(0, 0, 0);
    this.beginCurvedFlightTo(armCenterWorldPos);
    this.activeMinDistance = ARM_BOUNDS.minDistance;
    this.activeMaxDistance = ARM_BOUNDS.maxDistance;
    this.targetAzimuth = 0.58;
    this.targetPolar = 0.96;
    this.targetDistance = Math.max(420, Math.min(720, armSpan));
    this.updateDynamicClipping(1.2, this.galaxyBounds.deepSpaceRadius * 2.1);
  }

  public focusSystem(
    systemPos: { x: number; y: number; z: number },
    boundaryRadius: number,
  ): void {
    this.hyperspaceDriven = false;
    this.mode = "system";
    this.targetPanOffset.set(0, 0, 0);
    this.beginCurvedFlightTo(systemPos);
    this.activeMinDistance = Math.max(
      SYSTEM_BOUNDS.minDistance,
      boundaryRadius * 0.3,
    );
    this.activeMaxDistance = Math.max(
      SYSTEM_BOUNDS.maxDistance,
      boundaryRadius * 4.5,
    );
    this.targetAzimuth = 0.54;
    this.targetPolar = 1.06;
    this.targetDistance = Math.max(96, boundaryRadius * 1.85);
    this.updateDynamicClipping(0.4, this.galaxyBounds.deepSpaceRadius * 1.85);
  }

  public focusStar(
    starPos: { x: number; y: number; z: number },
    starRadius: number,
    boundaryRadius: number,
  ): void {
    this.hyperspaceDriven = false;
    this.mode = "system";
    this.targetPanOffset.set(0, 0, 0);
    this.beginCurvedFlightTo(starPos);
    this.activeMinDistance = Math.max(starRadius * 2.4, 12.0);
    this.activeMaxDistance = Math.max(
      SYSTEM_BOUNDS.maxDistance,
      boundaryRadius * 3.8,
    );
    this.targetDistance = Math.max(starRadius * 4.4, 24);
    this.updateDynamicClipping(0.3, this.galaxyBounds.deepSpaceRadius * 1.8);
  }

  public focusPlanet(
    planetPos: { x: number; y: number; z: number },
    planetRadius: number,
  ): void {
    this.hyperspaceDriven = false;
    this.mode = "planet";
    this.targetPanOffset.set(0, 0, 0);
    this.flightActive = false;
    this.targetAnchor.set(planetPos.x, planetPos.y, planetPos.z);
    this.activeMinDistance = Math.max(
      PLANET_BOUNDS.minDistance,
      planetRadius * 2.4,
    );
    this.activeMaxDistance = Math.max(
      PLANET_BOUNDS.maxDistance,
      planetRadius * 28,
    );
    this.targetDistance = Math.max(7.2, planetRadius * 7.8);
    this.updateDynamicClipping(0.2, this.galaxyBounds.deepSpaceRadius * 1.6);
  }

  public focusResource(
    worldPos: { x: number; y: number; z: number },
    radius = 0.35,
  ): void {
    this.hyperspaceDriven = false;
    this.mode = "resource";
    this.targetPanOffset.set(0, 0, 0);
    this.flightActive = false;
    this.targetAnchor.set(worldPos.x, worldPos.y, worldPos.z);
    this.activeMinDistance = Math.max(
      RESOURCE_BOUNDS.minDistance,
      radius * 4.5,
    );
    this.activeMaxDistance = RESOURCE_BOUNDS.maxDistance;
    this.targetDistance = Math.max(3.8, radius * 14);
    this.updateDynamicClipping(0.15, this.galaxyBounds.deepSpaceRadius * 1.5);
  }

  public setTrackingPosition(worldPos: {
    x: number;
    y: number;
    z: number;
  }): void {
    this.targetAnchor.set(worldPos.x, worldPos.y, worldPos.z);
    if (this.flightActive || this.hyperspaceDriven) {
      this.flightEnd.set(worldPos.x, worldPos.y, worldPos.z);
    }
  }

  public setInspectorOpen(open: boolean): void {
    this.inspectorOpen = open;
  }

  public applyOrbitDelta(deltaAzimuth: number, deltaPolar: number): void {
    this.targetAzimuth += deltaAzimuth;
    this.targetPolar = Math.max(
      0.22,
      Math.min(Math.PI - 0.22, this.targetPolar + deltaPolar),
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

    const maxPan =
      this.mode === "overview"
        ? this.galaxyBounds.diskRadius * 0.9
        : this.mode === "arm"
          ? 480
          : Math.max(180, this.targetDistance * 0.65);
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
      this.fitGalaxy(this.galaxyBounds);
    } else if (this.mode === "arm") {
      this.targetAzimuth = 0.58;
      this.targetPolar = 0.96;
      this.targetDistance = 520;
    } else if (this.mode === "system") {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.06;
      this.targetDistance = Math.max(96, boundaryRadius * 1.85);
    } else if (this.mode === "planet") {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.06;
      this.targetDistance = 10.5;
    } else {
      this.targetAzimuth = 0.54;
      this.targetPolar = 1.06;
      this.targetDistance = 5.4;
    }
  }

  public captureSnapshot(
    wasArmView: boolean,
    armSystemId: string | null,
  ): SavedCameraSnapshot {
    return {
      azimuth: this.targetAzimuth,
      polar: this.targetPolar,
      distance: this.targetDistance,
      panOffset: this.targetPanOffset.clone(),
      lookAt: this.currentLookAt.clone(),
      targetAnchor: this.targetAnchor.clone(),
      wasArmView,
      armSystemId,
    };
  }

  public beginHyperspaceOutbound(
    destinationWorldPos: { x: number; y: number; z: number },
    boundaryRadius: number,
  ): void {
    this.mode = "system";
    this.targetPanOffset.set(0, 0, 0);
    this.panOffset.set(0, 0, 0);

    this.flightStartAzimuth = this.azimuth;
    this.flightStartPolar = this.polar;
    this.flightStartDistance = this.distance;

    this.beginCurvedFlightTo(destinationWorldPos, true);
    this.hyperspaceDriven = true;
    this.hyperspaceAlpha = 0;

    this.activeMinDistance = Math.max(
      SYSTEM_BOUNDS.minDistance,
      boundaryRadius * 0.3,
    );
    this.activeMaxDistance = Math.max(
      SYSTEM_BOUNDS.maxDistance,
      boundaryRadius * 4.5,
    );
    this.targetAzimuth = 0.54;
    this.targetPolar = 1.06;
    this.targetDistance = Math.max(96, boundaryRadius * 1.85);
    this.updateDynamicClipping(0.35, this.galaxyBounds.deepSpaceRadius * 2.1);
  }

  public beginHyperspaceReturn(saved: SavedCameraSnapshot | null): void {
    const dest = saved?.targetAnchor ?? { x: 0, y: 0, z: 0 };
    this.mode = saved?.wasArmView ? "arm" : "overview";
    this.targetPanOffset.copy(saved?.panOffset ?? new THREE.Vector3(0, 0, 0));

    this.flightStartAzimuth = this.azimuth;
    this.flightStartPolar = this.polar;
    this.flightStartDistance = this.distance;

    this.beginCurvedFlightTo(dest, true);
    this.hyperspaceDriven = true;
    this.hyperspaceAlpha = 0;

    if (saved) {
      this.targetAzimuth = saved.azimuth;
      this.targetPolar = saved.polar;
      this.targetDistance = saved.distance;
    } else {
      this.fitGalaxy(this.galaxyBounds);
      return;
    }
    this.activeMinDistance = saved.wasArmView
      ? ARM_BOUNDS.minDistance
      : OVERVIEW_BOUNDS.minDistance;
    this.activeMaxDistance = saved.wasArmView
      ? ARM_BOUNDS.maxDistance
      : Math.max(
          OVERVIEW_BOUNDS.maxDistance,
          this.galaxyBounds.deepSpaceRadius * 0.95,
        );
    this.updateDynamicClipping(2.5, this.galaxyBounds.deepSpaceRadius * 2.4);
  }

  public applyHyperspaceMotion(
    flightAlpha: number | null,
    fovOffsetDeg: number,
  ): void {
    if (flightAlpha !== null) {
      this.hyperspaceDriven = true;
      this.hyperspaceAlpha = Math.max(0, Math.min(1, flightAlpha));
    } else {
      this.hyperspaceDriven = false;
    }

    const desiredFov = this.baseFov + fovOffsetDeg;
    if (Math.abs(this.camera.fov - desiredFov) > 0.02) {
      this.camera.fov = desiredFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Translates all internal camera anchors by `delta` cleanly in one tick
   * when switching between Andromeda world origin and isolated system local origin (0,0,0),
   * guaranteeing zero visual jump on frame boundary.
   */
  public shiftFrameOffset(
    delta: { x: number; y: number; z: number },
    localIsolatedClipping: boolean,
  ): void {
    this.targetAnchor.x += delta.x;
    this.targetAnchor.y += delta.y;
    this.targetAnchor.z += delta.z;
    this.currentLookAt.x += delta.x;
    this.currentLookAt.y += delta.y;
    this.currentLookAt.z += delta.z;
    this.flightStart.x += delta.x;
    this.flightStart.y += delta.y;
    this.flightStart.z += delta.z;
    this.flightControl.x += delta.x;
    this.flightControl.y += delta.y;
    this.flightControl.z += delta.z;
    this.flightEnd.x += delta.x;
    this.flightEnd.y += delta.y;
    this.flightEnd.z += delta.z;
    this.camera.position.x += delta.x;
    this.camera.position.y += delta.y;
    this.camera.position.z += delta.z;
    this.prevCamPos.x += delta.x;
    this.prevCamPos.y += delta.y;
    this.prevCamPos.z += delta.z;

    if (localIsolatedClipping) {
      this.updateDynamicClipping(0.22, 6200);
    } else {
      this.updateDynamicClipping(2.0, this.galaxyBounds.deepSpaceRadius * 2.4);
    }
  }

  public getTravelDirection(out = new THREE.Vector3()): THREE.Vector3 {
    if (this.travelDirection.lengthSq() > 0.0001) {
      return out.copy(this.travelDirection).normalize();
    }
    return out.copy(this.forwardAxis).normalize();
  }

  public update(dt: number): void {
    this.prevCamPos.copy(this.camera.position);
    const safeDt = Number.isFinite(dt)
      ? Math.max(0, Math.min(0.05, dt))
      : 0.016;
    const followAlpha = 1 - Math.exp(-5.4 * safeDt);
    const angleAlpha = 1 - Math.exp(-7.8 * safeDt);

    this.panOffset.lerp(this.targetPanOffset, followAlpha);

    if (this.hyperspaceDriven) {
      const u = easeInOutCubic(this.hyperspaceAlpha);
      const oneMinusU = 1 - u;

      this.tempBezier
        .set(0, 0, 0)
        .addScaledVector(this.flightStart, oneMinusU * oneMinusU)
        .addScaledVector(this.flightControl, 2 * oneMinusU * u)
        .addScaledVector(this.flightEnd, u * u);

      this.currentLookAt.copy(this.tempBezier).add(this.panOffset);
      this.azimuth =
        this.flightStartAzimuth +
        (this.targetAzimuth - this.flightStartAzimuth) * u;
      this.polar =
        this.flightStartPolar + (this.targetPolar - this.flightStartPolar) * u;
      this.distance =
        this.flightStartDistance +
        (this.targetDistance - this.flightStartDistance) * u;
    } else if (this.flightActive) {
      this.flightProgress = Math.min(
        1,
        this.flightProgress + safeDt / this.flightDuration,
      );
      const u = easeInOutCubic(this.flightProgress);
      const oneMinusU = 1 - u;

      // Quadratic Bezier interpolation: B(u) = (1-u)^2 P0 + 2(1-u)u P1 + u^2 P2
      this.tempBezier
        .set(0, 0, 0)
        .addScaledVector(this.flightStart, oneMinusU * oneMinusU)
        .addScaledVector(this.flightControl, 2 * oneMinusU * u)
        .addScaledVector(this.flightEnd, u * u);

      this.currentLookAt.copy(this.tempBezier).add(this.panOffset);
      this.azimuth += (this.targetAzimuth - this.azimuth) * angleAlpha;
      this.polar += (this.targetPolar - this.polar) * angleAlpha;
      this.distance += (this.targetDistance - this.distance) * angleAlpha;
      if (this.flightProgress >= 1) {
        this.flightActive = false;
      }
    } else {
      const desiredCenter = this.desiredOffset
        .copy(this.targetAnchor)
        .add(this.panOffset);
      this.currentLookAt.lerp(desiredCenter, followAlpha);
      this.azimuth += (this.targetAzimuth - this.azimuth) * angleAlpha;
      this.polar += (this.targetPolar - this.polar) * angleAlpha;
      this.distance += (this.targetDistance - this.distance) * angleAlpha;
    }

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
    const shiftAmount = this.inspectorShiftFactor * this.distance * 0.16;

    this.composedTarget
      .copy(this.currentLookAt)
      .addScaledVector(this.rightAxis, shiftAmount);

    this.camera.position.copy(this.composedTarget).add(this.desiredOffset);
    this.camera.lookAt(this.composedTarget);

    this.travelDirection.subVectors(this.camera.position, this.prevCamPos);
    if (this.travelDirection.lengthSq() < 0.0001) {
      this.travelDirection.copy(this.forwardAxis);
    }
  }

  public syncImmediate(): void {
    this.flightActive = false;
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
      near: this.camera.near,
      far: this.camera.far,
      flightActive: this.flightActive,
    };
  }
}
