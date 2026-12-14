import * as THREE from "three";
import type {
  AsteroidBeltDefinition,
  PlanetDefinition,
  ToolSatelliteDefinition,
} from "../domain/celestial-body-model.js";
import type { StarSystemDefinition } from "../domain/star-system-model.js";
import {
  computeGalacticPositionAtTime,
  createSeededRng,
} from "../catalog/galaxy-layouts.js";
import { AsteroidBelt } from "./AsteroidBelt.js";
import type { SharedCelestialResources } from "./CelestialBody.js";
import type { SystemLODPolicy } from "./GalaxyLOD.js";
import {
  computeAxialRotationAngle,
  computeKeplerPositionAtTime,
  sampleKeplerOrbitPoints,
} from "./OrbitSystem.js";

export interface SatelliteRuntime {
  definition: ToolSatelliteDefinition;
  group: THREE.Group;
  mesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  orbitLine: THREE.LineLoop;
  selectionRing: THREE.Mesh;
}

export interface PlanetRuntime {
  definition: PlanetDefinition;
  orbitRoot: THREE.Group;
  orbitLine: THREE.LineLoop;
  orbitLineMaterial: THREE.LineBasicMaterial;
  positionAnchor: THREE.Group;
  axialRotationGroup: THREE.Group;
  planetMesh: THREE.Mesh;
  atmosphereMesh: THREE.Mesh;
  ringMesh: THREE.Mesh | null;
  hitMesh: THREE.Mesh;
  selectionHalo: THREE.Mesh;
  satelliteSystemGroup: THREE.Group;
  satellites: SatelliteRuntime[];
}

/**
 * Self-contained Three.js sub-scene for a single Agent Star System.
 * Hierarchy strictly decouples Galactic Revolution from Local System Orbits:
 *   galacticPositionAnchor (this.root) — revolves around Galactic Core via omega(r)
 *     └── localSystemRoot — tilted per-agent orbital plane
 *           ├── starRoot (Central Star + glow sprite + hit target)
 *           ├── skillBelt (InstancedMesh Inner Asteroid Belt)
 *           ├── ruleBelt (InstancedMesh Outer Asteroid Belt)
 *           ├── boundaryRing (Outer perimeter indicator, shown on hover/focus)
 *           └── planetOrbitRoots[]
 *                 ├── orbitLine
 *                 └── positionAnchor (Kepler translation ONLY)
 *                       ├── axialRotationGroup (tilt + spin)
 *                       ├── selectionHalo
 *                       ├── hitMesh
 *                       └── satelliteSystemGroup (sibling of spin)
 */
export class StarSystemScene {
  /** GalacticPositionAnchor: translates around Galactic Core without disturbing local orbits */
  public readonly root = new THREE.Group();
  /** LocalStarSystemRoot: owns local Star, Planets, Moons, and Asteroid Belts */
  public readonly localSystemRoot = new THREE.Group();
  public readonly definition: StarSystemDefinition;
  public readonly starRoot = new THREE.Group();
  public readonly starMesh: THREE.Mesh;
  public readonly starHitMesh: THREE.Mesh;
  public readonly starGlowSprite: THREE.Sprite | null;
  public readonly boundaryRing: THREE.LineLoop;
  public readonly planets = new Map<string, PlanetRuntime>();
  public readonly skillBelt: AsteroidBelt;
  public readonly ruleBelt: AsteroidBelt;
  public readonly hitTargets: THREE.Object3D[] = [];

  private readonly starMaterial: THREE.MeshStandardMaterial;
  private readonly starGlowMaterial: THREE.SpriteMaterial | null = null;
  private readonly boundaryMaterial: THREE.LineBasicMaterial;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private currentLOD: SystemLODPolicy | null = null;
  private localRebased = false;
  private readonly galacticAnchorScratch = { x: 0, y: 0, z: 0 };

