import * as THREE from "three";
import { createSeededRng } from "../catalog/galaxy-layouts.js";
import type { GalaxyQualityLevel } from "./galaxy-types.js";

const LOCAL_STARS_VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aTwinklePhase;
  attribute float aTwinkleAmp;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFadeFactor;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(80.0, -mvPosition.z);
    float twinkle = 1.0 + sin(uTime * 1.35 + aTwinklePhase) * aTwinkleAmp;
    gl_PointSize = clamp(aSize * uPixelRatio * (680.0 / dist), 1.1, 18.0);
    vColor = aColor;
    vAlpha = clamp(aAlpha * twinkle * uFadeFactor, 0.0, 1.0);
  }
`;

const LOCAL_STARS_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    float core = exp(-d * d * 4.2);
    float halo = pow(max(0.0, 1.0 - d), 2.2) * 0.45;
    float alpha = (core + halo) * vAlpha;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

const LOCAL_WISP_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    float soft = pow(max(0.0, 1.0 - d), 2.6);
    gl_FragColor = vec4(vColor, soft * vAlpha);
  }
`;

const QUALITY_SCALE: Record<GalaxyQualityLevel, number> = {
  performance: 0.6,
  balanced: 1.0,
  cinematic: 1.35,
};

/**
 * Dedicated Local Deep Space Environment shown strictly when isolated at a Star System.
 * Never reuses Andromeda spiral coordinates or renders a nearby Galactic Core:
 * - Far Stars: dense dim cosmic sphere (r = 1600..3600)
 * - Mid Stars: spectral variety + subtle gentle twinkle (r = 650..1600)
 * - Near Stars: sparse 3D parallax foreground stars kept well outside system boundaries (r = 220..650)
 * - Faint Deep Wisps: subtle distant dust veil (no glare competing with the Central Star)
 */
export class LocalDeepSpace {
  public readonly group = new THREE.Group();
  private qualityLevel: GalaxyQualityLevel;
  private fadeFactor = 0;
  private pixelRatio = 1;
  private totalPoints = 0;
  private readonly seed: number;
  private readonly uniforms: Array<{
    uTime: { value: number };
    uPixelRatio: { value: number };
    uFadeFactor: { value: number };
  }> = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor(
    qualityLevel: GalaxyQualityLevel = "balanced",
    seed = 0x51a7e12d,
  ) {
    this.group.name = "LocalDeepSpaceRoot";
    this.group.visible = false;
    this.qualityLevel = qualityLevel;
    this.seed = seed;
    this.pixelRatio = Math.min(
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
      2,
    );
    this.buildLayers();
  }

  public getPointCount(): number {
    return this.totalPoints;
  }

  public setPixelRatio(dpr: number): void {
    this.pixelRatio = dpr;
    for (const u of this.uniforms) {
      u.uPixelRatio.value = dpr;
    }
  }

  public setQualityLevel(level: GalaxyQualityLevel): void {
    if (this.qualityLevel === level) return;
    this.qualityLevel = level;
    this.clearLayers();
    this.buildLayers();
    this.setFadeFactor(this.fadeFactor);
  }

  public setFadeFactor(alpha: number): void {
    this.fadeFactor = Math.max(0, Math.min(1, alpha));
    for (const u of this.uniforms) {
      u.uFadeFactor.value = this.fadeFactor;
    }
    this.group.visible = this.fadeFactor > 0.005;
  }

  public update(timeSeconds: number): void {
    for (const u of this.uniforms) {
      u.uTime.value = timeSeconds;
    }
  }

  private buildLayers(): void {
    const scale = QUALITY_SCALE[this.qualityLevel];
    const rng = createSeededRng(this.seed);
    this.totalPoints = 0;

    // 1. Far Stars: large count, tiny angular size, low luminance for deep void feel
    this.addStarLayer({
      name: "LocalFarStars",
      count: Math.round(4600 * scale),
      minR: 1650,
      maxR: 3650,
      minSize: 1.4,
      maxSize: 2.8,
      minAlpha: 0.16,
      maxAlpha: 0.42,
      twinkleAmp: 0.04,
      palette: ["#cbd5e1", "#bae6fd", "#e2e8f0", "#fef3c7"],
      rng,
    });

    // 2. Mid Stars: chromatic depth + subtle scintillation
    this.addStarLayer({
      name: "LocalMidStars",
      count: Math.round(1800 * scale),
      minR: 680,
      maxR: 1650,
      minSize: 2.0,
      maxSize: 4.1,
      minAlpha: 0.24,
      maxAlpha: 0.58,
      twinkleAmp: 0.11,
      palette: ["#f8fafc", "#93c5fd", "#fde68a", "#c7d2fe", "#fed7aa"],
      rng,
    });

    // 3. Near Stars: sparse 3D parallax anchor stars outside any System Boundary (r >= 230)
    this.addStarLayer({
      name: "LocalNearStars",
      count: Math.round(320 * scale),
      minR: 230,
      maxR: 680,
      minSize: 2.6,
      maxSize: 5.2,
      minAlpha: 0.34,
      maxAlpha: 0.72,
      twinkleAmp: 0.08,
      palette: ["#ffffff", "#bae6fd", "#fef9c3", "#ddd6fe"],
      rng,
    });

    // 4. Distant Faint Deep-Space Nebula Wisps (cool slate/indigo, never bright or orange)
    this.addWispLayer({
      name: "LocalDeepWisps",
      count: Math.round(420 * scale),
      minR: 1250,
      maxR: 2700,
      rng,
    });
  }

