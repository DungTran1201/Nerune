import * as THREE from "three";
import type {
  GalaxyEnvironmentMode,
  HyperspacePhase,
  HyperspaceStateSnapshot,
} from "./galaxy-types.js";

export interface SavedCameraSnapshot {
  azimuth: number;
  polar: number;
  distance: number;
  panOffset: THREE.Vector3;
  lookAt: THREE.Vector3;
  targetAnchor: THREE.Vector3;
  wasArmView: boolean;
  armSystemId: string | null;
}

export interface HyperspaceFrameOutput {
  phase: HyperspacePhase;
  environmentMode: GalaxyEnvironmentMode;
  galaxyFade: number; // 0..1
  nonTargetSystemsFade: number; // 0..1
  localSpaceFade: number; // 0..1
  localSystemReveal: number; // 0..1 (staged 0..1 for arrival/fadeout)
  streakSpeedNorm: number; // 0..1
  streakIntensity: number; // 0..1
  fovOffsetDeg: number; // 0..+9 deg smooth velocity widen
  cameraFlightAlpha: number | null; // null when interactive, 0..1 when driving flight path
  arrivalRebaseNow: boolean;
  leaveRebaseNow: boolean;
  completedNow: boolean;
}

const OUTBOUND_SEQUENCE: Array<{
  phase: HyperspacePhase;
  duration: number;
  label: string;
}> = [
  { phase: "TARGET_LOCK", duration: 0.32, label: "Target Lock" },
  { phase: "GALAXY_FADE_OUT", duration: 0.48, label: "Departing Galaxy" },
  {
    phase: "HYPERSPACE_ACCELERATION",
    duration: 0.44,
    label: "Hyperspace Accel",
  },
  {
    phase: "INTERSTELLAR_TRAVEL",
    duration: 0.86,
    label: "Interstellar Travel",
  },
  { phase: "HYPERSPACE_DECELERATION", duration: 0.52, label: "Decelerating" },
  { phase: "SYSTEM_ARRIVAL", duration: 0.16, label: "System Arrival" },
  {
    phase: "LOCAL_ENVIRONMENT_REVEAL",
    duration: 0.68,
    label: "Revealing System",
  },
];

const RETURN_SEQUENCE: Array<{
  phase: HyperspacePhase;
  duration: number;
  label: string;
}> = [
  { phase: "SYSTEM_FADE_OUT", duration: 0.42, label: "Clearing System" },
  {
    phase: "HYPERSPACE_ACCELERATION",
    duration: 0.42,
    label: "Hyperspace Accel",
  },
  {
    phase: "INTERSTELLAR_RETURN",
    duration: 0.78,
    label: "Interstellar Return",
  },
  { phase: "HYPERSPACE_DECELERATION", duration: 0.48, label: "Decelerating" },
  { phase: "GALAXY_REVEAL", duration: 0.52, label: "Entering Galaxy" },
];

const JUMP_SEQUENCE: Array<{
  phase: HyperspacePhase;
  duration: number;
  label: string;
}> = [
  { phase: "TARGET_LOCK", duration: 0.24, label: "Target Lock" },
  { phase: "SYSTEM_FADE_OUT", duration: 0.36, label: "Clearing System" },
  {
    phase: "HYPERSPACE_ACCELERATION",
    duration: 0.42,
    label: "Hyperspace Accel",
  },
  {
    phase: "INTERSTELLAR_TRAVEL",
    duration: 0.84,
    label: "Interstellar Travel",
  },
  { phase: "HYPERSPACE_DECELERATION", duration: 0.5, label: "Decelerating" },
  { phase: "SYSTEM_ARRIVAL", duration: 0.16, label: "System Arrival" },
  {
    phase: "LOCAL_ENVIRONMENT_REVEAL",
    duration: 0.64,
    label: "Revealing System",
  },
];

