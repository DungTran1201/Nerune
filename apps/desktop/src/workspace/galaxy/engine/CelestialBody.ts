import * as THREE from "three";
import type { PlanetMaterialStyle } from "../domain/celestial-body-model.js";

function canUseCanvas2D(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

function createStarSurfaceTexture(
  hexColor: string,
): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const base = new THREE.Color(hexColor);
  const bright = base.clone().lerp(new THREE.Color("#ffffff"), 0.45);
  const dark = base.clone().multiplyScalar(0.55);

  const grad = ctx.createLinearGradient(0, 0, 256, 128);
  grad.addColorStop(0, `#${bright.getHexString()}`);
  grad.addColorStop(0.5, `#${base.getHexString()}`);
  grad.addColorStop(1, `#${dark.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  for (let i = 0; i < 110; i++) {
    const x = (i * 53) % 256;
    const y = (i * 31) % 128;
    const r = 3 + (i % 8);
    ctx.fillStyle =
      i % 2 === 0 ? "rgba(255, 255, 255, 0.2)" : "rgba(15, 23, 42, 0.14)";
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

function createPlanetSurfaceTexture(
  primaryHex: string,
  secondaryHex: string,
  atmosphereHex: string,
  style: PlanetMaterialStyle,
): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, secondaryHex);
  grad.addColorStop(0.28, primaryHex);
  grad.addColorStop(0.5, atmosphereHex);
  grad.addColorStop(0.72, primaryHex);
  grad.addColorStop(1, secondaryHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  const bandAlpha =
    style === "cyber-titanium"
      ? "rgba(224, 242, 254, 0.16)"
      : style === "obsidian-relay"
        ? "rgba(148, 163, 184, 0.14)"
        : "rgba(255, 255, 255, 0.11)";

  for (let y = 10; y < 128; y += 14) {
    ctx.fillStyle = bandAlpha;
    ctx.fillRect(0, y, 256, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createGlowSpriteTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 3, 64, 64, 64);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.25, "rgba(255, 255, 255, 0.68)");
  grad.addColorStop(0.58, "rgba(255, 255, 255, 0.18)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared immutable unit geometries and pooled textures reused across all 10+ Star Systems
 * to keep geometry count and GPU allocations minimal.
 */
export class SharedCelestialResources {
  public readonly unitStarSphere = new THREE.SphereGeometry(1, 32, 24);
  public readonly unitPlanetSphere = new THREE.SphereGeometry(1, 28, 20);
  public readonly unitSatelliteSphere = new THREE.SphereGeometry(1, 16, 12);
  public readonly unitHitSphere = new THREE.SphereGeometry(1, 12, 10);
  public readonly unitRingGeometry = new THREE.RingGeometry(1.36, 1.88, 56);
  public readonly unitHaloRingGeometry = new THREE.RingGeometry(1.24, 1.38, 40);
  public readonly skillAsteroidGeometry = new THREE.IcosahedronGeometry(1, 0);
  public readonly ruleAsteroidGeometry = new THREE.OctahedronGeometry(1, 0);
  public readonly invisibleHitMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });

  public readonly glowTexture: THREE.CanvasTexture | null;
  private readonly textureCache = new Map<string, THREE.CanvasTexture>();

  constructor() {
    this.glowTexture = createGlowSpriteTexture();
  }

  public getStarTexture(colorHex: string): THREE.CanvasTexture | null {
    const key = `star:${colorHex}`;
    if (this.textureCache.has(key)) return this.textureCache.get(key)!;
    const tex = createStarSurfaceTexture(colorHex);
    if (tex) this.textureCache.set(key, tex);
    return tex;
  }

  public getPlanetTexture(
    primary: string,
    secondary: string,
    atmosphere: string,
    style: PlanetMaterialStyle,
  ): THREE.CanvasTexture | null {
    const key = `planet:${primary}:${secondary}:${atmosphere}:${style}`;
    if (this.textureCache.has(key)) return this.textureCache.get(key)!;
    const tex = createPlanetSurfaceTexture(
      primary,
      secondary,
      atmosphere,
      style,
    );
    if (tex) this.textureCache.set(key, tex);
    return tex;
  }

  public dispose(): void {
    this.unitStarSphere.dispose();
    this.unitPlanetSphere.dispose();
    this.unitSatelliteSphere.dispose();
    this.unitHitSphere.dispose();
    this.unitRingGeometry.dispose();
    this.unitHaloRingGeometry.dispose();
    this.skillAsteroidGeometry.dispose();
    this.ruleAsteroidGeometry.dispose();
    this.invisibleHitMaterial.dispose();
    this.glowTexture?.dispose();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}
