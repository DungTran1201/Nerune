import * as THREE from "three";
import type {
  SolarisCategoryId,
  SolarisMotionIntensity,
} from "@vrm/platform-contracts";
import { AdaptiveMotionController } from "./adaptive-motion.js";
import { SolarisCameraController } from "./camera-controller.js";
import { GalaxyEnvironment } from "./galaxy-environment.js";
import { SolarSystemScene } from "./solar-system-scene.js";
import type {
  SolarisCatalogSceneData,
  SolarisEngineCallbacks,
  SolarisEngineStateSnapshot,
  SolarisHoverTarget,
  SolarisViewMode,
} from "./types.js";

/**
 * Self-contained Three.js engine for Solaris.
 * Has zero dependency on Vue or Pinia reactive proxies.
 */
export class SolarisEngine {
  private readonly container: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: SolarisEngineCallbacks;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private cameraController: SolarisCameraController | null = null;
  private galaxy: GalaxyEnvironment | null = null;
  private solarSystem: SolarSystemScene | null = null;
  private readonly motion = new AdaptiveMotionController();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly tempVec = new THREE.Vector3();

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private disposed = false;
  private webglSupported = true;

  private mode: SolarisViewMode = "overview";
  private selectedCategoryId: SolarisCategoryId | null = null;
  private selectedToolId: string | null = null;
  private hoveredTarget: SolarisHoverTarget | null = null;
  private overlayOpen = false;

  private pointerDownPos: { x: number; y: number } | null = null;
  private lastPointerPos: { x: number; y: number } | null = null;
  private isDraggingOrbit = false;

  private resizeObserver: ResizeObserver | null = null;
  private reducedMotionMedia: MediaQueryList | null = null;

  private readonly boundPointerDown = (e: PointerEvent) =>
    this.onPointerDown(e);
  private readonly boundPointerMove = (e: PointerEvent) =>
    this.onPointerMove(e);
  private readonly boundPointerUp = (e: PointerEvent) => this.onPointerUp(e);
  private readonly boundPointerLeave = () => this.onPointerLeave();
  private readonly boundWheel = (e: WheelEvent) => this.onWheel(e);
  private readonly boundVisibilityChange = () => this.onVisibilityChange();
  private readonly boundReducedMotionChange = (e: MediaQueryListEvent) => {
    this.motion.setReducedMotion(e.matches);
    this.emitState();
  };