  constructor(
    definition: StarSystemDefinition,
    shared: SharedCelestialResources,
  ) {
    this.definition = definition;
    this.root.name = `GalacticPositionAnchor_${definition.id}`;
    this.root.position.set(
      definition.orbit.position.x,
      definition.orbit.position.y,
      definition.orbit.position.z,
    );

    // Distinct 3D local orbital plane tilt per Star System
    const tiltRng = createSeededRng(definition.seed ^ 0x9e3779b9);
    this.localSystemRoot.name = `LocalStarSystemRoot_${definition.id}`;
    this.localSystemRoot.rotation.set(
      (tiltRng() - 0.5) * 0.42,
      tiltRng() * Math.PI * 2,
      (tiltRng() - 0.5) * 0.36,
    );
    this.root.add(this.localSystemRoot);

    // 1. Central Star
    this.starRoot.name = `${definition.id}_StarRoot`;
    this.starRoot.rotation.z = definition.star.axialTilt;

    const starTex = shared.getStarTexture(definition.star.emissiveHex);
    this.starMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(definition.star.colorHex),
      emissive: new THREE.Color(definition.star.emissiveHex),
      emissiveIntensity: 1.55,
      roughness: 0.35,
      metalness: 0.05,
      ...(starTex ? { map: starTex } : {}),
    });
    this.disposables.push(this.starMaterial);

    this.starMesh = new THREE.Mesh(shared.unitStarSphere, this.starMaterial);
    this.starMesh.scale.setScalar(definition.star.radius);
    this.starMesh.name = `${definition.id}_StarMesh`;
    this.starRoot.add(this.starMesh);

    if (shared.glowTexture) {
      this.starGlowMaterial = new THREE.SpriteMaterial({
        map: shared.glowTexture,
        color: new THREE.Color(definition.star.emissiveHex),
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(this.starGlowMaterial);
      this.starGlowSprite = new THREE.Sprite(this.starGlowMaterial);
      const glowSpan = definition.star.radius * 3.4;
      this.starGlowSprite.scale.set(glowSpan, glowSpan, 1);
      this.starRoot.add(this.starGlowSprite);
    } else {
      this.starGlowSprite = null;
    }

    this.starHitMesh = new THREE.Mesh(
      shared.unitHitSphere,
      shared.invisibleHitMaterial,
    );
    this.starHitMesh.scale.setScalar(definition.star.radius * 1.55);
    this.starHitMesh.userData = {
      kind: "star",
      systemId: definition.id,
      id: definition.star.id,
      label: definition.star.profile.name,
      subLabel: `${definition.name} · ${definition.role}`,
    };
    this.starRoot.add(this.starHitMesh);
    this.hitTargets.push(this.starHitMesh);
    this.localSystemRoot.add(this.starRoot);

    // 2. Inner Asteroid Belt (Skills)
    this.skillBelt = new AsteroidBelt(
      definition.id,
      definition.skillBelt,
      shared,
    );
    this.localSystemRoot.add(this.skillBelt.group);
    this.hitTargets.push(this.skillBelt.getInstancedMesh());

    // 3. Planets & Tool Satellites
    for (const planetDef of definition.planets) {
      this.buildPlanet(planetDef, shared);
    }

    // 4. Outer Asteroid Belt (Rules)
    this.ruleBelt = new AsteroidBelt(
      definition.id,
      definition.ruleBelt,
      shared,
    );
    this.localSystemRoot.add(this.ruleBelt.group);
    this.hitTargets.push(this.ruleBelt.getInstancedMesh());

    // 5. System Outer Boundary Ring (hidden in Overview unless hovered/focused)
    const boundaryPts: THREE.Vector3[] = [];
    const boundarySegs = 96;
    for (let i = 0; i < boundarySegs; i++) {
      const t = (i / boundarySegs) * Math.PI * 2;
      boundaryPts.push(
        new THREE.Vector3(
          Math.cos(t) * definition.orbit.boundaryRadius,
          0,
          Math.sin(t) * definition.orbit.boundaryRadius,
        ),
      );
    }
    const boundaryGeom = new THREE.BufferGeometry().setFromPoints(boundaryPts);
    this.boundaryMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(definition.star.colorHex),
      transparent: true,
      opacity: 0.16,
    });
    this.boundaryRing = new THREE.LineLoop(boundaryGeom, this.boundaryMaterial);
    this.boundaryRing.name = `${definition.id}_Boundary`;
    this.boundaryRing.visible = false;
    this.localSystemRoot.add(this.boundaryRing);
    this.disposables.push(boundaryGeom, this.boundaryMaterial);

    // Initialize local orbital state at t = 0
    this.update(0);
  }

  private buildPlanet(
    planetDef: PlanetDefinition,
    shared: SharedCelestialResources,
  ): void {
    const orbitRoot = new THREE.Group();
    orbitRoot.name = `${planetDef.id}_OrbitRoot`;

    const orbitPts = sampleKeplerOrbitPoints(planetDef.orbit, 112).map(
      (p) => new THREE.Vector3(p.x, p.y, p.z),
    );
    const orbitGeom = new THREE.BufferGeometry().setFromPoints(orbitPts);
    const orbitLineMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(planetDef.orbitColor),
      transparent: true,
      opacity: 0.26,
    });
    const orbitLine = new THREE.LineLoop(orbitGeom, orbitLineMaterial);
    orbitRoot.add(orbitLine);
    this.disposables.push(orbitGeom, orbitLineMaterial);

    const positionAnchor = new THREE.Group();
    positionAnchor.name = `${planetDef.id}_PositionAnchor`;
    orbitRoot.add(positionAnchor);

    const axialRotationGroup = new THREE.Group();
    axialRotationGroup.name = `${planetDef.id}_AxialRotation`;
    axialRotationGroup.rotation.z = planetDef.axialTilt;
    positionAnchor.add(axialRotationGroup);

    const planetTex = shared.getPlanetTexture(
      planetDef.accentColor,
      planetDef.secondaryColor,
      planetDef.atmosphereColor,
      planetDef.materialStyle,
    );
    const planetMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(planetDef.accentColor),
      roughness: planetDef.materialStyle === "cyber-titanium" ? 0.38 : 0.72,
      metalness: planetDef.materialStyle === "cyber-titanium" ? 0.36 : 0.1,
      emissive: new THREE.Color(planetDef.secondaryColor),
      emissiveIntensity: 0.18,
      ...(planetTex ? { map: planetTex } : {}),
    });
    const planetMesh = new THREE.Mesh(shared.unitPlanetSphere, planetMat);
    planetMesh.scale.setScalar(planetDef.radius);
    planetMesh.castShadow = true;
    planetMesh.receiveShadow = true;
    axialRotationGroup.add(planetMesh);
    this.disposables.push(planetMat);

    const atmoMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(planetDef.atmosphereColor),
      transparent: true,
      opacity: 0.14,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const atmosphereMesh = new THREE.Mesh(shared.unitPlanetSphere, atmoMat);
    atmosphereMesh.scale.setScalar(planetDef.radius * 1.11);
    axialRotationGroup.add(atmosphereMesh);
    this.disposables.push(atmoMat);

    let ringMesh: THREE.Mesh | null = null;
    if (planetDef.hasRings) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(planetDef.ringColor || planetDef.accentColor),
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ringMesh = new THREE.Mesh(shared.unitRingGeometry, ringMat);
      ringMesh.scale.setScalar(planetDef.radius);
      ringMesh.rotation.x = Math.PI / 2 - 0.18;
      axialRotationGroup.add(ringMesh);
      this.disposables.push(ringMat);
    }

    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(planetDef.accentColor),
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selectionHalo = new THREE.Mesh(shared.unitHaloRingGeometry, haloMat);
    selectionHalo.scale.setScalar(planetDef.radius);
    selectionHalo.rotation.x = Math.PI / 2;
    positionAnchor.add(selectionHalo);
    this.disposables.push(haloMat);

    const hitMesh = new THREE.Mesh(
      shared.unitHitSphere,
      shared.invisibleHitMaterial,
    );
    hitMesh.scale.setScalar(Math.max(planetDef.radius * 1.65, 0.95));
    hitMesh.userData = {
      kind: "planet",
      systemId: this.definition.id,
      id: planetDef.id,
      planetId: planetDef.id,
      label: planetDef.name,
      subLabel: `${planetDef.tools.length} tool(s)`,
    };
    positionAnchor.add(hitMesh);
    this.hitTargets.push(hitMesh);

    const satelliteSystemGroup = new THREE.Group();
    satelliteSystemGroup.name = `${planetDef.id}_Satellites`;
    positionAnchor.add(satelliteSystemGroup);

    const satellites: SatelliteRuntime[] = planetDef.tools.map((satDef) =>
      this.buildSatellite(satDef, planetDef.id, satelliteSystemGroup, shared),
    );

    this.localSystemRoot.add(orbitRoot);
    this.planets.set(planetDef.id, {
      definition: planetDef,
      orbitRoot,
      orbitLine,
      orbitLineMaterial,
      positionAnchor,
      axialRotationGroup,
      planetMesh,
      atmosphereMesh,
      ringMesh,
      hitMesh,
      selectionHalo,
      satelliteSystemGroup,
      satellites,
    });
  }

  private buildSatellite(
    satDef: ToolSatelliteDefinition,
    planetId: string,
    parentGroup: THREE.Group,
    shared: SharedCelestialResources,
  ): SatelliteRuntime {
    const orbitPts = sampleKeplerOrbitPoints(satDef.orbit, 64).map(
      (p) => new THREE.Vector3(p.x, p.y, p.z),
    );
    const orbitGeom = new THREE.BufferGeometry().setFromPoints(orbitPts);
    const orbitMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(satDef.colorHex),
      transparent: true,
      opacity: 0.28,
    });
    const orbitLine = new THREE.LineLoop(orbitGeom, orbitMat);
    parentGroup.add(orbitLine);
    this.disposables.push(orbitGeom, orbitMat);

    const satGroup = new THREE.Group();
    satGroup.name = `Satellite_${satDef.id}`;

    const satMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(satDef.colorHex),
      emissive: new THREE.Color(satDef.colorHex),
      emissiveIntensity: 0.22,
      roughness: 0.35,
      metalness: 0.45,
    });
    const mesh = new THREE.Mesh(shared.unitSatelliteSphere, satMat);
    mesh.scale.setScalar(satDef.radius);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    satGroup.add(mesh);
    this.disposables.push(satMat);

    const selMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selectionRing = new THREE.Mesh(shared.unitHaloRingGeometry, selMat);
    selectionRing.scale.setScalar(satDef.radius * 1.35);
    selectionRing.rotation.x = Math.PI / 2;
    satGroup.add(selectionRing);
    this.disposables.push(selMat);

    const hitMesh = new THREE.Mesh(
      shared.unitHitSphere,
      shared.invisibleHitMaterial,
    );
    hitMesh.scale.setScalar(Math.max(satDef.radius * 2.5, 0.42));
    hitMesh.userData = {
      kind: "satellite",
      systemId: this.definition.id,
      planetId,
      id: satDef.id,
      label: satDef.name,
      subLabel:
        satDef.tool.source === "f13-solaris" ? "SOLARIS Read-Only" : "Tool",
    };
    satGroup.add(hitMesh);
    this.hitTargets.push(hitMesh);

    parentGroup.add(satGroup);
    return {
      definition: satDef,
      group: satGroup,
      mesh,
      hitMesh,
      orbitLine,
      selectionRing,
    };
  }

  public applyLOD(
    policy: SystemLODPolicy,
    selection: {
      selectedPlanetId: string | null;
      selectedSatelliteId: string | null;
      selectedAsteroidResourceId: string | null;
      selectedAsteroidBeltType: "skills" | "rules" | null;
      hoveredKind: string | null;
      hoveredId: string | null;
    },
  ): void {
    this.currentLOD = policy;
    this.root.visible = policy.visible;
    if (!policy.visible) {
      return;
    }

    const fade = Math.max(0, Math.min(1, policy.fadeFactor));
    const rev = Math.max(0, Math.min(1, policy.localReveal));
    const stageNorm = (start: number, end: number) =>
      Math.max(0, Math.min(1, (rev - start) / Math.max(0.001, end - start)));

    const starStage = rev < 0.99 ? stageNorm(0.02, 0.34) : 1;
    const planetStage = rev < 0.99 ? stageNorm(0.18, 0.52) : 1;
    const orbitStage = rev < 0.99 ? stageNorm(0.32, 0.64) : 1;
    const satStage = rev < 0.99 ? stageNorm(0.46, 0.76) : 1;
    const skillBeltStage = rev < 0.99 ? stageNorm(0.58, 0.86) : 1;
    const ruleBeltStage = rev < 0.99 ? stageNorm(0.7, 0.94) : 1;
    const boundaryStage = rev < 0.99 ? stageNorm(0.8, 1.0) : 1;

    this.starMesh.scale.setScalar(
      this.definition.star.radius * (0.28 + 0.72 * starStage),
    );
    this.starMaterial.emissiveIntensity =
      (policy.dimmed ? 0.72 : 1.75) * fade * (0.4 + 0.6 * starStage);
    this.starHitMesh.scale.setScalar(
      this.definition.star.radius * policy.starHitScale,
    );

    if (this.starGlowSprite && this.starGlowMaterial) {
      const span =
        this.definition.star.radius *
        4.4 *
        policy.starGlowScale *
        (0.35 + 0.65 * starStage);
      this.starGlowSprite.scale.set(span, span, 1);
      this.starGlowMaterial.opacity =
        (policy.dimmed ? 0.36 : 0.88) * fade * starStage;
    }

    this.boundaryRing.visible = policy.showBoundaryRing && boundaryStage > 0.02;
    this.boundaryMaterial.opacity =
      (policy.tier === "system" || policy.tier === "object" ? 0.22 : 0.14) *
      fade *
      boundaryStage;

    const showSkills = policy.showAsteroidBelts && skillBeltStage > 0.02;
    const showRules = policy.showAsteroidBelts && ruleBeltStage > 0.02;
    this.skillBelt.group.visible = showSkills;
    this.ruleBelt.group.visible = showRules;
    this.skillBelt.getInstancedMesh().visible = showSkills;
    this.ruleBelt.getInstancedMesh().visible = showRules;
    this.skillBelt.group.scale.setScalar(0.84 + 0.16 * skillBeltStage);
    this.ruleBelt.group.scale.setScalar(0.84 + 0.16 * ruleBeltStage);
    this.skillBelt.setGuideLinesVisible(
      policy.showPlanetOrbits && orbitStage > 0.1,
    );
    this.ruleBelt.setGuideLinesVisible(
      policy.showPlanetOrbits && orbitStage > 0.1,
    );

    this.skillBelt.setHighlight(
      selection.selectedAsteroidBeltType === "skills"
        ? selection.selectedAsteroidResourceId
        : null,
      selection.hoveredKind === "asteroid" ? selection.hoveredId : null,
    );
    this.ruleBelt.setHighlight(
      selection.selectedAsteroidBeltType === "rules"
        ? selection.selectedAsteroidResourceId
        : null,
      selection.hoveredKind === "asteroid" ? selection.hoveredId : null,
    );

    for (const [planetId, planet] of this.planets.entries()) {
      const isSelected = selection.selectedPlanetId === planetId;
      const isHovered =
        selection.hoveredKind === "planet" && selection.hoveredId === planetId;

      planet.orbitRoot.visible = policy.showDetailedPlanets;
      planet.axialRotationGroup.scale.setScalar(0.05 + 0.95 * planetStage);
      planet.orbitLine.visible = policy.showPlanetOrbits && orbitStage > 0.02;
      planet.orbitLineMaterial.opacity =
        (isSelected ? 0.7 : isHovered ? 0.48 : 0.24) * orbitStage * fade;

      planet.planetMesh.castShadow = policy.castShadows;
      planet.planetMesh.receiveShadow = policy.castShadows;
      planet.hitMesh.visible = policy.showDetailedPlanets && planetStage > 0.5;

      planet.satelliteSystemGroup.visible =
        policy.showSatellites && satStage > 0.02;
      planet.satelliteSystemGroup.scale.setScalar(0.05 + 0.95 * satStage);
      for (const sat of planet.satellites) {
        sat.hitMesh.visible = policy.showSatellites && satStage > 0.5;
        sat.orbitLine.visible =
          policy.showSatellites &&
          policy.showPlanetOrbits &&
          satStage > 0.2 &&
          (isSelected || selection.selectedSatelliteId === sat.definition.id);
        sat.mesh.castShadow = policy.castShadows;
        sat.mesh.receiveShadow = policy.castShadows;

        const satSelected = selection.selectedSatelliteId === sat.definition.id;
        const satHovered =
          selection.hoveredKind === "satellite" &&
          selection.hoveredId === sat.definition.id;
        const ringMat = sat.selectionRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = satSelected ? 0.92 : satHovered ? 0.52 : 0;
        sat.group.scale.setScalar(satSelected ? 1.28 : satHovered ? 1.14 : 1);
      }

      const haloMat = planet.selectionHalo.material as THREE.MeshBasicMaterial;
      haloMat.opacity = isSelected ? 0.65 : isHovered ? 0.38 : 0;
    }
  }

  public syncBelts(
    skillBelt: AsteroidBeltDefinition,
    ruleBelt: AsteroidBeltDefinition,
  ): void {
    this.skillBelt.sync(skillBelt);
    this.ruleBelt.sync(ruleBelt);
  }

  public isLocalRebased(): boolean {
    return this.localRebased;
  }

  /**
   * Switches presentation origin between Andromeda galactic coordinates and (0,0,0) local origin
   * without mutating domain placement or orbital phase data.
   */
  public setLocalRebaseActive(active: boolean, galacticTimeSeconds = 0): void {
    this.localRebased = active;
    if (active) {
      this.root.position.set(0, 0, 0);
    } else {
      this.updateGalacticPosition(galacticTimeSeconds);
    }
  }

  public getGalacticWorldPositionAtTime(
    galacticTimeSeconds: number,
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    const pos = computeGalacticPositionAtTime(
      this.definition.orbit.placement,
      galacticTimeSeconds,
      this.galacticAnchorScratch,
    );
    return out.set(pos.x, pos.y, pos.z);
  }

  /**
   * Updates ONLY GalacticPositionAnchor around the Galactic Core using differential omega(r).
   * Never alters internal planetary/satellite orbital phases or axial spins.
   */
  public updateGalacticPosition(galacticTimeSeconds: number): void {
    if (this.localRebased) {
      this.root.position.set(0, 0, 0);
      return;
    }
    const pos = computeGalacticPositionAtTime(
      this.definition.orbit.placement,
      galacticTimeSeconds,
      this.galacticAnchorScratch,
    );
    this.root.position.set(pos.x, pos.y, pos.z);
  }

  /**
   * Updates internal Star, Planet, Satellite, and Asteroid Belt motion inside LocalStarSystemRoot.
   */
  public update(localSimulationTimeSeconds: number): void {
    this.starMesh.rotation.y = computeAxialRotationAngle(
      this.definition.star.rotationPeriod,
      this.definition.star.rotationDirection,
      localSimulationTimeSeconds,
    );

    const lod = this.currentLOD;
    const updatePlanets = !lod || lod.showDetailedPlanets;
    const updateSatellites = !lod || lod.showSatellites;
    const updateBelts = !lod || lod.showAsteroidBelts;

    if (updatePlanets) {
      for (const planet of this.planets.values()) {
        const pos = computeKeplerPositionAtTime(
          planet.definition.orbit,
          localSimulationTimeSeconds,
        );
        planet.positionAnchor.position.set(pos.x, pos.y, pos.z);

        planet.axialRotationGroup.rotation.y = computeAxialRotationAngle(
          planet.definition.rotationPeriod,
          planet.definition.rotationDirection,
          localSimulationTimeSeconds,
        );

        if (updateSatellites) {
          for (const sat of planet.satellites) {
            const satPos = computeKeplerPositionAtTime(
              sat.definition.orbit,
              localSimulationTimeSeconds,
            );
            sat.group.position.set(satPos.x, satPos.y, satPos.z);
            sat.mesh.rotation.y = computeAxialRotationAngle(
              sat.definition.rotationPeriod,
              sat.definition.rotationDirection,
              localSimulationTimeSeconds,
            );
          }
        }
      }
    }

    if (updateBelts) {
      this.skillBelt.update(localSimulationTimeSeconds);
      this.ruleBelt.update(localSimulationTimeSeconds);
    }
  }

  public getSystemWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.getWorldPosition(out);
    return out;
  }

  public getStarWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.starRoot.getWorldPosition(out);
    return out;
  }

  public getPlanetWorldPosition(
    planetId: string,
    out = new THREE.Vector3(),
  ): THREE.Vector3 | null {
    const planet = this.planets.get(planetId);
    if (!planet) return null;
    planet.positionAnchor.getWorldPosition(out);
    return out;
  }

  public getSatelliteWorldPosition(
    satelliteId: string,
    out = new THREE.Vector3(),
  ): THREE.Vector3 | null {
    for (const planet of this.planets.values()) {
      const sat = planet.satellites.find(
        (s) => s.definition.id === satelliteId,
      );
      if (sat) {
        sat.group.getWorldPosition(out);
        return out;
      }
    }
    return null;
  }

  public dispose(): void {
    this.skillBelt.dispose();
    this.ruleBelt.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.hitTargets.length = 0;
    this.planets.clear();
  }
}
