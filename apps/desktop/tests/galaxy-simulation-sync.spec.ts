import { describe, it, expect, afterEach } from "vitest";
import * as THREE from "three";
import {
  solveKeplerEquation,
  computeKeplerPositionAtTime,
  computeAxialRotationAngle,
} from "../src/workspace/galaxy/engine/OrbitSystem.js";
import { buildDemoGalaxy } from "../src/workspace/galaxy/catalog/demo-galaxy.js";
import {
  mapRulesToAsteroidBelt,
  mapSkillsToAsteroidBelt,
} from "../src/workspace/galaxy/catalog/galaxy-layouts.js";
import { SharedCelestialResources } from "../src/workspace/galaxy/engine/CelestialBody.js";
import { AsteroidBelt } from "../src/workspace/galaxy/engine/AsteroidBelt.js";
import { GalaxyScene } from "../src/workspace/galaxy/engine/GalaxyScene.js";
import { MAX_GALAXY_FRAME_DELTA_SECONDS } from "../src/workspace/galaxy/engine/GalaxyEngine.js";
import type {
  GalaxyRuleResource,
  GalaxySkillResource,
} from "../src/workspace/galaxy/domain/resource-bindings.js";

describe("Agent Galaxy — Keplerian Orbits, Instanced Asteroid Sync, LOD & Resource Lifecycle", () => {
  const disposables: Array<{ dispose: () => void }> = [];

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.dispose();
    }
  });

  it("solves Kepler's equation M = E - e*sin(E) accurately and computes time-independent orbits", () => {
    for (const e of [0, 0.05, 0.18, 0.45, 0.78]) {
      for (const M of [0.1, 1.2, Math.PI, 4.7, 5.9]) {
        const E = solveKeplerEquation(M, e);
        const residual = Math.abs(E - e * Math.sin(E) - M);
        expect(residual).toBeLessThan(1e-9);
      }
    }

    const orbit = {
      semiMajorAxis: 16,
      eccentricity: 0.25,
      inclination: 0.18,
      longitudeOfAscendingNode: 0.7,
      argumentOfPeriapsis: 0.4,
      orbitalPeriod: 20,
      initialMeanAnomaly: 0.5,
    };

    const p0 = computeKeplerPositionAtTime(orbit, 0);
    const pQuarter = computeKeplerPositionAtTime(orbit, 5);
    const pFull = computeKeplerPositionAtTime(orbit, 20);

    expect(p0.x).not.toBeCloseTo(pQuarter.x, 1);
    expect(pFull.x).toBeCloseTo(p0.x, 5);
    expect(pFull.y).toBeCloseTo(p0.y, 5);
    expect(pFull.z).toBeCloseTo(p0.z, 5);
  });

  it("keeps celestial spin independent across Star, Planet, and Satellites (FPS-independent)", () => {
    const galaxy = buildDemoGalaxy();
    const scene = new GalaxyScene(galaxy);
    disposables.push(scene);

    expect(scene.systems.size).toBe(10);
    expect(MAX_GALAXY_FRAME_DELTA_SECONDS).toBe(0.05);

    const sys = scene.systems.get("sys_developer")!;
    scene.applyLODAndFocus({
      mode: "system",
      focusedSystemId: "sys_developer",
      selectedPlanetId: null,
      selectedSatelliteId: null,
      selectedAsteroidResourceId: null,
      selectedAsteroidBeltType: null,
      hoveredKind: null,
      hoveredSystemId: null,
      hoveredId: null,
      controls: {
        paused: false,
        speedMultiplier: 1,
        showOrbits: true,
        showAsteroidBelts: true,
      },
    });

    const backendPlanet = [...sys.planets.values()].find(
      (p) => p.definition.name === "Backend",
    )!;
    const frontendPlanet = [...sys.planets.values()].find(
      (p) => p.definition.name === "Frontend",
    )!;

    const sat0 = backendPlanet.satellites[0]!;
    const satInitialPos = sat0.group.position.clone();

    scene.update(4.0, 0.016, 1.0);

    // Star spun
    expect(sys.starMesh.rotation.y).toBeCloseTo(
      computeAxialRotationAngle(
        sys.definition.star.rotationPeriod,
        sys.definition.star.rotationDirection,
        4.0,
      ),
      5,
    );

    // Planets spin in opposite directions as configured (Backend = 1, Frontend = -1)
    expect(backendPlanet.definition.rotationDirection).toBe(1);
    expect(frontendPlanet.definition.rotationDirection).toBe(-1);
    expect(backendPlanet.axialRotationGroup.rotation.y).not.toBeCloseTo(
      frontendPlanet.axialRotationGroup.rotation.y,
      2,
    );

    // Satellite orbited around Planet independently of Planet spin
    expect(sat0.group.position.distanceTo(satInitialPos)).toBeGreaterThan(0.2);

    // Verify SatelliteOrbitSystem is a sibling of AxialRotationGroup, never a child
    expect(backendPlanet.axialRotationGroup.children).not.toContain(
      backendPlanet.satelliteSystemGroup,
    );
    expect(backendPlanet.positionAnchor.children).toContain(
      backendPlanet.satelliteSystemGroup,
    );
  });

  it("dynamically adds, removes, and updates Skill & Rule Asteroids by resourceId without moving siblings", () => {
    const shared = new SharedCelestialResources();
    disposables.push(shared);

    const initialSkills: GalaxySkillResource[] = [
      {
        id: "sk_alpha",
        name: "Alpha Skill",
        category: "Core",
        description: "Initial A",
        content: "Content A",
        enabled: true,
        source: "repository",
        isDemo: false,
      },
      {
        id: "sk_beta",
        name: "Beta Skill",
        category: "Core",
        description: "Initial B",
        content: "Content B",
        enabled: true,
        source: "repository",
        isDemo: false,
      },
    ];

    const beltBlueprint = {
      pattern: "dual-stream" as const,
      innerRadius: 4.5,
      outerRadius: 7.5,
      inclination: 0.08,
      density: 0.8,
      baseColorHex: "#38bdf8",
      accentColorHex: "#bae6fd",
      bandCount: 2 as const,
    };

    const belt0 = mapSkillsToAsteroidBelt(
      "sys_test",
      1234,
      initialSkills,
      beltBlueprint,
    );
    const instBelt = new AsteroidBelt("sys_test", belt0, shared);
    disposables.push(instBelt);

    expect(instBelt.getInstanceCount()).toBe(2);
    const alphaBefore = { ...instBelt.getAsteroidByResourceId("sk_alpha")! };
    const betaBefore = { ...instBelt.getAsteroidByResourceId("sk_beta")! };

    // 1. Add a Skill -> new asteroid instance created; existing keep exact ID & orbital coords
    const addedSkills: GalaxySkillResource[] = [
      ...initialSkills,
      {
        id: "sk_gamma",
        name: "Gamma Skill",
        category: "Extra",
        description: "Added C",
        content: "Content C",
        enabled: true,
        source: "repository",
        isDemo: false,
      },
    ];
    const belt1 = mapSkillsToAsteroidBelt(
      "sys_test",
      1234,
      addedSkills,
      beltBlueprint,
    );
    const syncAdd = instBelt.sync(belt1);
    expect(syncAdd.added).toBe(1);
    expect(instBelt.getInstanceCount()).toBe(3);
    expect(instBelt.getAsteroidByResourceId("sk_gamma")).not.toBeNull();
    expect(instBelt.getAsteroidByResourceId("sk_alpha")?.orbitalRadius).toBe(
      alphaBefore.orbitalRadius,
    );
    expect(instBelt.getAsteroidByResourceId("sk_alpha")?.orbitalAngle).toBe(
      alphaBefore.orbitalAngle,
    );
    expect(instBelt.getAsteroidByResourceId("sk_beta")?.orbitalRadius).toBe(
      betaBefore.orbitalRadius,
    );

    // 2. Update a Skill's description/content -> NO duplicate asteroid created
    const updatedSkills: GalaxySkillResource[] = addedSkills.map((s) =>
      s.id === "sk_beta"
        ? { ...s, description: "Updated B", content: "New" }
        : s,
    );
    const belt2 = mapSkillsToAsteroidBelt(
      "sys_test",
      1234,
      updatedSkills,
      beltBlueprint,
    );
    const syncUpdate = instBelt.sync(belt2);
    expect(syncUpdate.added).toBe(0);
    expect(syncUpdate.removed).toBe(0);
    expect(syncUpdate.updated).toBe(1);
    expect(instBelt.getInstanceCount()).toBe(3);

    // 3. Remove a Skill -> asteroid disappears; remaining keep exact ID & position
    const removedSkills = updatedSkills.filter((s) => s.id !== "sk_beta");
    const belt3 = mapSkillsToAsteroidBelt(
      "sys_test",
      1234,
      removedSkills,
      beltBlueprint,
    );
    const syncRemove = instBelt.sync(belt3);
    expect(syncRemove.removed).toBe(1);
    expect(instBelt.getInstanceCount()).toBe(2);
    expect(instBelt.getAsteroidByResourceId("sk_beta")).toBeNull();
    expect(instBelt.getAsteroidByResourceId("sk_alpha")?.orbitalAngle).toBe(
      alphaBefore.orbitalAngle,
    );

    // 4. Same dynamic sync cycle for Rules Belt (differentiating global vs agent)
    const ruleBlueprint = {
      ...beltBlueprint,
      innerRadius: 28,
      outerRadius: 34,
      pattern: "fortress-arcs" as const,
      baseColorHex: "#f59e0b",
      accentColorHex: "#60a5fa",
    };
    const r0: GalaxyRuleResource[] = [
      {
        id: "rl_global",
        name: "Global Rule",
        content: "Always safe",
        scope: "global",
        priority: 1,
        enabled: true,
        source: "repository",
        isDemo: false,
      },
    ];
    const rBelt0 = mapRulesToAsteroidBelt("sys_test", 1234, r0, ruleBlueprint);
    const ruleInstBelt = new AsteroidBelt("sys_test", rBelt0, shared);
    disposables.push(ruleInstBelt);
    expect(ruleInstBelt.getInstanceCount()).toBe(1);

    const r1: GalaxyRuleResource[] = [
      ...r0,
      {
        id: "rl_local",
        name: "Local Rule",
        content: "Agent specific",
        scope: "agent",
        applicableAgentId: "agent_1",
        priority: 2,
        enabled: true,
        source: "repository",
        isDemo: false,
      },
    ];
    ruleInstBelt.sync(
      mapRulesToAsteroidBelt("sys_test", 1234, r1, ruleBlueprint),
    );
    expect(ruleInstBelt.getInstanceCount()).toBe(2);
    expect(
      ruleInstBelt.getAsteroidByResourceId("rl_global")?.orbitalRadius,
    ).toBe(rBelt0.items[0]?.orbitalRadius);

    ruleInstBelt.sync(
      mapRulesToAsteroidBelt("sys_test", 1234, [r1[1]!], ruleBlueprint),
    );
    expect(ruleInstBelt.getInstanceCount()).toBe(1);
    expect(ruleInstBelt.getAsteroidByResourceId("rl_global")).toBeNull();
  });

  it("caps active lights via pooled GalaxyLighting and applies LOD visibility cleanly", () => {
    const galaxy = buildDemoGalaxy();
    const scene = new GalaxyScene(galaxy);
    disposables.push(scene);

    // In Overview, pooled PointLight is off -> 3 lights total across 10 systems
    scene.applyLODAndFocus({
      mode: "overview",
      focusedSystemId: null,
      selectedPlanetId: null,
      selectedSatelliteId: null,
      selectedAsteroidResourceId: null,
      selectedAsteroidBeltType: null,
      hoveredKind: null,
      hoveredSystemId: null,
      hoveredId: null,
      controls: {
        paused: false,
        speedMultiplier: 1,
        showOrbits: true,
        showAsteroidBelts: true,
      },
    });
    expect(scene.lighting.getActiveLightCount()).toBe(3);

    // Focused mode activates only 1 pooled PointLight (4 lights total, never 10+ PointLights)
    scene.applyLODAndFocus({
      mode: "system",
      focusedSystemId: "sys_researcher",
      selectedPlanetId: null,
      selectedSatelliteId: null,
      selectedAsteroidResourceId: null,
      selectedAsteroidBeltType: null,
      hoveredKind: null,
      hoveredSystemId: null,
      hoveredId: null,
      controls: {
        paused: false,
        speedMultiplier: 1,
        showOrbits: true,
        showAsteroidBelts: true,
      },
    });
    expect(scene.lighting.getActiveLightCount()).toBe(4);

    const focusedSys = scene.systems.get("sys_researcher")!;
    const peripheralSys = scene.systems.get("sys_developer")!;
    expect(focusedSys.skillBelt.group.visible).toBe(true);
    expect(focusedSys.ruleBelt.group.visible).toBe(true);
    expect(peripheralSys.skillBelt.group.visible).toBe(false);
    expect(peripheralSys.ruleBelt.group.visible).toBe(false);

    // Count PointLights in entire Three.js Scene
    let pointLightCount = 0;
    scene.scene.traverse((obj) => {
      if (obj instanceof THREE.PointLight) pointLightCount += 1;
    });
    expect(pointLightCount).toBe(1);
  });
});
