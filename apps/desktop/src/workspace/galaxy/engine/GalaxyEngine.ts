import * as THREE from "three";
import type { GalaxyDefinition } from "../domain/star-system-model.js";
import { GalaxyCamera } from "./GalaxyCamera.js";
import { GalaxyScene } from "./GalaxyScene.js";
import {
  HyperspaceController,
  type HyperspaceFrameOutput,
} from "./HyperspaceController.js";
import type {
  GalaxyEngineCallbacks,
  GalaxyEngineStateSnapshot,
  GalaxyHoverTarget,
  GalaxyPerformanceStats,
  GalaxyProjectedSystemLabel,
  GalaxyQualityLevel,
  GalaxySimulationControls,
  GalaxyViewMode,
} from "./galaxy-types.js";

export const MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05;

/**
 * Unified Andromeda Agent Galaxy Three.js Engine.
 * - Single WebGLRenderer, single THREE.Scene, single PerspectiveCamera, single RAF loop.
 * - Separates Galactic Differential Rotation clock from Local Star System orbital clock.
 * - Zero dependency on Vue or Pinia proxies.
 * - Honest real-time telemetry (FPS, CPU Frame Time, Draw Calls, Triangles, Points, Instances).
 */
export class GalaxyEngine {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: GalaxyEngineCallbacks;

  private renderer: THREE.WebGLRenderer | null = null;
  private galaxyScene: GalaxyScene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private cameraController: GalaxyCamera | null = null;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly tempVec = new THREE.Vector3();
  private readonly tempCamPos = new THREE.Vector3();

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private localSimulationTime = 0;
  private galacticTime = 0;
  private disposed = false;
  private webglSupported = true;
  private suspended = false;
  private reducedMotion = false;

  private readonly hyperspace = new HyperspaceController();
  private lastHyperspaceFrame: HyperspaceFrameOutput = {
    phase: "GALAXY_OVERVIEW",
    environmentMode: "galaxy",
    galaxyFade: 1,
    nonTargetSystemsFade: 1,
    localSpaceFade: 0,
    localSystemReveal: 0,
    streakSpeedNorm: 0,
    streakIntensity: 0,
    fovOffsetDeg: 0,
    cameraFlightAlpha: null,
    arrivalRebaseNow: false,
    leaveRebaseNow: false,
    completedNow: false,
  };
  private leavingSystemId: string | null = null;
  private hyperspaceHudTimer = 0;

  private mode: GalaxyViewMode = "overview";
  private focusedSystemId: string | null = null;
  private selectedPlanetId: string | null = null;
  private selectedSatelliteId: string | null = null;
  private selectedAsteroidResourceId: string | null = null;
  private selectedAsteroidBeltType: "skills" | "rules" | null = null;
  private hoveredTarget: GalaxyHoverTarget | null = null;
  private inspectorOpen = false;

  private controls: GalaxySimulationControls = {
    paused: false,
    speedMultiplier: 1.0,
    qualityLevel: "balanced",
    galaxyRotationEnabled: true,
    showSpiralArms: true,
    showNebula: true,
    showStarfield: true,
    showSystemOrbits: false,
    showPlanetOrbits: true,
    showAsteroidBelts: true,
    showLabels: true,
  };

  private fpsSamples: number[] = [];
  private cpuFrameSamples: number[] = [];
  private currentFps = 0;
  private currentCpuFrameMs = 0;
  private lastTransitionMs = 0;
  private statsBroadcastTimer = 0;
  private hasInitialRenderStats = false;

  private pointerDownPos: { x: number; y: number } | null = null;
  private lastPointerPos: { x: number; y: number } | null = null;
  private dragButton = 0;
  private isDraggingCamera = false;
  private pendingStarFocusId: string | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private reducedMotionMedia: MediaQueryList | null = null;

  private readonly boundPointerDown = (e: PointerEvent) =>
    this.onPointerDown(e);
  private readonly boundPointerMove = (e: PointerEvent) =>
    this.onPointerMove(e);
  private readonly boundPointerUp = (e: PointerEvent) => this.onPointerUp(e);
  private readonly boundPointerLeave = () => this.onPointerLeave();
  private readonly boundWheel = (e: WheelEvent) => this.onWheel(e);
  private readonly boundContextMenu = (e: MouseEvent) => e.preventDefault();
  private readonly boundVisibilityChange = () => this.onVisibilityChange();
  private readonly boundReducedMotionChange = (e: MediaQueryListEvent) => {
    this.reducedMotion = e.matches;
    this.emitState();
  };

  constructor(
    container: HTMLElement,
    canvas: HTMLCanvasElement,
    galaxy: GalaxyDefinition,
    callbacks: GalaxyEngineCallbacks = {},
  ) {
    this.container = container;
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.initMediaQueries();
    this.initWebGL(galaxy);
  }

