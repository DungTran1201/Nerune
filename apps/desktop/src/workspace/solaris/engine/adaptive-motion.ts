import type { SolarisMotionIntensity } from "@vrm/platform-contracts";
import type { SolarisMotionMultipliers, SolarisMotionState } from "./types.js";

export const MAX_FRAME_DELTA_SECONDS = 0.05;

const BASE_STATE_MULTIPLIERS: Record<
  SolarisMotionState,
  SolarisMotionMultipliers
> = {
  ambient: { planetOrbit: 1.0, axialRotation: 1.0, satelliteOrbit: 0.0 },
  focus: { planetOrbit: 0.75, axialRotation: 0.8, satelliteOrbit: 1.0 },
  inspection: { planetOrbit: 0.65, axialRotation: 0.65, satelliteOrbit: 0.75 },
  overlay: { planetOrbit: 0.45, axialRotation: 0.5, satelliteOrbit: 0.55 },
  inactive: { planetOrbit: 0.0, axialRotation: 0.0, satelliteOrbit: 0.0 },
};

const INTENSITY_SCALE: Record<SolarisMotionIntensity, number> = {
  full: 1.25,
  balanced: 1.0,
  minimal: 0.3,
};

export class AdaptiveMotionController {
  private state: SolarisMotionState = "ambient";
  private intensity: SolarisMotionIntensity = "balanced";
  private reducedMotion = false;
  private suspended = false;

  private current: SolarisMotionMultipliers = {
    ...BASE_STATE_MULTIPLIERS.ambient,
  };

  public setMotionState(state: SolarisMotionState): void {
    this.state = state;
  }

  public getMotionState(): SolarisMotionState {
    if (this.suspended) return "inactive";
    return this.state;
  }

  public setIntensity(intensity: SolarisMotionIntensity): void {
    this.intensity = intensity;
  }

  public getIntensity(): SolarisMotionIntensity {
    return this.intensity;
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public setSuspended(suspended: boolean): void {
    this.suspended = suspended;
  }

  public isSuspended(): boolean {
    return this.suspended;
  }

  public getTargetMultipliers(): SolarisMotionMultipliers {
    if (this.suspended) {
      return { ...BASE_STATE_MULTIPLIERS.inactive };
    }
    const base = BASE_STATE_MULTIPLIERS[this.state];
    const scale = this.reducedMotion ? 0.05 : INTENSITY_SCALE[this.intensity];
    return {
      planetOrbit: base.planetOrbit * scale,
      axialRotation: base.axialRotation * scale,
      satelliteOrbit: base.satelliteOrbit * scale,
    };
  }

  public getCurrentMultipliers(): SolarisMotionMultipliers {
    return { ...this.current };
  }

  /**
   * Clamps abnormally large frame deltas (e.g. after background throttling)
   * and smoothly interpolates angular velocity multipliers without resetting phases.
   */
  public step(rawDeltaSeconds: number): {
    dt: number;
    multipliers: SolarisMotionMultipliers;
  } {
    const dt = Number.isFinite(rawDeltaSeconds)
      ? Math.max(0, Math.min(MAX_FRAME_DELTA_SECONDS, rawDeltaSeconds))
      : 0;

    const target = this.getTargetMultipliers();
    if (this.suspended) {
      this.current = { ...BASE_STATE_MULTIPLIERS.inactive };
      return { dt: 0, multipliers: this.getCurrentMultipliers() };
    }

    const alpha = dt > 0 ? 1 - Math.exp(-6.5 * dt) : 0;
    this.current.planetOrbit +=
      (target.planetOrbit - this.current.planetOrbit) * alpha;
    this.current.axialRotation +=
      (target.axialRotation - this.current.axialRotation) * alpha;
    this.current.satelliteOrbit +=
      (target.satelliteOrbit - this.current.satelliteOrbit) * alpha;

    return { dt, multipliers: this.getCurrentMultipliers() };
  }
}
