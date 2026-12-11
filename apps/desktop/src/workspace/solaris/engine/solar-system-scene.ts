import * as THREE from "three";
import type {
  SolarisCategoryDefinition,
  SolarisCategoryId,
  SolarisToolDefinition,
} from "@vrm/platform-contracts";
import {
  advancePhase,
  computeEllipticalOrbitPosition,
  computeSatelliteOrbitPosition,
  sampleOrbitPathPoints,
  sampleSatelliteOrbitPoints,
} from "./orbital-math.js";
import type {
  SolarisCatalogSceneData,
  SolarisMotionMultipliers,
} from "./types.js";

function canUseCanvas2D(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

function createSolarTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 256, 128);
  grad.addColorStop(0, "#fbbf24");
  grad.addColorStop(0.5, "#f59e0b");
  grad.addColorStop(1, "#ea580c");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  for (let i = 0; i < 140; i++) {
    const x = (i * 47) % 256;
    const y = (i * 29) % 128;
    const r = 4 + (i % 9);
    ctx.fillStyle =
      i % 2 === 0 ? "rgba(254, 243, 199, 0.22)" : "rgba(194, 65, 12, 0.18)";
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createPlanetTexture(
  category: SolarisCategoryDefinition,
): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const p = category.planetPresentation;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, p.secondaryColor);
  grad.addColorStop(0.32, p.primaryColor);
  grad.addColorStop(0.5, p.atmosphereColor);
  grad.addColorStop(0.7, p.primaryColor);
  grad.addColorStop(1, p.secondaryColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // Subtle horizontal atmospheric/structural bands
  for (let y = 8; y < 128; y += 14) {
    ctx.fillStyle =
      p.materialStyle === "cyber-titanium"
        ? "rgba(224, 242, 254, 0.14)"
        : p.materialStyle === "cryo-silicate"
          ? "rgba(153, 246, 228, 0.16)"
          : "rgba(254, 215, 170, 0.15)";
    ctx.fillRect(0, y, 256, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createGlowSpriteTexture(
  colorRgba: string,
): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, colorRgba);
  grad.addColorStop(0.45, colorRgba.replace(/[\d.]+\)$/, "0.28)"));
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export interface SatelliteSceneRuntime {
  definition: SolarisToolDefinition;
  phase: number;
  group: THREE.Group;
  mesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  selectionRing: THREE.Mesh;
  orbitLine: THREE.LineLoop;
}

export interface PlanetSceneRuntime {
  definition: SolarisCategoryDefinition;
  phase: number;
  orbitRoot: THREE.Group;
  orbitLine: THREE.LineLoop;
  orbitLineMaterial: THREE.LineBasicMaterial;
  positionAnchor: THREE.Group;
  axialRotationGroup: THREE.Group;
  planetMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  selectionHalo: THREE.Mesh;
  satelliteSystemGroup: THREE.Group;
  satellites: SatelliteSceneRuntime[];
}

export class SolarSystemScene {
  public readonly root = new THREE.Group();
  public readonly sunRoot = new THREE.Group();
  public readonly sunHitMesh: THREE.Mesh;
  public readonly planets = new Map<SolarisCategoryId, PlanetSceneRuntime>();
  public readonly hitTargets: THREE.Object3D[] = [];

  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly sunMesh: THREE.Mesh;

  constructor(data: SolarisCatalogSceneData) {
    this.root.name = "SolarSystemRoot";

    // Lighting
    const ambient = new THREE.AmbientLight(0xdbeafe, 0.72);
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.55);
    const sunLight = new THREE.PointLight(0xfef3c7, 3.2, 160, 0.45);
    sunLight.position.set(0, 0, 0);
    this.root.add(ambient, hemi, sunLight);

    // Sun Root (Overview anchor)
    this.sunRoot.name = "SunRoot";
    const sunGeom = new THREE.SphereGeometry(3.45, 40, 28);
    const sunTex = createSolarTexture();
    if (sunTex) this.disposables.push(sunTex);
    const sunMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.35,
      roughness: 0.35,
      metalness: 0.05,
      ...(sunTex ? { map: sunTex } : {}),
    });
    this.sunMesh = new THREE.Mesh(sunGeom, sunMat);
    this.sunMesh.name = "SunMesh";
    this.sunRoot.add(this.sunMesh);
    this.disposables.push(sunGeom, sunMat);

    const sunGlowTex = createGlowSpriteTexture("rgba(251, 191, 36, 0.95)");
    if (sunGlowTex) {
      this.disposables.push(sunGlowTex);
      const glowMat = new THREE.SpriteMaterial({
        map: sunGlowTex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(glowMat);
      const glow = new THREE.Sprite(glowMat);
      glow.scale.set(14.5, 14.5, 1);
      this.sunRoot.add(glow);
    }

    const sunHitGeom = new THREE.SphereGeometry(4.4, 16, 12);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.sunHitMesh = new THREE.Mesh(sunHitGeom, hitMat);
    this.sunHitMesh.userData = { kind: "sun", id: "sun" };
    this.sunRoot.add(this.sunHitMesh);
    this.disposables.push(sunHitGeom, hitMat);
    this.hitTargets.push(this.sunHitMesh);

    this.root.add(this.sunRoot);

    // Build Planets & Conditional Satellites
    for (const category of data.categories) {
      const catTools = data.tools.filter((t) => t.categoryId === category.id);
      if (catTools.length === 0) continue;
      this.buildPlanet(category, catTools, hitMat);
    }

    // Initialize positions
    this.update(0, { planetOrbit: 0, axialRotation: 0, satelliteOrbit: 0 });
  }

  private buildPlanet(
    category: SolarisCategoryDefinition,
    tools: SolarisToolDefinition[],
    sharedHitMat: THREE.MeshBasicMaterial,
  ): void {
    const orbitRoot = new THREE.Group();
    orbitRoot.name = `${category.id}PlanetOrbit`;

    // Orbit path
    const orbitPts = sampleOrbitPathPoints(category.orbitConfig, 128).map(
      (p) => new THREE.Vector3(p.x, p.y, p.z),
    );
    const orbitGeom = new THREE.BufferGeometry().setFromPoints(orbitPts);
    const orbitLineMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(category.planetPresentation.orbitColor),
      transparent: true,
      opacity: 0.28,
    });
    const orbitLine = new THREE.LineLoop(orbitGeom, orbitLineMaterial);
    orbitRoot.add(orbitLine);
    this.disposables.push(orbitGeom, orbitLineMaterial);

    // PlanetPositionAnchor (receives orbital translation ONLY)
    const positionAnchor = new THREE.Group();
    positionAnchor.name = `${category.id}PositionAnchor`;
    orbitRoot.add(positionAnchor);

    // AxialRotationGroup (receives axial tilt + axial spin)
    const axialRotationGroup = new THREE.Group();
    axialRotationGroup.name = `${category.id}AxialRotationGroup`;
    axialRotationGroup.rotation.z = category.rotationConfig.axialTilt;
    positionAnchor.add(axialRotationGroup);

    const pRadius = category.planetPresentation.radius;
    const planetGeom = new THREE.SphereGeometry(pRadius, 36, 26);
    const planetTex = createPlanetTexture(category);
    if (planetTex) this.disposables.push(planetTex);

    const planetMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(category.planetPresentation.primaryColor),
      roughness:
        category.planetPresentation.materialStyle === "cyber-titanium"
          ? 0.34
          : category.planetPresentation.materialStyle === "cryo-silicate"
            ? 0.44
            : 0.68,
      metalness:
        category.planetPresentation.materialStyle === "cyber-titanium"
          ? 0.42
          : category.planetPresentation.materialStyle === "cryo-silicate"
            ? 0.28
            : 0.12,
      emissive: new THREE.Color(category.planetPresentation.primaryColor),
      emissiveIntensity: 0.14,
      ...(planetTex ? { map: planetTex } : {}),
    });
    const planetMesh = new THREE.Mesh(planetGeom, planetMat);
    planetMesh.name = `${category.id}PlanetMesh`;
    axialRotationGroup.add(planetMesh);
    this.disposables.push(planetGeom, planetMat);

    // Atmosphere shell
    const atmoGeom = new THREE.SphereGeometry(pRadius * 1.12, 28, 20);
    const atmoMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(category.planetPresentation.atmosphereColor),
      transparent: true,
      opacity: 0.14,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
    axialRotationGroup.add(atmoMesh);
    this.disposables.push(atmoGeom, atmoMat);

    // Optional Planetary Rings
    if (category.planetPresentation.hasRings) {
      const ringGeom = new THREE.RingGeometry(
        pRadius * 1.38,
        pRadius * 1.92,
        64,
      );
      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(
          category.planetPresentation.ringColor || category.accentColor,
        ),
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeom, ringMat);
      ringMesh.rotation.x = Math.PI / 2 - 0.18;
      axialRotationGroup.add(ringMesh);
      this.disposables.push(ringGeom, ringMat);
    }

    // Selection Halo (sibling of AxialRotationGroup so halo stays stable)
    const haloGeom = new THREE.RingGeometry(pRadius * 1.28, pRadius * 1.4, 48);
    const haloMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(category.accentColor),
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selectionHalo = new THREE.Mesh(haloGeom, haloMat);
    selectionHalo.rotation.x = Math.PI / 2;
    positionAnchor.add(selectionHalo);
    this.disposables.push(haloGeom, haloMat);

    // Enlarged Hit Target for forgiving pointer picking
    const hitGeom = new THREE.SphereGeometry(pRadius * 1.55, 16, 12);
    const hitMesh = new THREE.Mesh(hitGeom, sharedHitMat);
    hitMesh.userData = {
      kind: "planet",
      id: category.id,
      categoryId: category.id,
    };
    positionAnchor.add(hitMesh);
    this.disposables.push(hitGeom);
    this.hitTargets.push(hitMesh);

    // SatelliteOrbitSystem (sibling of AxialRotationGroup — NEVER inherits planet spin!)
    const satelliteSystemGroup = new THREE.Group();
    satelliteSystemGroup.name = `${category.id}SatelliteOrbitSystem`;
    satelliteSystemGroup.visible = false; // Hidden in Solar Overview
    positionAnchor.add(satelliteSystemGroup);

    const satellites: SatelliteSceneRuntime[] = [];
    for (const tool of tools) {
      const sat = this.buildSatellite(tool, satelliteSystemGroup, sharedHitMat);
      satellites.push(sat);
    }

    this.root.add(orbitRoot);
    this.planets.set(category.id, {
      definition: category,
      phase: category.orbitConfig.initialPhase,
      orbitRoot,
      orbitLine,
      orbitLineMaterial,
      positionAnchor,
      axialRotationGroup,
      planetMesh,
      hitMesh,
      selectionHalo,
      satelliteSystemGroup,
      satellites,
    });
  }

  private buildSatellite(
    tool: SolarisToolDefinition,
    parentGroup: THREE.Group,
    sharedHitMat: THREE.MeshBasicMaterial,
  ): SatelliteSceneRuntime {
    const satOrbit = tool.satelliteOrbit;
    const satPts = sampleSatelliteOrbitPoints(satOrbit, 72).map(
      (p) => new THREE.Vector3(p.x, p.y, p.z),
    );
    const satOrbitGeom = new THREE.BufferGeometry().setFromPoints(satPts);
    const satOrbitMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(satOrbit.colorHex),
      transparent: true,
      opacity: 0.34,
    });
    const orbitLine = new THREE.LineLoop(satOrbitGeom, satOrbitMat);
    parentGroup.add(orbitLine);
    this.disposables.push(satOrbitGeom, satOrbitMat);

    const satGroup = new THREE.Group();
    satGroup.name = `Satellite_${tool.id}`;
    const initPos = computeSatelliteOrbitPosition(
      satOrbit,
      satOrbit.initialPhase,
    );
    satGroup.position.set(initPos.x, initPos.y, initPos.z);

    const geom = new THREE.SphereGeometry(satOrbit.radius, 20, 16);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(satOrbit.colorHex),
      emissive: new THREE.Color(satOrbit.colorHex),
      emissiveIntensity: 0.38,
      roughness: 0.28,
      metalness: 0.45,
    });
    const mesh = new THREE.Mesh(geom, mat);
    satGroup.add(mesh);
    this.disposables.push(geom, mat);

    // Selection indicator ring around satellite
    const selGeom = new THREE.RingGeometry(
      satOrbit.radius * 1.45,
      satOrbit.radius * 1.75,
      32,
    );
    const selMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const selectionRing = new THREE.Mesh(selGeom, selMat);
    selectionRing.rotation.x = Math.PI / 2;
    satGroup.add(selectionRing);
    this.disposables.push(selGeom, selMat);

    // Enlarged hit target (> 2x visible mesh) for reliable clicking while orbiting
    const hitGeom = new THREE.SphereGeometry(satOrbit.radius * 2.4, 12, 10);
    const hitMesh = new THREE.Mesh(hitGeom, sharedHitMat);
    hitMesh.userData = {
      kind: "tool",
      id: tool.id,
      categoryId: tool.categoryId,
    };
    satGroup.add(hitMesh);
    this.disposables.push(hitGeom);
    this.hitTargets.push(hitMesh);

    parentGroup.add(satGroup);
    return {
      definition: tool,
      phase: satOrbit.initialPhase,
      group: satGroup,
      mesh,
      hitMesh,
      selectionRing,
      orbitLine,
    };
  }

  public setFocusState(params: {
    selectedCategoryId: SolarisCategoryId | null;
    selectedToolId: string | null;
    hoveredKind: "sun" | "planet" | "tool" | null;
    hoveredId: string | null;
  }): void {
    const { selectedCategoryId, selectedToolId, hoveredKind, hoveredId } =
      params;

    for (const [catId, planet] of this.planets.entries()) {
      const isSelected = selectedCategoryId === catId;
      const isHovered = hoveredKind === "planet" && hoveredId === catId;
      const isDimmed = selectedCategoryId !== null && !isSelected;

      // Satellites are strictly hidden in Overview and for unselected categories
      planet.satelliteSystemGroup.visible = isSelected;
      for (const sat of planet.satellites) {
        sat.hitMesh.visible = isSelected;
      }

      planet.orbitLineMaterial.opacity = isSelected
        ? 0.65
        : isHovered
          ? 0.48
          : isDimmed
            ? 0.14
            : 0.28;

      const haloMat = planet.selectionHalo.material as THREE.MeshBasicMaterial;
      haloMat.opacity = isSelected ? 0.62 : isHovered ? 0.35 : 0;

      for (const sat of planet.satellites) {
        const satSelected = selectedToolId === sat.definition.id;
        const satHovered =
          hoveredKind === "tool" && hoveredId === sat.definition.id;
        const ringMat = sat.selectionRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = satSelected ? 0.92 : satHovered ? 0.55 : 0;
        sat.group.scale.setScalar(satSelected ? 1.25 : satHovered ? 1.14 : 1);
      }
    }
  }

  public update(dt: number, multipliers: SolarisMotionMultipliers): void {
    this.sunMesh.rotation.y += 0.08 * multipliers.axialRotation * dt;

    for (const planet of this.planets.values()) {
      // 1. Planetary orbital revolution
      planet.phase = advancePhase(
        planet.phase,
        planet.definition.orbitConfig.orbitalSpeed,
        multipliers.planetOrbit,
        dt,
      );
      const pos = computeEllipticalOrbitPosition(
        planet.definition.orbitConfig,
        planet.phase,
      );
      planet.positionAnchor.position.set(pos.x, pos.y, pos.z);

      // 2. Independent axial self-rotation
      const rot = planet.definition.rotationConfig;
      planet.axialRotationGroup.rotation.y +=
        rot.rotationSpeed *
        rot.rotationDirection *
        multipliers.axialRotation *
        dt;

      // 3. Satellites (only advance visibly if focused or smoothly retain phase)
      if (planet.satelliteSystemGroup.visible) {
        for (const sat of planet.satellites) {
          sat.phase = advancePhase(
            sat.phase,
            sat.definition.satelliteOrbit.orbitalSpeed,
            multipliers.satelliteOrbit,
            dt,
          );
          const spos = computeSatelliteOrbitPosition(
            sat.definition.satelliteOrbit,
            sat.phase,
          );
          sat.group.position.set(spos.x, spos.y, spos.z);
          sat.mesh.rotation.y += 0.9 * multipliers.satelliteOrbit * dt;
        }
      }
    }
  }

  public getPlanetWorldPosition(
    categoryId: SolarisCategoryId,
    out = new THREE.Vector3(),
  ): THREE.Vector3 | null {
    const planet = this.planets.get(categoryId);
    if (!planet) return null;
    planet.positionAnchor.getWorldPosition(out);
    return out;
  }

  public getToolWorldPosition(
    toolId: string,
    out = new THREE.Vector3(),
  ): THREE.Vector3 | null {
    for (const planet of this.planets.values()) {
      const sat = planet.satellites.find((s) => s.definition.id === toolId);
      if (sat) {
        sat.group.getWorldPosition(out);
        return out;
      }
    }
    return null;
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.hitTargets.length = 0;
    this.planets.clear();
  }
}