  private initMediaQueries(): void {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      try {
        this.reducedMotionMedia = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        );
        this.reducedMotion = this.reducedMotionMedia.matches;
        this.reducedMotionMedia.addEventListener?.(
          "change",
          this.boundReducedMotionChange,
        );
      } catch {
        // Ignore in headless environments
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.boundVisibilityChange);
      if (document.hidden) {
        this.suspended = true;
      }
    }
  }

  private initWebGL(galaxy: GalaxyDefinition): void {
    let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    try {
      if (typeof WebGLRenderingContext !== "undefined") {
        gl =
          this.canvas.getContext("webgl2", { antialias: true, alpha: false }) ||
          this.canvas.getContext("webgl", { antialias: true, alpha: false });
      }
    } catch {
      gl = null;
    }

    if (!gl) {
      this.webglSupported = false;
      this.emitState();
      this.callbacks.onWebGLUnavailable?.();
      return;
    }

    const width = Math.max(320, this.container.clientWidth || 1080);
    const height = Math.max(240, this.container.clientHeight || 680);
    const dpr = Math.min(
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
      2,
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      context: gl,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(0x02040b, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.galaxyScene = new GalaxyScene(galaxy, this.controls.qualityLevel);
    this.galaxyScene.setPixelRatio(dpr);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 2.5, 12000);
    this.cameraController = new GalaxyCamera(this.camera);
    this.cameraController.setGalaxyBounds(this.galaxyScene.bounds);
    this.cameraController.fitGalaxy(this.galaxyScene.bounds);
    this.cameraController.syncImmediate();

    this.syncLOD();
    this.attachListeners();
    this.startLoop();
    this.emitState();
  }

  private attachListeners(): void {
    this.canvas.addEventListener("pointerdown", this.boundPointerDown);
    this.canvas.addEventListener("pointermove", this.boundPointerMove);
    window.addEventListener("pointerup", this.boundPointerUp);
    this.canvas.addEventListener("pointerleave", this.boundPointerLeave);
    this.canvas.addEventListener("wheel", this.boundWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.boundContextMenu);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w <= 0 || h <= 0) {
          this.suspended = true;
          this.stopLoop();
          return;
        }
        this.resize(w, h);
        if (typeof document === "undefined" || !document.hidden) {
          this.suspended = false;
          this.startLoop();
        }
      });
      this.resizeObserver.observe(this.container);
    }
  }

  public resize(width: number, height: number): void {
    if (!this.renderer || !this.camera || width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  public syncGalaxyData(nextGalaxy: GalaxyDefinition): void {
    if (!this.galaxyScene || this.disposed) return;
    this.galaxyScene.syncGalaxyData(nextGalaxy);
    this.syncLOD();
    this.emitState();
  }

  public fitGalaxy(): void {
    this.selectOverview();
  }

  private ensureUnrebasedForGalaxy(): void {
    if (!this.galaxyScene || !this.cameraController) return;
    for (const sys of this.galaxyScene.systems.values()) {
      if (sys.isLocalRebased()) {
        const galPos = sys.getGalacticWorldPositionAtTime(
          this.galacticTime,
          this.tempVec,
        );
        sys.setLocalRebaseActive(false, this.galacticTime);
        this.cameraController.shiftFrameOffset(
          { x: galPos.x, y: galPos.y, z: galPos.z },
          false,
        );
      }
    }
  }

  private applyHyperspaceFrame(out: HyperspaceFrameOutput): void {
    this.lastHyperspaceFrame = out;
    if (!this.galaxyScene || !this.cameraController) return;

    if (out.leaveRebaseNow) {
      const leaveId = this.leavingSystemId;
      const leavingSys = leaveId ? this.galaxyScene.systems.get(leaveId) : null;
      if (leavingSys && leavingSys.isLocalRebased()) {
        const galPos = leavingSys.getGalacticWorldPositionAtTime(
          this.galacticTime,
          this.tempVec,
        );
        leavingSys.setLocalRebaseActive(false, this.galacticTime);
        this.cameraController.shiftFrameOffset(
          { x: galPos.x, y: galPos.y, z: galPos.z },
          false,
        );
      }
      if (this.hyperspace.getSnapshot().direction === "return") {
        this.cameraController.beginHyperspaceReturn(
          this.hyperspace.getSavedOverviewCamera(),
        );
      } else if (this.focusedSystemId) {
        const destSys = this.galaxyScene.systems.get(this.focusedSystemId);
        if (destSys) {
          const destPos = destSys.getGalacticWorldPositionAtTime(
            this.galacticTime,
            this.tempVec,
          );
          this.cameraController.beginHyperspaceOutbound(
            destPos,
            destSys.definition.orbit.boundaryRadius,
          );
        }
      }
      this.leavingSystemId = null;
    }

    if (out.arrivalRebaseNow && this.focusedSystemId) {
      const destSys = this.galaxyScene.systems.get(this.focusedSystemId);
      if (destSys && !destSys.isLocalRebased()) {
        const galPos = destSys.getGalacticWorldPositionAtTime(
          this.galacticTime,
          this.tempVec,
        );
        destSys.setLocalRebaseActive(true, this.galacticTime);
        this.cameraController.shiftFrameOffset(
          { x: -galPos.x, y: -galPos.y, z: -galPos.z },
          true,
        );
      }
    }

    this.cameraController.applyHyperspaceMotion(
      out.cameraFlightAlpha,
      out.fovOffsetDeg,
    );

    if (
      out.phase === "STAR_SYSTEM_FOCUS" &&
      this.focusedSystemId &&
      this.pendingStarFocusId === this.focusedSystemId
    ) {
      this.pendingStarFocusId = null;
      const sys = this.galaxyScene.systems.get(this.focusedSystemId);
      if (sys) {
        const starPos = sys.getStarWorldPosition(this.tempVec);
        this.cameraController.focusStar(
          starPos,
          sys.definition.star.radius,
          sys.definition.orbit.boundaryRadius,
        );
      }
    }
  }

  public skipHyperspace(): void {
    if (!this.hyperspace.isTransitioning()) return;
    const out = this.hyperspace.skipToEnd();
    this.applyHyperspaceFrame(out);
    if (out.phase === "STAR_SYSTEM_FOCUS" && this.focusedSystemId) {
      const sys = this.galaxyScene?.systems.get(this.focusedSystemId);
      if (sys) {
        if (!sys.isLocalRebased()) {
          sys.setLocalRebaseActive(true, this.galacticTime);
        }
        if (this.pendingStarFocusId === this.focusedSystemId) {
          this.pendingStarFocusId = null;
          const starPos = sys.getStarWorldPosition(this.tempVec);
          this.cameraController?.focusStar(
            starPos,
            sys.definition.star.radius,
            sys.definition.orbit.boundaryRadius,
          );
        } else {
          this.cameraController?.focusSystem(
            { x: 0, y: 0, z: 0 },
            sys.definition.orbit.boundaryRadius,
          );
        }
        this.cameraController?.syncImmediate();
      }
    } else if (out.phase === "GALAXY_OVERVIEW") {
      this.focusedSystemId = null;
      this.mode = "overview";
      const saved = this.hyperspace.getSavedOverviewCamera();
      if (saved && this.cameraController) {
        this.cameraController.beginHyperspaceReturn(saved);
        this.cameraController.applyHyperspaceMotion(1, 0);
        this.cameraController.syncImmediate();
      } else {
        this.cameraController?.fitGalaxy(this.galaxyScene?.bounds);
        this.cameraController?.syncImmediate();
      }
    }
    this.leavingSystemId = null;
    this.galaxyScene?.hyperspace.reset();
    this.cameraController?.applyHyperspaceMotion(null, 0);
    this.lastHyperspaceFrame = out;
    this.syncLOD();
    this.emitState();
  }

  public selectOverview(): void {
    const start = performance.now();
    const inLocalOrOutbound =
      this.hyperspace.getEnvironmentMode() === "local" ||
      (this.focusedSystemId !== null &&
        this.mode !== "overview" &&
        this.mode !== "arm");

    if (
      inLocalOrOutbound &&
      this.focusedSystemId &&
      (!this.hyperspace.isTransitioning() ||
        this.hyperspace.getSnapshot().direction === "outbound")
    ) {
      const activeId = this.focusedSystemId;
      const sys = this.galaxyScene?.systems.get(activeId);
      if (this.hyperspace.getSnapshot().direction === "outbound") {
        // Return cleanly from mid-flight outbound without losing position
        this.ensureUnrebasedForGalaxy();
        this.cameraController?.applyHyperspaceMotion(null, 0);
      }
      this.leavingSystemId = activeId;
      this.mode = "overview";
      this.focusedSystemId = null;
      this.selectedPlanetId = null;
      this.selectedSatelliteId = null;
      this.selectedAsteroidResourceId = null;
      this.selectedAsteroidBeltType = null;
      this.hoveredTarget = null;
      this.hyperspace.startReturn({
        currentSystemId: activeId,
        currentSystemName: sys?.definition.name ?? activeId,
        currentAgentName: sys?.definition.star.profile.name ?? "",
        reducedMotion: this.reducedMotion,
      });
      this.applyHyperspaceFrame(this.hyperspace.step(0));
      this.syncLOD();
      this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
      this.emitState();
      return;
    }

    this.ensureUnrebasedForGalaxy();
    this.hyperspace.setSteadyState("GALAXY_OVERVIEW", null);
    this.galaxyScene?.hyperspace.reset();
    this.cameraController?.applyHyperspaceMotion(null, 0);
    this.leavingSystemId = null;
    this.mode = "overview";
    this.focusedSystemId = null;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.cameraController?.fitGalaxy(this.galaxyScene?.bounds);
    this.lastHyperspaceFrame = {
      phase: "GALAXY_OVERVIEW",
      environmentMode: "galaxy",
      galaxyFade: 1,
      nonTargetSystemsFade: 1,
      localSpaceFade: 0,
      localSystemReveal: 0,
      streakSpeedNorm: 0,
      streakIntensity: 0,
      fovOffsetDeg: 0,
      cameraFlightAlpha: null,
      arrivalRebaseNow: false,
      leaveRebaseNow: false,
      completedNow: false,
    };
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectArmView(systemId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    const start = performance.now();
    this.ensureUnrebasedForGalaxy();
    this.galaxyScene?.hyperspace.reset();
    this.cameraController?.applyHyperspaceMotion(null, 0);
    this.hyperspace.setSteadyState("GALAXY_ARM_VIEW", systemId);
    this.leavingSystemId = null;
    this.mode = "arm";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    const pos = sys.getGalacticWorldPositionAtTime(
      this.galacticTime,
      this.tempVec,
    );
    this.cameraController?.focusArm(pos, 520);
    this.lastHyperspaceFrame = {
      phase: "GALAXY_ARM_VIEW",
      environmentMode: "galaxy",
      galaxyFade: 1,
      nonTargetSystemsFade: 1,
      localSpaceFade: 0,
      localSystemReveal: 0,
      streakSpeedNorm: 0,
      streakIntensity: 0,
      fovOffsetDeg: 0,
      cameraFlightAlpha: null,
      arrivalRebaseNow: false,
      leaveRebaseNow: false,
      completedNow: false,
    };
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectSystem(systemId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    const start = performance.now();

    // If already isolated inside this exact Star System, refocus without re-triggering hyperspace
    if (
      this.hyperspace.getEnvironmentMode() === "local" &&
      !this.hyperspace.isTransitioning() &&
      this.focusedSystemId === systemId
    ) {
      this.mode = "system";
      this.selectedPlanetId = null;
      this.selectedSatelliteId = null;
      this.selectedAsteroidResourceId = null;
      this.selectedAsteroidBeltType = null;
      const pos = sys.getSystemWorldPosition(this.tempVec);
      this.cameraController?.focusSystem(
        pos,
        sys.definition.orbit.boundaryRadius,
      );
      this.syncLOD();
      this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
      this.emitState();
      return;
    }

    if (
      this.hyperspace.isTransitioning() &&
      this.hyperspace.getSnapshot().targetSystemId === systemId &&
      this.hyperspace.getSnapshot().direction === "outbound"
    ) {
      return;
    }

    const fromLocalSystem =
      this.hyperspace.getEnvironmentMode() === "local" &&
      this.focusedSystemId !== null &&
      this.focusedSystemId !== systemId;

    const overviewSnapshot =
      !fromLocalSystem && this.cameraController
        ? this.cameraController.captureSnapshot(
            this.mode === "arm",
            this.focusedSystemId,
          )
        : undefined;

    if (fromLocalSystem) {
      this.leavingSystemId = this.focusedSystemId;
    } else {
      this.ensureUnrebasedForGalaxy();
      this.leavingSystemId = null;
    }

    this.mode = "system";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.hoveredTarget = null;

    this.hyperspace.startOutbound({
      targetSystemId: systemId,
      targetSystemName: sys.definition.name,
      targetAgentName: sys.definition.star.profile.name,
      fromLocalSystem,
      reducedMotion: this.reducedMotion,
      overviewSnapshot,
    });

    if (!fromLocalSystem) {
      const destPos = sys.getGalacticWorldPositionAtTime(
        this.galacticTime,
        this.tempVec,
      );
      this.cameraController?.beginHyperspaceOutbound(
        destPos,
        sys.definition.orbit.boundaryRadius,
      );
    }

    this.applyHyperspaceFrame(this.hyperspace.step(0));
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectStar(systemId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    if (
      this.hyperspace.getEnvironmentMode() !== "local" ||
      this.focusedSystemId !== systemId
    ) {
      this.pendingStarFocusId = systemId;
      this.selectSystem(systemId);
      return;
    }
    this.pendingStarFocusId = null;
    const start = performance.now();
    this.mode = "system";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    const starPos = sys.getStarWorldPosition(this.tempVec);
    this.cameraController?.focusStar(
      starPos,
      sys.definition.star.radius,
      sys.definition.orbit.boundaryRadius,
    );
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectPlanet(systemId: string, planetId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    const planet = sys?.planets.get(planetId);
    if (!sys || !planet) return;
    const start = performance.now();
    this.mode = "planet";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = planetId;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.syncLOD();
    this.galaxyScene?.update(this.galacticTime, this.localSimulationTime);
    const worldPos = sys.getPlanetWorldPosition(planetId, this.tempVec);
    if (worldPos) {
      this.cameraController?.focusPlanet(worldPos, planet.definition.radius);
    }
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectSatellite(
    systemId: string,
    planetId: string,
    satelliteId: string,
  ): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    const start = performance.now();
    this.mode = "resource";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = planetId;
    this.selectedSatelliteId = satelliteId;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.syncLOD();
    this.galaxyScene?.update(this.galacticTime, this.localSimulationTime);
    const worldPos = sys.getSatelliteWorldPosition(satelliteId, this.tempVec);
    if (worldPos) {
      const sat = sys.planets
        .get(planetId)
        ?.satellites.find((s) => s.definition.id === satelliteId);
      this.cameraController?.focusResource(
        worldPos,
        sat?.definition.radius ?? 0.25,
      );
    }
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectAsteroid(
    systemId: string,
    beltType: "skills" | "rules",
    resourceId: string,
  ): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    const start = performance.now();
    this.mode = "resource";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = resourceId;
    this.selectedAsteroidBeltType = beltType;
    this.syncLOD();
    this.galaxyScene?.update(this.galacticTime, this.localSimulationTime);
    const belt = beltType === "skills" ? sys.skillBelt : sys.ruleBelt;
    const ast = belt.getAsteroidByResourceId(resourceId);
    const worldPos = belt.getAsteroidWorldPosition(resourceId, this.tempVec);
    if (worldPos) {
      this.cameraController?.focusResource(worldPos, ast?.size ?? 0.45);
    }
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public setInspectorOpen(open: boolean): void {
    this.inspectorOpen = open;
    this.cameraController?.setInspectorOpen(open);
    this.emitState();
  }

  public setPaused(paused: boolean): void {
    this.controls = { ...this.controls, paused };
    this.emitState();
  }

  public setSpeedMultiplier(speed: number): void {
    const clamped = Math.max(0.1, Math.min(4.0, speed));
    this.controls = { ...this.controls, speedMultiplier: clamped };
    this.emitState();
  }

  public setGalaxyRotationEnabled(enabled: boolean): void {
    this.controls = { ...this.controls, galaxyRotationEnabled: enabled };
    this.emitState();
  }

  public setShowSpiralArms(showSpiralArms: boolean): void {
    this.controls = { ...this.controls, showSpiralArms };
    this.syncLOD();
    this.emitState();
  }

  public setShowNebula(showNebula: boolean): void {
    this.controls = { ...this.controls, showNebula };
    this.syncLOD();
    this.emitState();
  }

  public setShowStarfield(showStarfield: boolean): void {
    this.controls = { ...this.controls, showStarfield };
    this.syncLOD();
    this.emitState();
  }

  public setShowSystemOrbits(showSystemOrbits: boolean): void {
    this.controls = { ...this.controls, showSystemOrbits };
    this.syncLOD();
    this.emitState();
  }

  public setShowOrbits(showPlanetOrbits: boolean): void {
    this.controls = { ...this.controls, showPlanetOrbits };
    this.syncLOD();
    this.emitState();
  }

  public setShowAsteroidBelts(showAsteroidBelts: boolean): void {
    this.controls = { ...this.controls, showAsteroidBelts };
    this.syncLOD();
    this.emitState();
  }

  public setQualityLevel(qualityLevel: GalaxyQualityLevel): void {
    if (this.controls.qualityLevel === qualityLevel) return;
    this.controls = { ...this.controls, qualityLevel };
    this.galaxyScene?.setQualityLevel(qualityLevel);
    this.syncLOD();
    this.emitState();
  }

  public setShowLabels(showLabels: boolean): void {
    this.controls = { ...this.controls, showLabels };
    this.emitProjectedLabels();
    this.emitState();
  }

  public resetSimulation(): void {
    this.localSimulationTime = 0;
    this.galacticTime = 0;
    this.controls = {
      ...this.controls,
      paused: false,
      speedMultiplier: 1.0,
      galaxyRotationEnabled: true,
    };
    this.galaxyScene?.update(0, 0);
    this.galaxyScene?.syncFocusedLight(this.mode, this.focusedSystemId);
    this.emitState();
  }

  public resetCamera(): void {
    const boundary = this.focusedSystemId
      ? (this.galaxyScene?.systems.get(this.focusedSystemId)?.definition.orbit
          .boundaryRadius ?? 48)
      : 48;
    this.cameraController?.resetView(boundary);
  }

  private getLodTierLabel(): string {
    if (this.mode === "overview") return "LOD 0 · Overview";
    if (this.mode === "arm") return "LOD 1 · Galactic Arm";
    if (this.mode === "system") return "LOD 2 · Star System";
    return "LOD 3 · Resource";
  }

  public getPerformanceStats(): GalaxyPerformanceStats {
    const info = this.renderer?.info;
    return {
      fps: this.currentFps,
      cpuFrameMs: this.currentCpuFrameMs,
      drawCalls: info?.render.calls ?? 0,
      triangles: info?.render.triangles ?? 0,
      pointsCount: this.galaxyScene?.getVisiblePointCount() ?? 0,
      instanceCount: this.galaxyScene?.getTotalAsteroidInstances() ?? 0,
      geometries: info?.memory.geometries ?? 0,
      textures: info?.memory.textures ?? 0,
      activeLights: this.galaxyScene?.lighting.getActiveLightCount() ?? 0,
      systemCount: this.galaxyScene?.systems.size ?? 0,
      lodTierLabel: this.getLodTierLabel(),
      lastTransitionMs: this.lastTransitionMs,
      gpuTelemetryStatus: "Unavailable (WebGL Renderer Only)",
    };
  }

  public getStateSnapshot(): GalaxyEngineStateSnapshot {
    return {
      mode: this.mode,
      environmentMode: this.hyperspace.getEnvironmentMode(),
      hyperspace: this.hyperspace.getSnapshot(),
      focusedSystemId: this.focusedSystemId,
      selectedPlanetId: this.selectedPlanetId,
      selectedSatelliteId: this.selectedSatelliteId,
      selectedAsteroidResourceId: this.selectedAsteroidResourceId,
      selectedAsteroidBeltType: this.selectedAsteroidBeltType,
      hoveredTarget: this.hoveredTarget,
      controls: { ...this.controls },
      reducedMotion: this.reducedMotion,
      webglSupported: this.webglSupported,
      inspectorOpen: this.inspectorOpen,
      stats: this.getPerformanceStats(),
    };
  }

  public hasActiveLoop(): boolean {
    return this.rafId !== null;
  }

  private syncLOD(): void {
    const frame = this.lastHyperspaceFrame;
    const displaySystemId =
      frame.phase === "SYSTEM_FADE_OUT" && this.leavingSystemId
        ? this.leavingSystemId
        : this.focusedSystemId;

    this.galaxyScene?.applyLODAndFocus({
      mode: this.mode,
      environmentMode: frame.environmentMode,
      galaxyFade: frame.galaxyFade,
      nonTargetSystemsFade: frame.nonTargetSystemsFade,
      localSpaceFade: frame.localSpaceFade,
      localSystemReveal:
        frame.phase === "SYSTEM_FADE_OUT" ||
        frame.phase === "LOCAL_ENVIRONMENT_REVEAL" ||
        frame.phase === "SYSTEM_ARRIVAL" ||
        frame.environmentMode === "hyperspace"
          ? frame.localSystemReveal
          : 1,
      focusedSystemId: displaySystemId,
      selectedPlanetId: this.selectedPlanetId,
      selectedSatelliteId: this.selectedSatelliteId,
      selectedAsteroidResourceId: this.selectedAsteroidResourceId,
      selectedAsteroidBeltType: this.selectedAsteroidBeltType,
      hoveredKind: this.hoveredTarget?.kind ?? null,
      hoveredSystemId: this.hoveredTarget?.systemId ?? null,
      hoveredId: this.hoveredTarget?.id ?? null,
      controls: this.controls,
    });
  }

  private startLoop(): void {
    if (this.disposed || !this.webglSupported || this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number) => {
      if (this.disposed) {
        this.rafId = null;
        return;
      }
      const rawDt = (nowMs - this.lastFrameMs) / 1000;
      this.lastFrameMs = nowMs;
      this.stepFrame(rawDt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private stepFrame(rawDt: number): void {
    if (
      !this.renderer ||
      !this.galaxyScene ||
      !this.camera ||
      !this.cameraController
    ) {
      return;
    }

    const cpuStart = performance.now();
    const clampedDt = Number.isFinite(rawDt)
      ? Math.max(0, Math.min(MAX_GALAXY_FRAME_DELTA_SECONDS, rawDt))
      : 0;

    if (rawDt > 0.0005 && rawDt < 1.0) {
      const instantFps = 1 / rawDt;
      this.fpsSamples.push(instantFps);
      if (this.fpsSamples.length > 24) this.fpsSamples.shift();
      this.currentFps = Math.round(
        this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length,
      );
    }

    const motionScale =
      this.controls.paused || this.suspended
        ? 0
        : (this.reducedMotion ? 0.15 : 1.0) * this.controls.speedMultiplier;

    const localDt = clampedDt * motionScale;
    this.localSimulationTime += localDt;
    if (
      this.controls.galaxyRotationEnabled &&
      !this.hyperspace.isTransitioning()
    ) {
      this.galacticTime += localDt;
    }

    const prevPhase = this.lastHyperspaceFrame.phase;
    const wasTransitioning = this.hyperspace.isTransitioning();
    const hsFrame = this.hyperspace.step(clampedDt);
    this.applyHyperspaceFrame(hsFrame);
    if (wasTransitioning || hsFrame.completedNow) {
      this.syncLOD();
    }

    this.galaxyScene.update(this.galacticTime, this.localSimulationTime);

    const activeLightSystemId =
      hsFrame.phase === "SYSTEM_FADE_OUT" && this.leavingSystemId
        ? this.leavingSystemId
        : this.focusedSystemId;
    this.galaxyScene.syncFocusedLight(
      hsFrame.environmentMode === "local" ? this.mode : "overview",
      activeLightSystemId,
    );
    this.galaxyScene.scene.updateMatrixWorld();

    // Update Follow Camera target from live moving anchor / Planet / Resource (except while driving hyperspace curve)
    if (
      hsFrame.cameraFlightAlpha === null &&
      this.focusedSystemId &&
      hsFrame.phase !== "SYSTEM_FADE_OUT"
    ) {
      const sys = this.galaxyScene.systems.get(this.focusedSystemId);
      if (sys) {
        if (this.selectedSatelliteId) {
          const satPos = sys.getSatelliteWorldPosition(
            this.selectedSatelliteId,
            this.tempVec,
          );
          if (satPos) this.cameraController.setTrackingPosition(satPos);
        } else if (this.selectedPlanetId) {
          const pPos = sys.getPlanetWorldPosition(
            this.selectedPlanetId,
            this.tempVec,
          );
          if (pPos) this.cameraController.setTrackingPosition(pPos);
        } else if (
          this.selectedAsteroidResourceId &&
          this.selectedAsteroidBeltType
        ) {
          const belt =
            this.selectedAsteroidBeltType === "skills"
              ? sys.skillBelt
              : sys.ruleBelt;
          const aPos = belt.getAsteroidWorldPosition(
            this.selectedAsteroidResourceId,
            this.tempVec,
          );
          if (aPos) this.cameraController.setTrackingPosition(aPos);
        } else {
          const sysPos = sys.getSystemWorldPosition(this.tempVec);
          this.cameraController.setTrackingPosition(sysPos);
        }
      }
    }

    this.cameraController.update(clampedDt);

    if (hsFrame.streakIntensity > 0.005) {
      const travelDir = this.cameraController.getTravelDirection(this.tempVec);
      this.galaxyScene.hyperspace.update({
        cameraPos: this.camera.position,
        travelDir,
        speedNormalized: hsFrame.streakSpeedNorm,
        intensity: hsFrame.streakIntensity,
        dt: clampedDt,
      });
    } else {
      this.galaxyScene.hyperspace.reset();
    }

    this.renderer.render(this.galaxyScene.scene, this.camera);

    const cpuEnd = performance.now();
    this.cpuFrameSamples.push(cpuEnd - cpuStart);
    if (this.cpuFrameSamples.length > 24) this.cpuFrameSamples.shift();
    this.currentCpuFrameMs = Number(
      (
        this.cpuFrameSamples.reduce((a, b) => a + b, 0) /
        this.cpuFrameSamples.length
      ).toFixed(2),
    );

    this.emitProjectedLabels();

    this.hyperspaceHudTimer += clampedDt;
    this.statsBroadcastTimer += clampedDt;
    if (
      !this.hasInitialRenderStats ||
      hsFrame.phase !== prevPhase ||
      hsFrame.completedNow ||
      (this.hyperspace.isTransitioning() && this.hyperspaceHudTimer >= 0.05) ||
      this.statsBroadcastTimer >= 0.75
    ) {
      this.hasInitialRenderStats = true;
      this.hyperspaceHudTimer = 0;
      this.statsBroadcastTimer = 0;
      this.emitState();
    }
  }

  private emitProjectedLabels(): void {
    if (!this.callbacks.onLabelsUpdate || !this.camera || !this.galaxyScene) {
      return;
    }
    if (
      !this.controls.showLabels ||
      this.lastHyperspaceFrame.environmentMode !== "galaxy" ||
      this.lastHyperspaceFrame.galaxyFade < 0.25
    ) {
      this.callbacks.onLabelsUpdate([]);
      return;
    }

    const width = this.canvas.clientWidth || 1080;
    const height = this.canvas.clientHeight || 680;
    this.tempCamPos.copy(this.camera.position);

    const candidates: GalaxyProjectedSystemLabel[] = [];
    for (const sys of this.galaxyScene.systems.values()) {
      const worldPos = sys.getSystemWorldPosition(this.tempVec);
      const dist = worldPos.distanceTo(this.tempCamPos);
      const yOffset = sys.definition.star.radius + Math.min(24, dist * 0.012);
      worldPos.y += yOffset;
      worldPos.project(this.camera);

      const inFrustum =
        worldPos.z >= -1 &&
        worldPos.z <= 1 &&
        worldPos.x >= -0.98 &&
        worldPos.x <= 0.98 &&
        worldPos.y >= -0.95 &&
        worldPos.y <= 0.95;

      const isFocused = this.focusedSystemId === sys.definition.id;
      const isHovered =
        this.hoveredTarget?.systemId === sys.definition.id &&
        this.hoveredTarget.kind === "star";

      const lx = Math.round((worldPos.x + 1) * 0.5 * width);
      const ly = Math.round((-worldPos.y + 1) * 0.5 * height);
      const insideViewport =
        inFrustum &&
        lx >= 82 &&
        lx <= width - 82 &&
        ly >= 86 &&
        ly <= height - 74;

      candidates.push({
        systemId: sys.definition.id,
        name: sys.definition.name,
        agentName: sys.definition.star.profile.name,
        role: sys.definition.role,
        isDemo: sys.definition.isDemo,
        planetCount: sys.definition.planets.length,
        toolCount: sys.definition.planets.reduce(
          (sum, p) => sum + p.tools.length,
          0,
        ),
        skillCount: sys.definition.skillBelt.items.length,
        ruleCount: sys.definition.ruleBelt.items.length,
        x: lx,
        y: ly,
        distanceToCamera: dist,
        visible: insideViewport,
        isFocused,
        isHovered,
      });
    }

    // Priority sort: focused -> hovered -> closest to camera, then suppress screen overlaps
    candidates.sort((a, b) => {
      if (a.isFocused !== b.isFocused) return a.isFocused ? -1 : 1;
      if (a.isHovered !== b.isHovered) return a.isHovered ? -1 : 1;
      return a.distanceToCamera - b.distanceToCamera;
    });

    const placedBoxes: Array<{ x: number; y: number }> = [];
    const labels: GalaxyProjectedSystemLabel[] = [];

    for (const lbl of candidates) {
      if (!lbl.visible) continue;
      // Hide distant unlabeled stars unless hovered/focused when camera is zoomed in
      const maxVisibleDist = this.mode === "overview" ? 3600 : 1400;
      if (
        !lbl.isFocused &&
        !lbl.isHovered &&
        lbl.distanceToCamera > maxVisibleDist
      ) {
        continue;
      }
      const overlaps =
        !lbl.isFocused &&
        !lbl.isHovered &&
        placedBoxes.some(
          (b) => Math.abs(b.x - lbl.x) < 126 && Math.abs(b.y - lbl.y) < 42,
        );
      if (overlaps) continue;

      placedBoxes.push({ x: lbl.x, y: lbl.y });
      labels.push(lbl);
    }

    this.callbacks.onLabelsUpdate(labels);
  }

  private pickTarget(
    clientX: number,
    clientY: number,
  ): GalaxyHoverTarget | null {
    if (!this.camera || !this.galaxyScene) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const targets = this.galaxyScene.getActiveHitTargets();
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;

    const sorted = [...hits].sort((a, b) => {
      const ak = a.object.userData?.kind;
      const bk = b.object.userData?.kind;
      const aSmall = ak === "satellite" || ak === "asteroid-belt";
      const bSmall = bk === "satellite" || bk === "asteroid-belt";
      if (aSmall && !bSmall && a.distance - b.distance < 4.5) return -1;
      if (bSmall && !aSmall && b.distance - a.distance < 4.5) return 1;
      return a.distance - b.distance;
    });

    const hit = sorted[0]!;
    const data = hit.object.userData as Record<string, any> | undefined;
    if (!data?.kind || !data.systemId) return null;

    const screenX = Math.round(clientX - rect.left);
    const screenY = Math.round(clientY - rect.top);

    if (data.kind === "asteroid-belt" && typeof hit.instanceId === "number") {
      const sys = this.galaxyScene.systems.get(data.systemId);
      const belt = data.beltType === "skills" ? sys?.skillBelt : sys?.ruleBelt;
      const ast = belt?.getAsteroidByInstanceId(hit.instanceId);
      if (!ast) return null;
      return {
        kind: "asteroid",
        systemId: data.systemId,
        id: ast.resourceId,
        resourceId: ast.resourceId,
        beltType: data.beltType,
        label: ast.name,
        subLabel:
          data.beltType === "skills"
            ? "Skill (Inner Belt)"
            : ast.scope === "global"
              ? "Global Rule (Outer Belt)"
              : "Agent Rule (Outer Belt)",
        screenX,
        screenY,
      };
    }

    return {
      kind: data.kind,
      systemId: data.systemId,
      id: data.id,
      planetId: data.planetId,
      label: data.label || data.id,
      subLabel: data.subLabel,
      screenX,
      screenY,
    };
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 2) return;
    this.dragButton = e.button;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointerPos = { x: e.clientX, y: e.clientY };
    this.isDraggingCamera = false;
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.lastHyperspaceFrame.cameraFlightAlpha !== null) {
      this.canvas.style.cursor = "wait";
      return;
    }
    if (this.pointerDownPos && this.lastPointerPos) {
      const dist = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y,
      );
      if (dist >= 5) {
        this.isDraggingCamera = true;
      }
      if (this.isDraggingCamera && this.cameraController) {
        const dx = e.clientX - this.lastPointerPos.x;
        const dy = e.clientY - this.lastPointerPos.y;
        if (this.dragButton === 2 || e.shiftKey) {
          this.cameraController.applyPanDelta(dx, dy);
        } else {
          this.cameraController.applyOrbitDelta(-dx * 0.006, -dy * 0.005);
        }
        this.canvas.style.cursor = "grabbing";
      }
      this.lastPointerPos = { x: e.clientX, y: e.clientY };
      if (this.isDraggingCamera) return;
    }

    const picked = this.pickTarget(e.clientX, e.clientY);
    const changed =
      picked?.kind !== this.hoveredTarget?.kind ||
      picked?.id !== this.hoveredTarget?.id ||
      picked?.systemId !== this.hoveredTarget?.systemId;

    this.hoveredTarget = picked;
    this.canvas.style.cursor = picked ? "pointer" : "grab";

    if (changed) {
      this.syncLOD();
      this.callbacks.onHoverChange?.(picked);
      this.emitState();
    } else if (picked) {
      this.callbacks.onHoverChange?.(picked);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    const wasDragging = this.isDraggingCamera;
    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    this.lastPointerPos = null;
    this.isDraggingCamera = false;

    if (wasDragging || !down || e.button !== 0 || this.hyperspace.isLocked()) {
      this.canvas.style.cursor = this.hoveredTarget ? "pointer" : "grab";
      return;
    }

    const picked = this.pickTarget(e.clientX, e.clientY);
    if (!picked) return;

    if (picked.kind === "star") {
      if (
        this.mode === "overview" ||
        this.mode === "arm" ||
        this.focusedSystemId !== picked.systemId
      ) {
        this.selectSystem(picked.systemId);
        this.callbacks.onSelectSystem?.(picked.systemId);
      } else {
        this.selectStar(picked.systemId);
        this.callbacks.onSelectStar?.(picked.systemId);
      }
    } else if (picked.kind === "planet" && picked.planetId) {
      this.selectPlanet(picked.systemId, picked.planetId);
      this.callbacks.onSelectPlanet?.(picked.systemId, picked.planetId);
    } else if (picked.kind === "satellite" && picked.planetId) {
      this.selectSatellite(picked.systemId, picked.planetId, picked.id);
      this.callbacks.onSelectSatellite?.(
        picked.systemId,
        picked.planetId,
        picked.id,
      );
    } else if (
      picked.kind === "asteroid" &&
      picked.beltType &&
      picked.resourceId
    ) {
      this.selectAsteroid(picked.systemId, picked.beltType, picked.resourceId);
      this.callbacks.onSelectAsteroid?.(
        picked.systemId,
        picked.beltType,
        picked.resourceId,
      );
    }
  }

  private onPointerLeave(): void {
    if (this.hoveredTarget) {
      this.hoveredTarget = null;
      this.syncLOD();
      this.callbacks.onHoverChange?.(null);
      this.emitState();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.lastHyperspaceFrame.cameraFlightAlpha !== null) return;
    this.cameraController?.applyZoomDelta(e.deltaY);
  }

  private onVisibilityChange(): void {
    if (typeof document === "undefined") return;
    if (document.hidden) {
      this.suspended = true;
      this.stopLoop();
    } else {
      this.suspended = false;
      this.lastFrameMs = performance.now();
      this.startLoop();
    }
    this.emitState();
  }

  private emitState(): void {
    this.callbacks.onStateChange?.(this.getStateSnapshot());
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    this.canvas.removeEventListener("pointerdown", this.boundPointerDown);
    this.canvas.removeEventListener("pointermove", this.boundPointerMove);
    window.removeEventListener("pointerup", this.boundPointerUp);
    this.canvas.removeEventListener("pointerleave", this.boundPointerLeave);
    this.canvas.removeEventListener("wheel", this.boundWheel);
    this.canvas.removeEventListener("contextmenu", this.boundContextMenu);

    if (typeof document !== "undefined") {
      document.removeEventListener(
        "visibilitychange",
        this.boundVisibilityChange,
      );
    }
    this.reducedMotionMedia?.removeEventListener?.(
      "change",
      this.boundReducedMotionChange,
    );

    this.galaxyScene?.dispose();
    this.galaxyScene = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.camera = null;
    this.cameraController = null;
  }
}