function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Deterministic finite state machine driving:
 * 1. Outbound Galaxy Overview -> Target Lock -> Fade -> Accel -> Interstellar Travel -> Decel -> Arrival -> Local Reveal -> Star System Focus
 * 2. Return Star System Focus -> Fade -> Accel -> Interstellar Return -> Decel -> Galaxy Reveal -> Galaxy Overview
 * 3. Direct System-to-System interstellar jump while preserving overview camera history.
 */
export class HyperspaceController {
  private direction: "idle" | "outbound" | "return" = "idle";
  private sequence: Array<{
    phase: HyperspacePhase;
    duration: number;
    label: string;
  }> = [];
  private stepIndex = 0;
  private stepElapsed = 0;
  private steadyPhase: HyperspacePhase = "GALAXY_OVERVIEW";
  private timeScale = 1.0;

  private targetSystemId: string | null = null;
  private targetSystemName: string | null = null;
  private targetAgentName: string | null = null;

  private savedOverviewCamera: SavedCameraSnapshot | null = null;
  private arrivalRebasedForTrip = false;
  private leaveRebasedForTrip = false;

  public getPhase(): HyperspacePhase {
    if (this.direction === "idle") return this.steadyPhase;
    return this.sequence[this.stepIndex]?.phase ?? this.steadyPhase;
  }

  public isTransitioning(): boolean {
    return this.direction !== "idle";
  }

  public isLocked(): boolean {
    return this.direction !== "idle";
  }

  public getEnvironmentMode(): GalaxyEnvironmentMode {
    const p = this.getPhase();
    if (
      p === "STAR_SYSTEM_FOCUS" ||
      p === "LOCAL_ENVIRONMENT_REVEAL" ||
      p === "SYSTEM_ARRIVAL"
    ) {
      return "local";
    }
    if (
      p === "HYPERSPACE_ACCELERATION" ||
      p === "INTERSTELLAR_TRAVEL" ||
      p === "INTERSTELLAR_RETURN" ||
      p === "HYPERSPACE_DECELERATION"
    ) {
      return "hyperspace";
    }
    if (p === "SYSTEM_FADE_OUT") {
      return "local";
    }
    return "galaxy";
  }

  public setSteadyState(phase: HyperspacePhase, systemId: string | null): void {
    this.direction = "idle";
    this.sequence = [];
    this.steadyPhase = phase;
    this.targetSystemId = systemId;
  }

  public setSavedOverviewCamera(snapshot: SavedCameraSnapshot): void {
    this.savedOverviewCamera = {
      ...snapshot,
      panOffset: snapshot.panOffset.clone(),
      lookAt: snapshot.lookAt.clone(),
      targetAnchor: snapshot.targetAnchor.clone(),
    };
  }

  public getSavedOverviewCamera(): SavedCameraSnapshot | null {
    return this.savedOverviewCamera;
  }

  public startOutbound(params: {
    targetSystemId: string;
    targetSystemName: string;
    targetAgentName: string;
    fromLocalSystem: boolean;
    reducedMotion: boolean;
    overviewSnapshot?: SavedCameraSnapshot;
  }): void {
    if (params.overviewSnapshot && !params.fromLocalSystem) {
      this.setSavedOverviewCamera(params.overviewSnapshot);
    }
    this.timeScale = params.reducedMotion ? 0.35 : 1.0;
    this.direction = "outbound";
    this.sequence = params.fromLocalSystem
      ? [...JUMP_SEQUENCE]
      : [...OUTBOUND_SEQUENCE];
    this.stepIndex = 0;
    this.stepElapsed = 0;
    this.arrivalRebasedForTrip = false;
    this.leaveRebasedForTrip = false;
    this.targetSystemId = params.targetSystemId;
    this.targetSystemName = params.targetSystemName;
    this.targetAgentName = params.targetAgentName;
  }

