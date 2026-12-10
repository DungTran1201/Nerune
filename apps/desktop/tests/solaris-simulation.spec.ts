import { describe, it, expect, vi, afterEach } from "vitest";
import * as THREE from "three";
import {
  SOLARIS_CATEGORY_DEFINITIONS,
  SOLARIS_ALL_TOOL_DEFINITIONS,
} from "@vrm/shared";
import {
  advancePhase,
  computeEllipticalOrbitPosition,
  computeSatelliteOrbitPosition,
} from "../src/workspace/solaris/engine/orbital-math.js";
import {
  AdaptiveMotionController,
  MAX_FRAME_DELTA_SECONDS,
} from "../src/workspace/solaris/engine/adaptive-motion.js";
import { SolarisCameraController } from "../src/workspace/solaris/engine/camera-controller.js";
import { SolarSystemScene } from "../src/workspace/solaris/engine/solar-system-scene.js";
import { SolarisEngine } from "../src/workspace/solaris/engine/SolarisEngine.js";

describe("F13 Solaris: Orbital Simulation, Follow Camera & Adaptive Motion", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Orbital Mechanics & Decoupled Scene Graph", () => {
    it("computes elliptical inclined planet positions and wraps phases continuously", () => {
      const orbit = {
        semiMajorAxis: 10,
        eccentricity: 0.2,
        inclination: 0.25,
        ascendingNode: 0.5,
        orbitalSpeed: 0.5,
        initialPhase: 1.0,
      };
      const p0 = computeEllipticalOrbitPosition(orbit, 0);
      const pHalf = computeEllipticalOrbitPosition(orbit, Math.PI);
      expect(p0.x).not.toBeCloseTo(pHalf.x, 2);
      expect(Math.hypot(p0.x, p0.y, p0.z)).toBeGreaterThan(7);

      const next = advancePhase(6.1, 0.5, 1.0, 1.0);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(Math.PI * 2);
    });

    it("keeps satellite orbital positions independent of parent planet axial spin", () => {
      const scene = new SolarSystemScene({
        categories: [...SOLARIS_CATEGORY_DEFINITIONS],
        tools: [...SOLARIS_ALL_TOOL_DEFINITIONS],
      });

      const sysPlanet = scene.planets.get("system")!;
      expect(sysPlanet.satelliteSystemGroup.visible).toBe(false);

      // Reveal system satellites
      scene.setFocusState({
        selectedCategoryId: "system",
        selectedToolId: null,
        hoveredKind: null,
        hoveredId: null,
      });
      expect(sysPlanet.satelliteSystemGroup.visible).toBe(true);
      expect(
        scene.planets.get("filesystem")!.satelliteSystemGroup.visible,
      ).toBe(false);

      // Verify SatelliteOrbitSystem is a sibling of AxialRotationGroup, not a child
      expect(sysPlanet.axialRotationGroup.children).not.toContain(
        sysPlanet.satelliteSystemGroup,
      );
      expect(sysPlanet.positionAnchor.children).toContain(
        sysPlanet.satelliteSystemGroup,
      );

      const sat0 = sysPlanet.satellites[0]!;
      const beforeSatPos = sat0.group.position.clone();

      // Advance axial rotation ONLY (planetOrbit = 0, satelliteOrbit = 0)
      scene.update(1.0, {
        planetOrbit: 0,
        axialRotation: 2.5,
        satelliteOrbit: 0,
      });
      expect(sysPlanet.axialRotationGroup.rotation.y).not.toBe(0);
      expect(sat0.group.position.distanceTo(beforeSatPos)).toBeCloseTo(0, 6);

      // Advance satellite orbit ONLY
      const expectedLocal = computeSatelliteOrbitPosition(
        sat0.definition.satelliteOrbit,
        advancePhase(
          sat0.phase,
          sat0.definition.satelliteOrbit.orbitalSpeed,
          1.0,
          0.5,
        ),
      );
      scene.update(0.5, {
        planetOrbit: 0,
        axialRotation: 0,
        satelliteOrbit: 1.0,
      });
      expect(sat0.group.position.x).toBeCloseTo(expectedLocal.x, 4);
      expect(sat0.group.position.y).toBeCloseTo(expectedLocal.y, 4);
      expect(sat0.group.position.z).toBeCloseTo(expectedLocal.z, 4);

      scene.dispose();
    });
  });

  describe("Follow Camera Controller", () => {
    it("follows moving planet translation, preserves manual orbit angle, and shifts left when Workbench opens", () => {
      const cam = new THREE.PerspectiveCamera(46, 16 / 9, 0.2, 420);
      const controller = new SolarisCameraController(cam);

      controller.setMode("planet", 2.2);
      controller.setTrackingTarget({ x: 12, y: 1, z: -6 });
      for (let i = 0; i < 60; i++) {
        controller.update(0.03);
      }
      const snap1 = controller.getSnapshot();
      expect(snap1.lookAt.x).toBeCloseTo(12, 1);
      expect(snap1.lookAt.z).toBeCloseTo(-6, 1);

      // Manual orbit delta must remain active as planet continues moving
      controller.applyManualOrbitDelta(0.8, -0.2);
      const targetAzimuth = controller.getSnapshot().azimuth;
      controller.setTrackingTarget({ x: 14, y: 1.2, z: -4 });
      for (let i = 0; i < 40; i++) {
        controller.update(0.03);
      }
      const snap2 = controller.getSnapshot();
      expect(snap2.lookAt.x).toBeCloseTo(14, 1);
      expect(snap2.azimuth).toBeCloseTo(targetAzimuth, 2);

      // Opening Workbench shifts framing composition offset without snapping target back to Sun
      controller.setOverlayOpen(true);
      for (let i = 0; i < 40; i++) {
        controller.update(0.03);
      }
      expect(controller.getSnapshot().overlayOffset).toBeGreaterThan(0.8);

      // Direct transition to Filesystem planet without passing through (0,0,0)
      controller.setOverlayOpen(false);
      controller.transitionToPlanet(2.4);
      controller.setTrackingTarget({ x: -18, y: -2, z: 9 });
      controller.update(0.03);
      expect(controller.getSnapshot().lookAt.x).toBeLessThan(14);
    });
  });

  describe("Adaptive Motion Controller", () => {
    it("clamps large frame deltas, interpolates multipliers, and preserves phase across suspend/resume", () => {
      const motion = new AdaptiveMotionController();
      motion.setMotionState("ambient");
      const stepLarge = motion.step(4.5);
      expect(stepLarge.dt).toBe(MAX_FRAME_DELTA_SECONDS);

      // Switch to overlay profile -> multipliers ease down smoothly
      motion.setMotionState("overlay");
      for (let i = 0; i < 40; i++) {
        motion.step(0.03);
      }
      const overlayMult = motion.getCurrentMultipliers();
      expect(overlayMult.planetOrbit).toBeCloseTo(0.45, 1);
      expect(overlayMult.satelliteOrbit).toBeCloseTo(0.55, 1);

      // Suspend stops motion cleanly
      motion.setSuspended(true);
      const suspended = motion.step(0.016);
      expect(suspended.dt).toBe(0);
      expect(suspended.multipliers.planetOrbit).toBe(0);

      // Resume restores active multipliers without resetting anything
      motion.setSuspended(false);
      const resumed = motion.step(0.016);
      expect(resumed.multipliers.planetOrbit).toBeGreaterThan(0);

      // Reduced motion clamps targets near static
      motion.setReducedMotion(true);
      expect(motion.getTargetMultipliers().planetOrbit).toBeLessThan(0.05);
    });
  });

  describe("Engine Lifecycle & Non-WebGL Fallback", () => {
    it("handles headless non-WebGL mount/unmount cleanly without throwing or leaking listeners", () => {
      const container = document.createElement("div");
      const canvas = document.createElement("canvas");
      const addSpy = vi.spyOn(document, "addEventListener");
      const removeSpy = vi.spyOn(document, "removeEventListener");

      let unavailableFired = false;
      const engine = new SolarisEngine(
        container,
        canvas,
        {
          categories: [...SOLARIS_CATEGORY_DEFINITIONS],
          tools: [...SOLARIS_ALL_TOOL_DEFINITIONS],
        },
        {
          onWebGLUnavailable: () => {
            unavailableFired = true;
          },
        },
      );

      expect(unavailableFired).toBe(true);
      expect(engine.hasActiveLoop()).toBe(false);
      expect(engine.getStateSnapshot().webglSupported).toBe(false);
      expect(addSpy).toHaveBeenCalledWith(
        "visibilitychange",
        expect.any(Function),
      );

      engine.dispose();
      engine.dispose(); // idempotent
      expect(removeSpy).toHaveBeenCalledWith(
        "visibilitychange",
        expect.any(Function),
      );
    });
  });
});
