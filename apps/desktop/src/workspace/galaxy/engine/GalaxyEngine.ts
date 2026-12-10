import * as THREE from "three";
import type { GalaxyDefinition } from "../domain/star-system-model.js";
import { GalaxyCamera } from "./GalaxyCamera.js";
import { GalaxyScene } from "./GalaxyScene.js";
import type {
  GalaxyEngineCallbacks,
  GalaxyEngineStateSnapshot,
  GalaxyHoverTarget,
  GalaxyPerformanceStats,
  GalaxyProjectedSystemLabel,
  GalaxySimulationControls,
  GalaxyViewMode,
} from "./galaxy-types.js";

export const MAX_GALAXY_FRAME_DELTA_SECONDS = 0.05;

/**
 * Unified Agent Galaxy Three.js Engine.
 * - Single WebGLRenderer, single THREE.Scene, single PerspectiveCamera, single RAF loop.
 * - Zero dependency on Vue or Pinia proxies.
 * - Delta-time clamped simulation clock so Pause/Resume never causes jumps.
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

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private simulationTime = 0;
  private disposed = false;
  private webglSupported = true;
  private suspended = false;
  private reducedMotion = false;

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
    showOrbits: true,
    showAsteroidBelts: true,
  };

  private fpsSamples: number[] = [];
  private currentFps = 0;
  private lastTransitionMs = 0;
  private statsBroadcastTimer = 0;
  private hasInitialRenderStats = false;

  private pointerDownPos: { x: number; y: number } | null = null;
  private lastPointerPos: { x: number; y: number } | null = null;
  private dragButton = 0;
  private isDraggingCamera = false;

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

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      context: gl,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(
      Math.min(
        typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
        2,
      ),
    );
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(0x030610, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.galaxyScene = new GalaxyScene(galaxy);
    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.4, 2400);
    this.cameraController = new GalaxyCamera(this.camera);
    this.cameraController.focusOverview(this.galaxyScene.getMaxGalaxyRadius());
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

  public selectOverview(): void {
    const start = performance.now();
    this.mode = "overview";
    this.focusedSystemId = null;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.cameraController?.focusOverview(
      this.galaxyScene?.getMaxGalaxyRadius() ?? 460,
    );
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectSystem(systemId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
    const start = performance.now();
    this.mode = "system";
    this.focusedSystemId = systemId;
    this.selectedPlanetId = null;
    this.selectedSatelliteId = null;
    this.selectedAsteroidResourceId = null;
    this.selectedAsteroidBeltType = null;
    this.cameraController?.focusSystem(
      sys.definition.orbit.position,
      sys.definition.orbit.boundaryRadius,
    );
    this.syncLOD();
    this.lastTransitionMs = Number((performance.now() - start).toFixed(2));
    this.emitState();
  }

  public selectStar(systemId: string): void {
    const sys = this.galaxyScene?.systems.get(systemId);
    if (!sys) return;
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
    const worldPos = sys.getPlanetWorldPosition(planetId, this.tempVec);
    if (worldPos) {
      this.cameraController?.focusPlanet(worldPos, planet.definition.radius);
    }
    this.syncLOD();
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
    const worldPos = sys.getSatelliteWorldPosition(satelliteId, this.tempVec);
    if (worldPos) {
      this.cameraController?.focusResource(worldPos, 0.55);
    }
    this.syncLOD();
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
    const belt = beltType === "skills" ? sys.skillBelt : sys.ruleBelt;
    const ast = belt.getAsteroidByResourceId(resourceId);
    const worldPos = belt.getAsteroidWorldPosition(resourceId, this.tempVec);
    if (worldPos) {
      this.cameraController?.focusResource(worldPos, ast?.size ?? 0.45);
    }
    this.syncLOD();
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

  public setShowOrbits(showOrbits: boolean): void {
    this.controls = { ...this.controls, showOrbits };
    this.syncLOD();
    this.emitState();
  }

  public setShowAsteroidBelts(showAsteroidBelts: boolean): void {
    this.controls = { ...this.controls, showAsteroidBelts };
    this.syncLOD();
    this.emitState();
  }

  public resetSimulation(): void {
    this.simulationTime = 0;
    this.controls = { ...this.controls, paused: false, speedMultiplier: 1.0 };
    this.galaxyScene?.update(0, 0, 0);
    this.emitState();
  }

  public resetCamera(): void {
    const boundary = this.focusedSystemId
      ? (this.galaxyScene?.systems.get(this.focusedSystemId)?.definition.orbit
          .boundaryRadius ?? 48)
      : 48;
    this.cameraController?.resetView(boundary);
  }

  public getPerformanceStats(): GalaxyPerformanceStats {
    const info = this.renderer?.info;
    return {
      fps: this.currentFps,
      drawCalls: info?.render.calls ?? 0,
      triangles: info?.render.triangles ?? 0,
      geometries: info?.memory.geometries ?? 0,
      textures: info?.memory.textures ?? 0,
      activeLights: this.galaxyScene?.lighting.getActiveLightCount() ?? 0,
      systemCount: this.galaxyScene?.systems.size ?? 0,
      lastTransitionMs: this.lastTransitionMs,
    };
  }

  public getStateSnapshot(): GalaxyEngineStateSnapshot {
    return {
      mode: this.mode,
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
    this.galaxyScene?.applyLODAndFocus({
      mode: this.mode,
      focusedSystemId: this.focusedSystemId,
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

    const simDt = clampedDt * motionScale;
    this.simulationTime += simDt;

    this.galaxyScene.update(this.simulationTime, clampedDt, motionScale);
    this.galaxyScene.scene.updateMatrixWorld();

    // Update Follow Camera target when tracking moving bodies
    if (this.focusedSystemId) {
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
          this.cameraController.setTrackingPosition(
            sys.definition.orbit.position,
          );
        }
      }
    }

    this.cameraController.update(clampedDt);
    this.renderer.render(this.galaxyScene.scene, this.camera);

    this.emitProjectedLabels();

    this.statsBroadcastTimer += clampedDt;
    if (!this.hasInitialRenderStats || this.statsBroadcastTimer >= 0.75) {
      this.hasInitialRenderStats = true;
      this.statsBroadcastTimer = 0;
      this.emitState();
    }
  }

  private emitProjectedLabels(): void {
    if (!this.callbacks.onLabelsUpdate || !this.camera || !this.galaxyScene) {
      return;
    }
    const width = this.canvas.clientWidth || 1080;
    const height = this.canvas.clientHeight || 680;
    const labels: GalaxyProjectedSystemLabel[] = [];

    for (const sys of this.galaxyScene.systems.values()) {
      this.tempVec.set(
        sys.definition.orbit.position.x,
        sys.definition.orbit.position.y + sys.definition.star.radius + 3.5,
        sys.definition.orbit.position.z,
      );
      this.tempVec.project(this.camera);
      const visible =
        this.tempVec.z >= -1 &&
        this.tempVec.z <= 1 &&
        this.tempVec.x >= -1.05 &&
        this.tempVec.x <= 1.05 &&
        this.tempVec.y >= -1.05 &&
        this.tempVec.y <= 1.05;

      labels.push({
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
        x: Math.round((this.tempVec.x + 1) * 0.5 * width),
        y: Math.round((-this.tempVec.y + 1) * 0.5 * height),
        visible,
        isFocused: this.focusedSystemId === sys.definition.id,
        isHovered:
          this.hoveredTarget?.systemId === sys.definition.id &&
          this.hoveredTarget.kind === "star",
      });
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

    // Prioritize focused resources (satellites/asteroids) over broad planet/star spheres when close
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

    if (wasDragging || !down || e.button !== 0) {
      this.canvas.style.cursor = this.hoveredTarget ? "pointer" : "grab";
      return;
    }

    const picked = this.pickTarget(e.clientX, e.clientY);
    if (!picked) return;

    if (picked.kind === "star") {
      if (
        this.mode === "overview" ||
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