  public startReturn(params: {
    currentSystemId: string | null;
    currentSystemName: string | null;
    currentAgentName: string | null;
    reducedMotion: boolean;
  }): void {
    this.timeScale = params.reducedMotion ? 0.35 : 1.0;
    this.direction = "return";
    this.sequence = [...RETURN_SEQUENCE];
    this.stepIndex = 0;
    this.stepElapsed = 0;
    this.arrivalRebasedForTrip = false;
    this.leaveRebasedForTrip = false;
    this.targetSystemId = params.currentSystemId;
    this.targetSystemName = params.currentSystemName;
    this.targetAgentName = params.currentAgentName;
  }

  /**
   * Advances straight to destination steady state when user requests Skip / Quick Arrive.
   */
  public skipToEnd(): HyperspaceFrameOutput {
    if (this.direction === "outbound") {
      const needRebase = !this.arrivalRebasedForTrip;
      this.arrivalRebasedForTrip = true;
      this.direction = "idle";
      this.steadyPhase = "STAR_SYSTEM_FOCUS";
      return {
        phase: "STAR_SYSTEM_FOCUS",
        environmentMode: "local",
        galaxyFade: 0,
        nonTargetSystemsFade: 0,
        localSpaceFade: 1,
        localSystemReveal: 1,
        streakSpeedNorm: 0,
        streakIntensity: 0,
        fovOffsetDeg: 0,
        cameraFlightAlpha: 1,
        arrivalRebaseNow: needRebase,
        leaveRebaseNow: false,
        completedNow: true,
      };
    }

    if (this.direction === "return") {
      const needLeaveRebase = !this.leaveRebasedForTrip;
      this.leaveRebasedForTrip = true;
      this.direction = "idle";
      this.steadyPhase = "GALAXY_OVERVIEW";
      return {
        phase: "GALAXY_OVERVIEW",
        environmentMode: "galaxy",
        galaxyFade: 1,
        nonTargetSystemsFade: 1,
        localSpaceFade: 0,
        localSystemReveal: 0,
        streakSpeedNorm: 0,
        streakIntensity: 0,
        fovOffsetDeg: 0,
        cameraFlightAlpha: 1,
        arrivalRebaseNow: false,
        leaveRebaseNow: needLeaveRebase,
        completedNow: true,
      };
    }

    return this.buildSteadyOutput();
  }

  public step(dt: number): HyperspaceFrameOutput {
    if (this.direction === "idle" || this.sequence.length === 0) {
      return this.buildSteadyOutput();
    }

    const safeDt = Math.max(0, Math.min(0.05, dt));
    this.stepElapsed += safeDt;

    let arrivalRebaseNow = false;
    let leaveRebaseNow = false;
    let completedNow = false;

    while (
      this.stepIndex < this.sequence.length &&
      this.stepElapsed >=
        Math.max(0.05, this.sequence[this.stepIndex]!.duration * this.timeScale)
    ) {
      const finished = this.sequence[this.stepIndex]!;
      const dur = Math.max(0.05, finished.duration * this.timeScale);
      this.stepElapsed -= dur;

      if (finished.phase === "SYSTEM_FADE_OUT" && !this.leaveRebasedForTrip) {
        leaveRebaseNow = true;
        this.leaveRebasedForTrip = true;
      }

      this.stepIndex += 1;
      if (this.stepIndex >= this.sequence.length) {
        if (this.direction === "outbound") {
          if (!this.arrivalRebasedForTrip) {
            arrivalRebaseNow = true;
            this.arrivalRebasedForTrip = true;
          }
          this.steadyPhase = "STAR_SYSTEM_FOCUS";
        } else {
          this.steadyPhase = "GALAXY_OVERVIEW";
        }
        this.direction = "idle";
        this.stepElapsed = 0;
        completedNow = true;
        break;
      } else {
        const entered = this.sequence[this.stepIndex]!;
        if (entered.phase === "SYSTEM_ARRIVAL" && !this.arrivalRebasedForTrip) {
          arrivalRebaseNow = true;
          this.arrivalRebasedForTrip = true;
        }
      }
    }

    if (this.direction === "idle") {
      const steady = this.buildSteadyOutput();
      steady.arrivalRebaseNow = arrivalRebaseNow;
      steady.leaveRebaseNow = leaveRebaseNow;
      steady.completedNow = completedNow;
      return steady;
    }

    const activeStep = this.sequence[this.stepIndex]!;
    const activeDur = Math.max(0.05, activeStep.duration * this.timeScale);
    const t = Math.max(0, Math.min(1, this.stepElapsed / activeDur));
    const s = smoothstep(t);

    if (
      activeStep.phase === "SYSTEM_ARRIVAL" &&
      !this.arrivalRebasedForTrip &&
      t >= 0.05
    ) {
      arrivalRebaseNow = true;
      this.arrivalRebasedForTrip = true;
    }

    return this.evaluatePhaseFrame(
      activeStep.phase,
      t,
      s,
      arrivalRebaseNow,
      leaveRebaseNow,
    );
  }