  constructor(
    container: HTMLElement,
    canvas: HTMLCanvasElement,
    data: SolarisCatalogSceneData,
    callbacks: SolarisEngineCallbacks = {},
  ) {
    this.container = container;
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.initMediaQueries();
    this.initWebGLScene(data);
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
        this.motion.setReducedMotion(this.reducedMotionMedia.matches);
        this.reducedMotionMedia.addEventListener?.(
          "change",
          this.boundReducedMotionChange,
        );
      } catch {
        // ignore in mock environments
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.boundVisibilityChange);
      if (document.hidden) {
        this.motion.setSuspended(true);
      }
    }
  }

  private initWebGLScene(data: SolarisCatalogSceneData): void {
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

    const width = Math.max(320, this.container.clientWidth || 960);
    const height = Math.max(240, this.container.clientHeight || 640);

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
    this.renderer.setClearColor(0x040712, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, width / height, 0.2, 420);
    this.cameraController = new SolarisCameraController(this.camera);

    this.galaxy = new GalaxyEnvironment();
    this.scene.add(this.galaxy.group);

    this.solarSystem = new SolarSystemScene(data);
    this.scene.add(this.solarSystem.root);

    this.syncSceneFocusState();
    this.attachInteractionListeners();
    this.startLoop();
    this.emitState();
  }

  private attachInteractionListeners(): void {
    this.canvas.addEventListener("pointerdown", this.boundPointerDown);
    this.canvas.addEventListener("pointermove", this.boundPointerMove);
    window.addEventListener("pointerup", this.boundPointerUp);
    this.canvas.addEventListener("pointerleave", this.boundPointerLeave);
    this.canvas.addEventListener("wheel", this.boundWheel, { passive: false });

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.round(entry.contentRect.width);
        const h = Math.round(entry.contentRect.height);
        if (w <= 0 || h <= 0) {
          this.motion.setSuspended(true);
          this.stopLoop();
          return;
        }
        this.resize(w, h);
        if (typeof document === "undefined" || !document.hidden) {
          this.motion.setSuspended(false);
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

  public updateCatalogData(data: SolarisCatalogSceneData): void {
    if (!this.scene || this.disposed) return;
    if (this.solarSystem) {
      this.scene.remove(this.solarSystem.root);
      this.solarSystem.dispose();
    }
    this.solarSystem = new SolarSystemScene(data);
    this.scene.add(this.solarSystem.root);
    this.syncSceneFocusState();
  }

  public selectSun(): void {
    this.mode = "overview";
    this.selectedCategoryId = null;
    this.selectedToolId = null;
    this.overlayOpen = false;
    this.motion.setMotionState("ambient");
    this.cameraController?.setMode("overview");
    this.syncSceneFocusState();
    this.emitState();
  }

  public selectCategory(categoryId: SolarisCategoryId): void {
    const prevCategory = this.selectedCategoryId;
    this.selectedCategoryId = categoryId;
    this.selectedToolId = null;
    this.overlayOpen = false;
    this.mode = "planet";
    this.motion.setMotionState("focus");

    const radius =
      this.solarSystem?.planets.get(categoryId)?.definition.planetPresentation
        .radius ?? 2.2;
    if (prevCategory && prevCategory !== categoryId) {
      // Direct planet-to-planet transition without returning to Sun
      this.cameraController?.transitionToPlanet(radius);
      this.cameraController?.setOverlayOpen(false);
    } else {
      this.cameraController?.setMode("planet", radius);
    }
    this.syncSceneFocusState();
    this.emitState();
  }

  public selectTool(toolId: string, categoryId: SolarisCategoryId): void {
    const prevCategory = this.selectedCategoryId;
    this.selectedCategoryId = categoryId;
    this.selectedToolId = toolId;
    this.overlayOpen = true;
    this.mode = "workbench";
    this.motion.setMotionState("overlay");

    const radius =
      this.solarSystem?.planets.get(categoryId)?.definition.planetPresentation
        .radius ?? 2.2;
    if (prevCategory && prevCategory !== categoryId) {
      this.cameraController?.transitionToPlanet(radius);
    } else {
      this.cameraController?.setMode("workbench", radius);
    }
    this.cameraController?.setOverlayOpen(true);
    this.syncSceneFocusState();
    this.emitState();
  }

  public setOverlayOpen(open: boolean): void {
    this.overlayOpen = open;
    if (!open && this.selectedCategoryId) {
      this.mode = "planet";
      this.selectedToolId = null;
      this.motion.setMotionState("focus");
    } else if (open && this.selectedCategoryId) {
      this.mode = "workbench";
      this.motion.setMotionState("overlay");
    }
    this.cameraController?.setOverlayOpen(open);
    this.syncSceneFocusState();
    this.emitState();
  }

  public setMotionIntensity(intensity: SolarisMotionIntensity): void {
    this.motion.setIntensity(intensity);
    this.emitState();
  }

  public resetCamera(): void {
    const radius = this.selectedCategoryId
      ? (this.solarSystem?.planets.get(this.selectedCategoryId)?.definition
          .planetPresentation.radius ?? 2.2)
      : 2.2;
    this.cameraController?.resetFraming(radius);
  }

  public getStateSnapshot(): SolarisEngineStateSnapshot {
    return {
      mode: this.mode,
      selectedCategoryId: this.selectedCategoryId,
      selectedToolId: this.selectedToolId,
      hoveredTarget: this.hoveredTarget,
      motionState: this.motion.getMotionState(),
      motionIntensity: this.motion.getIntensity(),
      reducedMotion: this.motion.isReducedMotion(),
      webglSupported: this.webglSupported,
    };
  }

  public hasActiveLoop(): boolean {
    return this.rafId !== null;
  }

  private syncSceneFocusState(): void {
    this.solarSystem?.setFocusState({
      selectedCategoryId: this.selectedCategoryId,
      selectedToolId: this.selectedToolId,
      hoveredKind: this.hoveredTarget?.kind ?? null,
      hoveredId: this.hoveredTarget?.id ?? null,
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
      !this.scene ||
      !this.camera ||
      !this.solarSystem ||
      !this.cameraController
    ) {
      return;
    }

    const { dt, multipliers } = this.motion.step(rawDt);
    this.solarSystem.update(dt, multipliers);
    this.galaxy?.update(dt, multipliers.planetOrbit);
    this.scene.updateMatrixWorld();

    // Update Follow Camera target from moving PlanetPositionAnchor
    if (this.selectedCategoryId) {
      const worldPos = this.solarSystem.getPlanetWorldPosition(
        this.selectedCategoryId,
        this.tempVec,
      );
      if (worldPos) {
        this.cameraController.setTrackingTarget(worldPos);
      }
    } else {
      this.cameraController.setTrackingTarget({ x: 0, y: 0, z: 0 });
    }

    this.cameraController.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private onVisibilityChange(): void {
    if (typeof document === "undefined") return;
    if (document.hidden) {
      this.motion.setSuspended(true);
      this.stopLoop();
    } else {
      this.motion.setSuspended(false);
      this.lastFrameMs = performance.now();
      this.startLoop();
    }
    this.emitState();
  }

  private pickTarget(
    clientX: number,
    clientY: number,
  ): SolarisHoverTarget | null {
    if (!this.camera || !this.solarSystem) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const activeTargets = this.solarSystem.hitTargets.filter((t) => t.visible);
    const hits = this.raycaster.intersectObjects(activeTargets, false);
    if (hits.length === 0) return null;

    // Prefer tool satellites when in planet/workbench mode if nearly overlapping
    const sorted = [...hits].sort((a, b) => {
      const aKind = a.object.userData?.kind;
      const bKind = b.object.userData?.kind;
      if (
        aKind === "tool" &&
        bKind !== "tool" &&
        a.distance - b.distance < 3.5
      ) {
        return -1;
      }
      if (
        bKind === "tool" &&
        aKind !== "tool" &&
        b.distance - a.distance < 3.5
      ) {
        return 1;
      }
      return a.distance - b.distance;
    });

    const data = sorted[0]?.object.userData as
      | {
          kind?: "sun" | "planet" | "tool";
          id?: string;
          categoryId?: SolarisCategoryId;
        }
      | undefined;
    if (!data?.kind || !data.id) return null;

    return {
      kind: data.kind,
      id: data.id,
      categoryId: data.categoryId,
      screenX: Math.round(clientX - rect.left),
      screenY: Math.round(clientY - rect.top),
    };
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointerPos = { x: e.clientX, y: e.clientY };
    this.isDraggingOrbit = false;
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.pointerDownPos && this.lastPointerPos) {
      const totalDist = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y,
      );
      if (totalDist >= 6) {
        this.isDraggingOrbit = true;
      }
      if (this.isDraggingOrbit && this.cameraController) {
        const dx = e.clientX - this.lastPointerPos.x;
        const dy = e.clientY - this.lastPointerPos.y;
        this.cameraController.applyManualOrbitDelta(-dx * 0.0065, -dy * 0.0055);
        this.canvas.style.cursor = "grabbing";
      }
      this.lastPointerPos = { x: e.clientX, y: e.clientY };
      if (this.isDraggingOrbit) return;
    }

    const picked = this.pickTarget(e.clientX, e.clientY);
    const changed =
      picked?.kind !== this.hoveredTarget?.kind ||
      picked?.id !== this.hoveredTarget?.id;

    this.hoveredTarget = picked;
    this.canvas.style.cursor = picked ? "pointer" : "grab";

    if (picked?.kind === "tool" && !this.overlayOpen) {
      this.motion.setMotionState("inspection");
    } else if (!this.overlayOpen) {
      this.motion.setMotionState(this.selectedCategoryId ? "focus" : "ambient");
    }

    if (changed) {
      this.syncSceneFocusState();
      this.callbacks.onHoverChange?.(picked);
      this.emitState();
    } else if (picked) {
      this.callbacks.onHoverChange?.(picked);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    const wasDragging = this.isDraggingOrbit;
    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    this.lastPointerPos = null;
    this.isDraggingOrbit = false;

    if (wasDragging || !down) {
      this.canvas.style.cursor = this.hoveredTarget ? "pointer" : "grab";
      return;
    }

    const picked = this.pickTarget(e.clientX, e.clientY);
    if (!picked) return;

    if (picked.kind === "sun") {
      this.selectSun();
      this.callbacks.onSelectSun?.();
    } else if (picked.kind === "planet") {
      const catId = picked.id as SolarisCategoryId;
      this.selectCategory(catId);
      this.callbacks.onSelectCategory?.(catId);
    } else if (picked.kind === "tool" && picked.categoryId) {
      this.selectTool(picked.id, picked.categoryId);
      this.callbacks.onSelectTool?.(picked.id, picked.categoryId);
    }
  }

  private onPointerLeave(): void {
    if (this.hoveredTarget) {
      this.hoveredTarget = null;
      this.syncSceneFocusState();
      this.callbacks.onHoverChange?.(null);
      this.emitState();
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.cameraController?.applyZoomDelta(e.deltaY * 0.018);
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

    this.galaxy?.dispose();
    this.galaxy = null;
    this.solarSystem?.dispose();
    this.solarSystem = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.cameraController = null;
  }
}
