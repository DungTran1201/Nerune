import * as THREE from "three";
import type {
  AsteroidBeltDefinition,
  PlanetDefinition,
  ToolSatelliteDefinition,
} from "../domain/celestial-body-model.js";
import type { StarSystemDefinition } from "../domain/star-system-model.js";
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
 * Hierarchy:
 *   root (placed at system.orbit.position)
 *     ├── starRoot (Central Star + glow sprite + hit target)
 *     ├── skillBelt (InstancedMesh Inner Asteroid Belt)
 *     ├── ruleBelt (InstancedMesh Outer Asteroid Belt)
 *     ├── boundaryRing (Outer perimeter indicator)
 *     └── planetOrbitRoots[]
 *           ├── orbitLine
 *           └── positionAnchor (Kepler translation ONLY)
 *                 ├── axialRotationGroup (tilt + spin)
 *                 ├── selectionHalo
 *                 ├── hitMesh
 *                 └── satelliteSystemGroup (sibling of spin!)
 */
export class StarSystemScene {
  public readonly root = new THREE.Group();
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

  constructor(
    definition: StarSystemDefinition,
    shared: SharedCelestialResources,
  ) {
    this.definition = definition;
    this.root.name = `StarSystem_${definition.id}`;
    this.root.position.set(
      definition.orbit.position.x,
      definition.orbit.position.y,
      definition.orbit.position.z,
    );

    // 1. Central Star
    this.starRoot.name = `${definition.id}_StarRoot`;
    this.starRoot.rotation.z = definition.star.axialTilt;

    const starTex = shared.getStarTexture(definition.star.emissiveHex);
    this.starMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color(definition.star.colorHex),
      emissive: new THREE.Color(definition.star.emissiveHex),
      emissiveIntensity: 1.45,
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
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(this.starGlowMaterial);
      this.starGlowSprite = new THREE.Sprite(this.starGlowMaterial);
      const glowSpan = definition.star.radius * 4.4;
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
    this.root.add(this.starRoot);

    // 2. Inner Asteroid Belt (Skills)
    this.skillBelt = new AsteroidBelt(
      definition.id,
      definition.skillBelt,
      shared,
    );
    this.root.add(this.skillBelt.group);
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
    this.root.add(this.ruleBelt.group);
    this.hitTargets.push(this.ruleBelt.getInstancedMesh());

    // 5. System Outer Boundary Ring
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
      opacity: 0.14,
    });
    this.boundaryRing = new THREE.LineLoop(boundaryGeom, this.boundaryMaterial);
    this.boundaryRing.name = `${definition.id}_Boundary`;
    this.root.add(this.boundaryRing);
    this.disposables.push(boundaryGeom, this.boundaryMaterial);

    // Initialize simulation time t = 0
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
      emissiveIntensity: 0.16,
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
    hitMesh.scale.setScalar(planetDef.radius * 1.55);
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

    this.root.add(orbitRoot);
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
      emissiveIntensity: 0.2,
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
    hitMesh.scale.setScalar(satDef.radius * 2.5);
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

    this.starMaterial.emissiveIntensity = policy.dimmed ? 0.55 : 1.45;
    if (this.starGlowSprite && this.starGlowMaterial) {
      const span = this.definition.star.radius * 4.4 * policy.starGlowScale;
      this.starGlowSprite.scale.set(span, span, 1);
      this.starGlowMaterial.opacity = policy.dimmed ? 0.28 : 0.72;
    }

    this.boundaryRing.visible = policy.showBoundaryRing;
    this.boundaryMaterial.opacity = policy.tier === "focused" ? 0.22 : 0.11;

    this.skillBelt.group.visible = policy.showAsteroidBelts;
    this.ruleBelt.group.visible = policy.showAsteroidBelts;
    this.skillBelt.getInstancedMesh().visible = policy.showAsteroidBelts;
    this.ruleBelt.getInstancedMesh().visible = policy.showAsteroidBelts;
    this.skillBelt.setGuideLinesVisible(policy.showPlanetOrbits);
    this.ruleBelt.setGuideLinesVisible(policy.showPlanetOrbits);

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
      planet.orbitLine.visible = policy.showPlanetOrbits;
      planet.orbitLineMaterial.opacity = isSelected
        ? 0.68
        : isHovered
          ? 0.48
          : 0.24;

      planet.planetMesh.castShadow = policy.castShadows;
      planet.planetMesh.receiveShadow = policy.castShadows;
      planet.hitMesh.visible = policy.showDetailedPlanets;

      planet.satelliteSystemGroup.visible = policy.showSatellites;
      for (const sat of planet.satellites) {
        sat.hitMesh.visible = policy.showSatellites;
        sat.orbitLine.visible =
          policy.showSatellites &&
          policy.showPlanetOrbits &&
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

  public update(simulationTimeSeconds: number): void {
    // 1. Central Star axial self-rotation
    this.starMesh.rotation.y = computeAxialRotationAngle(
      this.definition.star.rotationPeriod,
      this.definition.star.rotationDirection,
      simulationTimeSeconds,
    );

    const lod = this.currentLOD;
    const updatePlanets = !lod || lod.showDetailedPlanets;
    const updateSatellites = !lod || lod.showSatellites;
    const updateBelts = !lod || lod.showAsteroidBelts;

    if (updatePlanets) {
      for (const planet of this.planets.values()) {
        const pos = computeKeplerPositionAtTime(
          planet.definition.orbit,
          simulationTimeSeconds,
        );
        planet.positionAnchor.position.set(pos.x, pos.y, pos.z);

        planet.axialRotationGroup.rotation.y = computeAxialRotationAngle(
          planet.definition.rotationPeriod,
          planet.definition.rotationDirection,
          simulationTimeSeconds,
        );

        if (updateSatellites) {
          for (const sat of planet.satellites) {
            const satPos = computeKeplerPositionAtTime(
              sat.definition.orbit,
              simulationTimeSeconds,
            );
            sat.group.position.set(satPos.x, satPos.y, satPos.z);
            sat.mesh.rotation.y = computeAxialRotationAngle(
              sat.definition.rotationPeriod,
              sat.definition.rotationDirection,
              simulationTimeSeconds,
            );
          }
        }
      }
    }

    if (updateBelts) {
      this.skillBelt.update(simulationTimeSeconds);
      this.ruleBelt.update(simulationTimeSeconds);
    }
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