  private addStarLayer(cfg: {
    name: string;
    count: number;
    minR: number;
    maxR: number;
    minSize: number;
    maxSize: number;
    minAlpha: number;
    maxAlpha: number;
    twinkleAmp: number;
    palette: string[];
    rng: () => number;
  }): void {
    const { rng, count } = cfg;
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const phases = new Float32Array(count);
    const twinkleAmps = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    const paletteCols = cfg.palette.map((hex) => new THREE.Color(hex));

    for (let i = 0; i < count; i++) {
      const u = rng();
      const v = rng();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = cfg.minR + Math.pow(rng(), 0.9) * (cfg.maxR - cfg.minR);

      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      sizes[i] = cfg.minSize + rng() * (cfg.maxSize - cfg.minSize);
      alphas[i] = cfg.minAlpha + rng() * (cfg.maxAlpha - cfg.minAlpha);
      phases[i] = rng() * Math.PI * 2;
      twinkleAmps[i] = rng() * cfg.twinkleAmp;

      const c = paletteCols[Math.floor(rng() * paletteCols.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    geom.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
    geom.setAttribute("aTwinklePhase", new THREE.BufferAttribute(phases, 1));
    geom.setAttribute("aTwinkleAmp", new THREE.BufferAttribute(twinkleAmps, 1));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();

    const uniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: this.pixelRatio },
      uFadeFactor: { value: this.fadeFactor },
    };
    this.uniforms.push(uniforms);

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: LOCAL_STARS_VERTEX_SHADER,
      fragmentShader: LOCAL_STARS_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const pts = new THREE.Points(geom, mat);
    pts.name = cfg.name;
    pts.frustumCulled = false;
    this.group.add(pts);
    this.disposables.push(geom, mat);
    this.totalPoints += count;
  }

  private addWispLayer(cfg: {
    name: string;
    count: number;
    minR: number;
    maxR: number;
    rng: () => number;
  }): void {
    const { rng, count } = cfg;
    const positions = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const phases = new Float32Array(count);
    const twinkleAmps = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    const wispCols = [
      new THREE.Color("#0f172a"),
      new THREE.Color("#1e293b"),
      new THREE.Color("#1e1b4b"),
      new THREE.Color("#172554"),
    ];

    for (let i = 0; i < count; i++) {
      const u = rng();
      const v = rng();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = cfg.minR + rng() * (cfg.maxR - cfg.minR);

      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) * 0.72;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      sizes[i] = 36 + rng() * 58;
      alphas[i] = 0.03 + rng() * 0.05;
      phases[i] = rng() * Math.PI * 2;
      twinkleAmps[i] = 0;

      const c = wispCols[Math.floor(rng() * wispCols.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    geom.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
    geom.setAttribute("aTwinklePhase", new THREE.BufferAttribute(phases, 1));
    geom.setAttribute("aTwinkleAmp", new THREE.BufferAttribute(twinkleAmps, 1));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();

    const uniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: this.pixelRatio },
      uFadeFactor: { value: this.fadeFactor },
    };
    this.uniforms.push(uniforms);

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: LOCAL_STARS_VERTEX_SHADER,
      fragmentShader: LOCAL_WISP_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const pts = new THREE.Points(geom, mat);
    pts.name = cfg.name;
    pts.frustumCulled = false;
    this.group.add(pts);
    this.disposables.push(geom, mat);
    this.totalPoints += count;
  }

  private clearLayers(): void {
    this.group.clear();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.uniforms.length = 0;
    this.totalPoints = 0;
  }

  public dispose(): void {
    this.clearLayers();
  }
}