  private evaluatePhaseFrame(
    phase: HyperspacePhase,
    t: number,
    s: number,
    arrivalRebaseNow: boolean,
    leaveRebaseNow: boolean,
  ): HyperspaceFrameOutput {
    switch (phase) {
      case "TARGET_LOCK":
        return {
          phase,
          environmentMode: "galaxy",
          galaxyFade: 1,
          nonTargetSystemsFade: 1 - 0.35 * s,
          localSpaceFade: 0,
          localSystemReveal: 0,
          streakSpeedNorm: 0,
          streakIntensity: 0,
          fovOffsetDeg: 0,
          cameraFlightAlpha: 0,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "GALAXY_FADE_OUT":
        return {
          phase,
          environmentMode: "galaxy",
          galaxyFade: 1 - s,
          nonTargetSystemsFade: 0.65 * (1 - s),
          localSpaceFade: 0,
          localSystemReveal: 0.12 * s,
          streakSpeedNorm: 0.14 * s,
          streakIntensity: 0.18 * s,
          fovOffsetDeg: 1.5 * s,
          cameraFlightAlpha: 0.08 * s,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "SYSTEM_FADE_OUT":
        return {
          phase,
          environmentMode: "local",
          galaxyFade: 0,
          nonTargetSystemsFade: 0,
          localSpaceFade: 1 - 0.72 * s,
          localSystemReveal: 1 - s,
          streakSpeedNorm: 0.15 * s,
          streakIntensity: 0.2 * s,
          fovOffsetDeg: 1.5 * s,
          cameraFlightAlpha: null,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "HYPERSPACE_ACCELERATION":
        return {
          phase,
          environmentMode: "hyperspace",
          galaxyFade: 0,
          nonTargetSystemsFade: 0,
          localSpaceFade: 0,
          localSystemReveal: this.direction === "outbound" ? 0.15 : 0,
          streakSpeedNorm: 0.18 + 0.82 * s,
          streakIntensity: 0.22 + 0.78 * s,
          fovOffsetDeg: 1.5 + 7.5 * s,
          cameraFlightAlpha: 0.08 + 0.22 * s,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "INTERSTELLAR_TRAVEL":
      case "INTERSTELLAR_RETURN":
        return {
          phase,
          environmentMode: "hyperspace",
          galaxyFade: 0,
          nonTargetSystemsFade: 0,
          localSpaceFade: 0,
          localSystemReveal: phase === "INTERSTELLAR_TRAVEL" ? 0.15 : 0,
          streakSpeedNorm: 1.0,
          streakIntensity: 0.96,
          fovOffsetDeg: 9.0,
          cameraFlightAlpha: 0.3 + 0.45 * t,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "HYPERSPACE_DECELERATION":
        return {
          phase,
          environmentMode: "hyperspace",
          galaxyFade: this.direction === "return" ? 0.32 * s : 0,
          nonTargetSystemsFade: this.direction === "return" ? 0.22 * s : 0,
          localSpaceFade: this.direction === "outbound" ? 0.55 * s : 0,
          localSystemReveal: this.direction === "outbound" ? 0.2 : 0,
          streakSpeedNorm: Math.max(0.05, 1.0 - s),
          streakIntensity: Math.max(0, 0.96 * (1 - s)),
          fovOffsetDeg: 9.0 * (1 - s),
          cameraFlightAlpha: 0.75 + 0.25 * s,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "SYSTEM_ARRIVAL":
        return {
          phase,
          environmentMode: "local",
          galaxyFade: 0,
          nonTargetSystemsFade: 0,
          localSpaceFade: 0.55 + 0.35 * s,
          localSystemReveal: 0.2 + 0.22 * s,
          streakSpeedNorm: 0,
          streakIntensity: 0,
          fovOffsetDeg: 0,
          cameraFlightAlpha: 1,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "LOCAL_ENVIRONMENT_REVEAL":
        return {
          phase,
          environmentMode: "local",
          galaxyFade: 0,
          nonTargetSystemsFade: 0,
          localSpaceFade: 0.9 + 0.1 * s,
          localSystemReveal: 0.42 + 0.58 * s,
          streakSpeedNorm: 0,
          streakIntensity: 0,
          fovOffsetDeg: 0,
          cameraFlightAlpha: null,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      case "GALAXY_REVEAL":
        return {
          phase,
          environmentMode: "galaxy",
          galaxyFade: 0.32 + 0.68 * s,
          nonTargetSystemsFade: 0.22 + 0.78 * s,
          localSpaceFade: 0,
          localSystemReveal: 0,
          streakSpeedNorm: 0,
          streakIntensity: 0,
          fovOffsetDeg: 0,
          cameraFlightAlpha: null,
          arrivalRebaseNow,
          leaveRebaseNow,
          completedNow: false,
        };

      default:
        return this.buildSteadyOutput();
    }
  }

  private buildSteadyOutput(): HyperspaceFrameOutput {
    const isLocal = this.steadyPhase === "STAR_SYSTEM_FOCUS";
    return {
      phase: this.steadyPhase,
      environmentMode: isLocal ? "local" : "galaxy",
      galaxyFade: isLocal ? 0 : 1,
      nonTargetSystemsFade: isLocal ? 0 : 1,
      localSpaceFade: isLocal ? 1 : 0,
      localSystemReveal: isLocal ? 1 : 0,
      streakSpeedNorm: 0,
      streakIntensity: 0,
      fovOffsetDeg: 0,
      cameraFlightAlpha: null,
      arrivalRebaseNow: false,
      leaveRebaseNow: false,
      completedNow: false,
    };
  }

  public getSnapshot(): HyperspaceStateSnapshot {
    const phase = this.getPhase();
    let progress = 0;
    let phaseLabel =
      phase === "STAR_SYSTEM_FOCUS"
        ? "Isolated Local System"
        : phase === "GALAXY_ARM_VIEW"
          ? "Galactic Arm View"
          : "Galaxy Overview";

    if (this.direction !== "idle" && this.sequence.length > 0) {
      let totalDur = 0;
      let elapsedTotal = 0;
      for (let i = 0; i < this.sequence.length; i++) {
        const d = Math.max(0.05, this.sequence[i]!.duration * this.timeScale);
        totalDur += d;
        if (i < this.stepIndex) elapsedTotal += d;
        else if (i === this.stepIndex) {
          elapsedTotal += Math.min(d, this.stepElapsed);
        }
      }
      progress = totalDur > 0 ? Math.min(1, elapsedTotal / totalDur) : 1;
      phaseLabel = this.sequence[this.stepIndex]?.label ?? phaseLabel;
    }

    return {
      active: this.direction !== "idle",
      locked: this.isLocked(),
      direction: this.direction,
      phase,
      phaseLabel,
      progress: Number(progress.toFixed(3)),
      targetSystemId: this.targetSystemId,
      targetSystemName: this.targetSystemName,
      targetAgentName: this.targetAgentName,
    };
  }
}
