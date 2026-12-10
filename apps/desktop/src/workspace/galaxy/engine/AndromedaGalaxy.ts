import * as THREE from "three";
import {
  ANDROMEDA_ARM_COUNT,
  ANDROMEDA_CORE_SOFTENING,
  ANDROMEDA_GALAXY_BOUNDS,
  ANDROMEDA_SPIRAL_B,
  ANDROMEDA_SPIRAL_R0,
  ANDROMEDA_VMAX,
  computeLogarithmicSpiralAngleForRadius,
  createSeededRng,
} from "../catalog/galaxy-layouts.js";
import type {
  GalaxyDensityProfile,
  GalaxyQualityLevel,
} from "./galaxy-types.js";

export const GALAXY_QUALITY_PROFILES: Record<
  GalaxyQualityLevel,
  GalaxyDensityProfile
> = {
  performance: {
    coreDensity: 0.55,
    innerDiskDensity: 0.55,
    spiralArmDensity: 0.52,
    interArmDensity: 0.55,
    haloDensity: 0.55,
    clusterCount: 36,
    dustLaneIntensity: 0.65,
    nebulaIntensity: 0.6,
  },
  balanced: {
    coreDensity: 1.0,
    innerDiskDensity: 1.0,
    spiralArmDensity: 1.0,
    interArmDensity: 1.0,
    haloDensity: 1.0,
    clusterCount: 64,
    dustLaneIntensity: 1.0,
    nebulaIntensity: 1.0,
  },
  cinematic: {
    coreDensity: 1.4,
    innerDiskDensity: 1.4,
    spiralArmDensity: 1.4,
    interArmDensity: 1.35,
    haloDensity: 1.35,
    clusterCount: 88,
    dustLaneIntensity: 1.25,
    nebulaIntensity: 1.2,
  },
};

function canUseCanvas2D(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

function createRadialGlowTexture(
  stops: Array<[number, string]>,
): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Smooth Gaussian approx in [-1, 1] using Irwin-Hall sum of 3 uniforms */
function gaussianSigned(rng: () => number): number {
  return (rng() + rng() + rng() - 1.5) * 0.67;
}

const GALAXY_POINTS_VERTEX_SHADER = /* glsl */ `
  attribute float aRadius;
  attribute float aBaseAngle;
  attribute float aHeight;
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uVmax;
  uniform float uCoreSoftening;
  uniform float uPatternFactor;
  uniform float uPixelRatio;
  uniform float uFadeFactor;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    float omega = uVmax / sqrt(aRadius * aRadius + uCoreSoftening * uCoreSoftening);
    float angle = aBaseAngle + omega * uPatternFactor * uTime;
    vec3 animatedPos = vec3(
      aRadius * cos(angle),
      aHeight,
      aRadius * sin(angle)
    );

    vec4 mvPosition = modelViewMatrix * vec4(animatedPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float dist = max(14.0, -mvPosition.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (860.0 / dist), 1.0, 58.0);
    vColor = aColor;
    vAlpha = aAlpha * uFadeFactor;
    vSeed = fract(aBaseAngle * 3.17 + aRadius * 0.071);
  }
`;

const GALAXY_POINTS_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    float core = exp(-d * d * 4.4);
    float halo = pow(max(0.0, 1.0 - d), 2.2) * 0.42;
    float intensity = clamp(core + halo, 0.0, 1.0);
    gl_FragColor = vec4(vColor, vAlpha * intensity);
  }
`;

const CONTINUUM_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float angle = vSeed * 6.283185;
    float c = cos(angle);
    float s = sin(angle);
    vec2 rotUv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
    // Elongated ellipsoidal starlight patch strictly inscribed inside gl_PointCoord square (min scale >= 1.08)
    float d = length(vec2(rotUv.x * 1.12, rotUv.y * 1.85)) * 2.0;
    if (d > 1.0) discard;

    float soft = exp(-d * d * 2.4) * pow(max(0.0, 1.0 - d), 1.3);
    gl_FragColor = vec4(vColor, vAlpha * soft);
  }
`;

const NEBULA_ASYMMETRIC_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float angle = vSeed * 6.283185;
    float c = cos(angle);
    float s = sin(angle);
    vec2 rotUv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
    vec2 warped = vec2(rotUv.x * 1.12, rotUv.y * 1.75);
    float d = length(warped) * 2.0;
    if (d > 1.0) discard;

    float lobe = 0.78 + 0.22 * sin(rotUv.x * 9.0 + vSeed * 12.0) * cos(rotUv.y * 8.0);
    float falloff = pow(max(0.0, 1.0 - d), 2.35) * lobe;
    gl_FragColor = vec4(vColor, vAlpha * falloff);
  }
`;

const DUST_POINTS_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float angle = vSeed * 6.283185;
    float c = cos(angle);
    float s = sin(angle);
    vec2 rotUv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
    float d = length(vec2(rotUv.x * 1.1, rotUv.y * 1.72)) * 2.0;
    if (d > 1.0) discard;

    float falloff = pow(max(0.0, 1.0 - d), 2.05);
    gl_FragColor = vec4(vColor, vAlpha * falloff);
  }
`;

const CORE_BULGE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalDir = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CORE_BULGE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uFadeFactor;
  varying vec3 vNormalDir;
  varying vec3 vViewDir;

  void main() {
    float ndotv = max(0.0, dot(normalize(vNormalDir), normalize(vViewDir)));
    float centerGlow = pow(ndotv, 3.1);
    vec3 innerCol = vec3(1.0, 0.95, 0.84);
    vec3 midCol = vec3(0.96, 0.80, 0.54);
    vec3 outerCol = vec3(0.45, 0.44, 0.72);
    vec3 col = mix(outerCol, mix(midCol, innerCol, centerGlow), pow(ndotv, 1.45));
    float alpha = centerGlow * 0.28 * uFadeFactor;
    gl_FragColor = vec4(col, alpha);
  }
`;

interface StellarCloudPatch {
  r: number;
  angle: number;
  spreadR: number;
  spreadTheta: number;
  heightSpread: number;
  isYoung: boolean;
}

/**
 * Astronomical M31-inspired Spiral Galaxy Renderer:
 * - Dense smooth Exponential Stellar Disk modulated by logarithmic density waves (zero artificial bead hotspots)
 * - Soft unresolved starlight continuum tracing spiral bands for true "Milky Way / Andromeda" luminosity
 * - Feathered secondary arm fragments & broad dispersed OB/star-cloud associations
 * - Rich interior dust rifts & delicate asymmetric nebulae
 * - Balanced additive exposure + quality presets (`performance` / `balanced` / `cinematic`)
 */
export class AndromedaGalaxy {
  public readonly group = new THREE.Group();
  public readonly coreGroup = new THREE.Group();
  public readonly spiralArmsGroup = new THREE.Group();
  public readonly dustGroup = new THREE.Group();
  public readonly nebulaGroup = new THREE.Group();
  public readonly haloGroup = new THREE.Group();
  public readonly deepSpaceGroup = new THREE.Group();

  private readonly shaderUniforms: Array<{
    uTime: { value: number };
    uPixelRatio: { value: number };
    uFadeFactor: { value: number };
  }> = [];
  private readonly fadeMaterials: Array<{
    material: { opacity: number };
    baseOpacity: number;
  }> = [];
  private readonly coreFadeUniform = { value: 1 };
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly baseSeed: number;
  private qualityLevel: GalaxyQualityLevel;
  private densityProfile: GalaxyDensityProfile;
  private fadeFactor = 1;
  private pixelRatio = 1;
  private lastSimulationTime = 0;
  private totalPoints = 0;

  constructor(
    seed = 3102026,
    qualityLevel: GalaxyQualityLevel = "balanced",
    customProfile?: Partial<GalaxyDensityProfile>,
  ) {
    this.group.name = "AndromedaGalaxyRoot";
    this.coreGroup.name = "GalacticCore";
    this.spiralArmsGroup.name = "SpiralArms";
    this.dustGroup.name = "DustLanes";
    this.nebulaGroup.name = "NebulaClouds";
    this.haloGroup.name = "GalacticHalo";
    this.deepSpaceGroup.name = "DeepSpaceStarfield";

    this.baseSeed = seed;
    this.qualityLevel = qualityLevel;
    this.densityProfile = {
      ...GALAXY_QUALITY_PROFILES[qualityLevel],
      ...customProfile,
    };
    this.pixelRatio = Math.min(
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
      2,
    );

    this.group.add(
      this.deepSpaceGroup,
      this.haloGroup,
      this.nebulaGroup,
      this.dustGroup,
      this.spiralArmsGroup,
      this.coreGroup,
    );

    this.buildAllLayers();
  }

  public getPointCount(): number {
    return this.totalPoints;
  }

  public getQualityLevel(): GalaxyQualityLevel {
    return this.qualityLevel;
  }

  public getDensityProfile(): GalaxyDensityProfile {
    return { ...this.densityProfile };
  }

  public setQualityLevel(level: GalaxyQualityLevel): void {
    if (this.qualityLevel === level) return;
    this.qualityLevel = level;
    this.densityProfile = { ...GALAXY_QUALITY_PROFILES[level] };
    this.clearAllLayers();
    this.buildAllLayers();
    this.setFadeFactor(this.fadeFactor);
    this.update(this.lastSimulationTime);
  }

  public setPixelRatio(dpr: number): void {
    this.pixelRatio = dpr;
    for (const u of this.shaderUniforms) {
      u.uPixelRatio.value = dpr;
    }
  }

  public setFadeFactor(alpha: number): void {
    this.fadeFactor = Math.max(0, Math.min(1, alpha));
    this.coreFadeUniform.value = this.fadeFactor;
    for (const u of this.shaderUniforms) {
      u.uFadeFactor.value = this.fadeFactor;
    }
    for (const item of this.fadeMaterials) {
      item.material.opacity = item.baseOpacity * this.fadeFactor;
    }
    this.group.visible = this.fadeFactor > 0.005;
  }

  public getFadeFactor(): number {
    return this.fadeFactor;
  }

  public setSpiralArmsVisible(visible: boolean): void {
    this.spiralArmsGroup.visible = visible;
    this.dustGroup.visible = visible;
  }

  public setNebulaVisible(visible: boolean): void {
    this.nebulaGroup.visible = visible;
  }

  public setStarfieldVisible(visible: boolean): void {
    this.deepSpaceGroup.visible = visible;
    this.haloGroup.visible = visible;
  }

  public update(simulationTimeSeconds: number): void {
    this.lastSimulationTime = simulationTimeSeconds;
    for (const u of this.shaderUniforms) {
      u.uTime.value = simulationTimeSeconds;
    }
  }

  private buildAllLayers(): void {
    this.totalPoints = 0;
    const rng = createSeededRng(this.baseSeed);
    const clouds = this.generateDiffuseStarClouds(rng);

    this.buildGalacticCore(rng);
    this.buildStarlightContinuum(rng);
    this.buildSpiralArmsAndDisk(rng, clouds);
    this.buildInterArmStars(rng);
    this.buildDustLanes(rng);
    this.buildNebulaClouds(rng, clouds);
    this.buildGalacticHalo(rng);
    this.buildDeepSpace(rng);
  }

  /**
   * Broad organic stellar clouds (wide spreads `48..145`) so cluster regions look like
   * hazy, natural star-forming clouds rather than artificial bright white pearls.
   */
  private generateDiffuseStarClouds(rng: () => number): StellarCloudPatch[] {
    const maxTheta = computeLogarithmicSpiralAngleForRadius(
      ANDROMEDA_GALAXY_BOUNDS.diskRadius,
    );
    const patches: StellarCloudPatch[] = [];
    const total = this.densityProfile.clusterCount;

    for (let c = 0; c < total; c++) {
      const armIndex = c % ANDROMEDA_ARM_COUNT;
      const armOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
      // Pseudo-random non-linear theta avoids equidistant beads along the arm
      const uTheta = rng();
      const theta = 1.05 + Math.pow(uTheta, 0.85) * (maxTheta - 1.05);
      const baseR = ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);
      const r = Math.min(
        ANDROMEDA_GALAXY_BOUNDS.diskRadius * 1.04,
        baseR + (rng() - 0.5) * (85 + baseR * 0.14),
      );

      // Broad, soft, tangentially stretched clouds — never tiny pinholes
      const spreadR = 46 + r * 0.068 + rng() * 34;
      const tangentLength = spreadR * (1.85 + rng() * 1.15);
      const spreadTheta = tangentLength / Math.max(200, r);

      patches.push({
        r,
        angle: armOffset + theta + (rng() - 0.5) * 0.42,
        spreadR,
        spreadTheta,
        heightSpread: 16 + Math.min(34, r * 0.025),
        isYoung: c % 3 === 0,
      });
    }

    return patches;
  }

  private createAnimatedPointsMaterial(params: {
    patternFactor: number;
    blending: THREE.Blending;
    fragmentKind?: "star" | "continuum" | "dust" | "nebula";
  }): THREE.ShaderMaterial {
    const uniforms = {
      uTime: { value: this.lastSimulationTime },
      uVmax: { value: ANDROMEDA_VMAX },
      uCoreSoftening: { value: ANDROMEDA_CORE_SOFTENING },
      uPatternFactor: { value: params.patternFactor },
      uPixelRatio: { value: this.pixelRatio },
      uFadeFactor: { value: this.fadeFactor },
    };
    this.shaderUniforms.push(uniforms);

    const frag =
      params.fragmentKind === "continuum"
        ? CONTINUUM_FRAGMENT_SHADER
        : params.fragmentKind === "dust"
          ? DUST_POINTS_FRAGMENT_SHADER
          : params.fragmentKind === "nebula"
            ? NEBULA_ASYMMETRIC_FRAGMENT_SHADER
            : GALAXY_POINTS_FRAGMENT_SHADER;

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: GALAXY_POINTS_VERTEX_SHADER,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      blending: params.blending,
    });
    this.disposables.push(mat);
    return mat;
  }

  private createPointsFromBuffer(
    count: number,
    radii: Float32Array,
    angles: Float32Array,
    heights: Float32Array,
    sizes: Float32Array,
    alphas: Float32Array,
    colors: Float32Array,
    material: THREE.ShaderMaterial,
    name: string,
  ): THREE.Points {
    const geom = new THREE.BufferGeometry();
    const dummyPos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = radii[i]!;
      const a = angles[i]!;
      dummyPos[i * 3] = r * Math.cos(a);
      dummyPos[i * 3 + 1] = heights[i]!;
      dummyPos[i * 3 + 2] = r * Math.sin(a);
    }

    geom.setAttribute("position", new THREE.BufferAttribute(dummyPos, 3));
    geom.setAttribute("aRadius", new THREE.BufferAttribute(radii, 1));
    geom.setAttribute("aBaseAngle", new THREE.BufferAttribute(angles, 1));
    geom.setAttribute("aHeight", new THREE.BufferAttribute(heights, 1));
    geom.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    geom.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.computeBoundingSphere();

    const pts = new THREE.Points(geom, material);
    pts.name = name;
    pts.frustumCulled = false;
    this.disposables.push(geom);
    this.totalPoints += count;
    return pts;
  }

  private buildGalacticCore(rng: () => number): void {
    // 1. Volumetric Ellipsoidal Bulge Shader
    const bulgeGeom = new THREE.SphereGeometry(1, 36, 24);
    const bulgeMat = new THREE.ShaderMaterial({
      uniforms: { uFadeFactor: this.coreFadeUniform },
      vertexShader: CORE_BULGE_VERTEX_SHADER,
      fragmentShader: CORE_BULGE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bulgeMesh = new THREE.Mesh(bulgeGeom, bulgeMat);
    bulgeMesh.scale.set(195, 78, 175);
    this.coreGroup.add(bulgeMesh);
    this.disposables.push(bulgeGeom, bulgeMat);

    // 2. Soft Multi-Layer Core Corona
    const innerTex = createRadialGlowTexture([
      [0, "rgba(255, 250, 232, 0.82)"],
      [0.26, "rgba(252, 230, 172, 0.42)"],
      [0.62, "rgba(235, 185, 118, 0.12)"],
      [1, "rgba(0, 0, 0, 0)"],
    ]);
    const outerTex = createRadialGlowTexture([
      [0, "rgba(250, 232, 188, 0.36)"],
      [0.38, "rgba(155, 172, 235, 0.14)"],
      [0.76, "rgba(79, 70, 229, 0.04)"],
      [1, "rgba(0, 0, 0, 0)"],
    ]);

    if (innerTex) {
      this.disposables.push(innerTex);
      const innerMat = new THREE.SpriteMaterial({
        map: innerTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(innerMat);
      this.fadeMaterials.push({ material: innerMat, baseOpacity: 0.72 });
      const s1 = new THREE.Sprite(innerMat);
      s1.scale.set(275, 205, 1);
      this.coreGroup.add(s1);
    }

    if (outerTex) {
      this.disposables.push(outerTex);
      const outerMat = new THREE.SpriteMaterial({
        map: outerTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(outerMat);
      this.fadeMaterials.push({ material: outerMat, baseOpacity: 0.56 });
      const s2 = new THREE.Sprite(outerMat);
      s2.scale.set(690, 460, 1);
      this.coreGroup.add(s2);
    }

    // 3. Dense Sérsic Bulge + Smooth Inner Stellar Disk Transition
    const bulgeCount = Math.round(14500 * this.densityProfile.coreDensity);
    const innerDiskCount = Math.round(
      7500 * this.densityProfile.innerDiskDensity,
    );
    const count = bulgeCount + innerDiskCount;

    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const coreWhite = new THREE.Color("#fffbeb");
    const coreGold = new THREE.Color("#fde68a");
    const coreAmber = new THREE.Color("#f3ba63");
    const coreTransition = new THREE.Color("#cbd5e1");
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const isInnerDisk = i >= bulgeCount;
      const u = isInnerDisk ? Math.pow(rng(), 1.15) : Math.pow(rng(), 1.85);
      const r = isInnerDisk ? 130 + u * 360 : 4 + u * 275;
      const angle = rng() * Math.PI * 2;
      const bulgeProfile = Math.exp(-r / 115);
      const hSpan = isInnerDisk
        ? 14 + bulgeProfile * 22
        : 16 + bulgeProfile * 76;
      const h = gaussianSigned(rng) * hSpan;

      radii[i] = r;
      angles[i] = angle;
      heights[i] = h;
      sizes[i] = 1.15 + rng() * 1.9 + bulgeProfile * 0.75;
      // Low per-star alpha lets 14k+ bulge stars stack organically without harsh saturation
      alphas[i] = isInnerDisk
        ? 0.08 + rng() * 0.16
        : 0.09 + bulgeProfile * 0.24 + rng() * 0.1;

      const t = Math.min(1, r / 390);
      if (t < 0.3) {
        tmp.copy(coreWhite).lerp(coreGold, t / 0.3);
      } else if (t < 0.62) {
        tmp.copy(coreGold).lerp(coreAmber, (t - 0.3) / 0.32);
      } else {
        tmp
          .copy(coreAmber)
          .lerp(coreTransition, Math.min(1, (t - 0.62) / 0.38));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    const mat = this.createAnimatedPointsMaterial({
      patternFactor: 0.42,
      blending: THREE.AdditiveBlending,
    });
    this.coreGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        mat,
        "GalacticCoreStars",
      ),
    );
  }

  /**
   * Broad, velvety unresolved starlight continuum along the spiral arms and disk,
   * giving Andromeda its milky real-sky band luminance behind individual stars.
   */
  private buildStarlightContinuum(rng: () => number): void {
    const count = Math.round(5200 * this.densityProfile.spiralArmDensity);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const warmCream = new THREE.Color("#f6d9a8");
    const armIce = new THREE.Color("#9ec5f8");
    const armLavender = new THREE.Color("#9ba8ec");
    const outerSteel = new THREE.Color("#6b8ec9");
    const tmp = new THREE.Color();

    const maxTheta = computeLogarithmicSpiralAngleForRadius(
      ANDROMEDA_GALAXY_BOUNDS.diskRadius * 1.04,
    );

    for (let i = 0; i < count; i++) {
      const armIndex = i % ANDROMEDA_ARM_COUNT;
      const armOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
      const theta = 0.72 + Math.pow(rng(), 0.76) * (maxTheta - 0.72);
      const baseR = ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);
      const radialSpread = 48 + baseR * 0.16;
      const r = Math.max(130, baseR + gaussianSigned(rng) * radialSpread);
      const angle =
        armOffset +
        theta +
        (gaussianSigned(rng) * radialSpread * 1.15) / Math.max(150, r);

      radii[i] = r;
      angles[i] = angle;
      heights[i] = gaussianSigned(rng) * (14 + (r / 1500) * 20);
      sizes[i] = 36 + rng() * 44;
      const radialFade = Math.max(0.42, 1.05 - r / 2100);
      alphas[i] = (0.024 + rng() * 0.032) * radialFade;

      if (r < 420) {
        tmp.copy(warmCream).lerp(armIce, Math.max(0, (r - 140) / 280));
      } else if (r < 980) {
        tmp.copy(armIce).lerp(armLavender, rng() * 0.6);
      } else {
        tmp.copy(armLavender).lerp(outerSteel, Math.min(1, (r - 980) / 550));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    const mat = this.createAnimatedPointsMaterial({
      patternFactor: 0.28,
      blending: THREE.AdditiveBlending,
      fragmentKind: "continuum",
    });
    this.spiralArmsGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        mat,
        "AndromedaStarlightContinuum",
      ),
    );
  }

  private buildSpiralArmsAndDisk(
    rng: () => number,
    clouds: StellarCloudPatch[],
  ): void {
    const primaryArmCount = Math.round(
      76000 * this.densityProfile.spiralArmDensity,
    );
    const spurCount = Math.round(18000 * this.densityProfile.spiralArmDensity);
    const diffuseDiskCount = Math.round(
      26000 * this.densityProfile.innerDiskDensity,
    );
    const count = primaryArmCount + spurCount + diffuseDiskCount;

    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const palette = [
      new THREE.Color("#e2f0ff"),
      new THREE.Color("#bfdfff"),
      new THREE.Color("#92bdfc"),
      new THREE.Color("#b4befb"),
      new THREE.Color("#fde8c8"),
      new THREE.Color("#d9d5f9"),
      new THREE.Color("#f5d0a9"),
    ];
    const youngPalette = [
      new THREE.Color("#f0f9ff"),
      new THREE.Color("#bae6fd"),
      new THREE.Color("#93c5fd"),
      new THREE.Color("#ddd6fe"),
    ];
    const warmCore = new THREE.Color("#f9d69b");
    const tmp = new THREE.Color();

    const maxTheta = computeLogarithmicSpiralAngleForRadius(
      ANDROMEDA_GALAXY_BOUNDS.diskRadius * 1.06,
    );

    const spurs = [
      { armIndex: 0, forkTheta: 2.8, radialBias: 135, lenTheta: 2.35 },
      { armIndex: 0, forkTheta: 4.5, radialBias: -145, lenTheta: 2.15 },
      { armIndex: 0, forkTheta: 5.8, radialBias: 165, lenTheta: 1.7 },
      { armIndex: 1, forkTheta: 3.2, radialBias: 145, lenTheta: 2.25 },
      { armIndex: 1, forkTheta: 4.9, radialBias: -155, lenTheta: 2.0 },
      { armIndex: 1, forkTheta: 6.1, radialBias: 135, lenTheta: 1.65 },
    ];

    for (let i = 0; i < count; i++) {
      let r: number;
      let angle: number;
      let isYoungCloud = false;
      let isDiskFill = false;

      if (i >= primaryArmCount + spurCount) {
        // Continuous Exponential Background Stellar Disk (fills disk organically so outer silhouette stays rich)
        isDiskFill = true;
        const u = Math.pow(rng(), 0.78);
        r = 125 + u * (ANDROMEDA_GALAXY_BOUNDS.diskRadius * 1.05 - 125);
        // Gentle density-wave bias even across background disk
        const baseTheta = computeLogarithmicSpiralAngleForRadius(r);
        const armSide = (i % 2) * Math.PI;
        angle = baseTheta + armSide + gaussianSigned(rng) * 1.15;
      } else if (i >= primaryArmCount) {
        // Feathered Secondary Arm Fragments & Outer Spurs
        const spur = spurs[(i - primaryArmCount) % spurs.length]!;
        const armOffset = (2 * Math.PI * spur.armIndex) / ANDROMEDA_ARM_COUNT;
        const p = Math.pow(rng(), 0.88);
        const theta = spur.forkTheta + p * spur.lenTheta;
        const mainR =
          ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);
        const branchOffset = Math.sin(p * Math.PI * 0.85) * spur.radialBias;
        const spread = 34 + mainR * 0.11;
        r = Math.min(
          ANDROMEDA_GALAXY_BOUNDS.diskRadius * 1.08,
          Math.max(175, mainR + branchOffset + gaussianSigned(rng) * spread),
        );
        angle =
          armOffset +
          theta +
          p * 0.24 +
          (gaussianSigned(rng) * spread * 0.95) / Math.max(180, r);
      } else if (i % 7 === 0 && clouds.length > 0) {
        // Broad organic star-forming clouds (~14% of arm population, never pinned to tight beads)
        const patch = clouds[Math.floor(rng() * clouds.length)]!;
        const gR = gaussianSigned(rng);
        const gA = gaussianSigned(rng);
        r = Math.max(130, patch.r + gR * patch.spreadR);
        angle = patch.angle + gA * patch.spreadTheta;
        isYoungCloud = patch.isYoung;
      } else {
        // Broad Primary Logarithmic Spiral Arms with multi-frequency density waves & natural voids
        const armIndex = i % ANDROMEDA_ARM_COUNT;
        const armOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
        const armLengthBias = armIndex === 0 ? 1.0 : 0.94;
        const t = Math.pow(rng(), 0.72);
        const theta = 0.55 + t * (maxTheta * armLengthBias - 0.55);
        const spiralR =
          ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);

        // Multi-scale arm flocculation & feathering instead of uniform sausage tubes
        const ridgeJitter =
          Math.sin(theta * 2.7 + armIndex * 1.4) * 0.22 +
          Math.sin(theta * 5.9 + armIndex * 2.3) * 0.12;
        const radialSpread = (42 + spiralR * 0.175) * (0.88 + ridgeJitter);
        const feather = rng() < 0.22 ? (rng() - 0.5) * radialSpread * 2.1 : 0;

        r = Math.max(
          110,
          spiralR + gaussianSigned(rng) * radialSpread + feather,
        );
        const angularSpread = (radialSpread / Math.max(150, r)) * 1.2;
        angle = armOffset + theta + gaussianSigned(rng) * angularSpread;
      }

      const diskThickness = 15 + Math.min(54, (r / 1550) * 44);
      const h = gaussianSigned(rng) * diskThickness;

      radii[i] = r;
      angles[i] = angle;
      heights[i] = h;

      // Subtle, fine pinpoint stars keep additive stacking smooth and photographic
      const isFieldHighlight = !isDiskFill && rng() < 0.042;
      sizes[i] = isFieldHighlight
        ? 3.1 + rng() * 2.4
        : isDiskFill
          ? 1.05 + rng() * 1.4
          : 1.2 + rng() * 1.85;

      const outerFade = Math.max(0.45, 1.05 - r / 2350);
      alphas[i] = isFieldHighlight
        ? (0.42 + rng() * 0.3) * outerFade
        : isDiskFill
          ? (0.12 + rng() * 0.18) * outerFade
          : (0.2 + rng() * 0.3) * outerFade;

      const pal = isYoungCloud ? youngPalette : palette;
      const baseCol = pal[Math.floor(rng() * pal.length)]!;
      tmp.copy(baseCol);
      if (r < 460 && !isYoungCloud) {
        tmp.lerp(warmCore, 1 - Math.max(0, (r - 120) / 340));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    const mat = this.createAnimatedPointsMaterial({
      patternFactor: 0.28,
      blending: THREE.AdditiveBlending,
    });
    this.spiralArmsGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        mat,
        "AndromedaSpiralArmStars",
      ),
    );
  }

  private buildInterArmStars(rng: () => number): void {
    const count = Math.round(9200 * this.densityProfile.interArmDensity);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const palette = [
      new THREE.Color("#cbd5e1"),
      new THREE.Color("#94a3b8"),
      new THREE.Color("#9ec5f8"),
      new THREE.Color("#f5deb3"),
    ];

    for (let i = 0; i < count; i++) {
      const r =
        190 +
        Math.pow(rng(), 0.88) * (ANDROMEDA_GALAXY_BOUNDS.diskRadius - 140);
      const spiralTheta = computeLogarithmicSpiralAngleForRadius(r);
      const interArmSlot = (i % 2) * Math.PI + Math.PI * 0.5;
      const angle = spiralTheta + interArmSlot + gaussianSigned(rng) * 1.1;

      radii[i] = r;
      angles[i] = angle;
      heights[i] = gaussianSigned(rng) * (20 + (r / 1500) * 32);
      sizes[i] = 1.1 + rng() * 1.75;
      alphas[i] = (0.09 + rng() * 0.16) * Math.max(0.35, 1.0 - r / 2000);

      const c = palette[Math.floor(rng() * palette.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const mat = this.createAnimatedPointsMaterial({
      patternFactor: 0.25,
      blending: THREE.AdditiveBlending,
    });
    this.spiralArmsGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        mat,
        "AndromedaInterArmDisk",
      ),
    );
  }

  private buildDustLanes(rng: () => number): void {
    const count = Math.round(9000 * this.densityProfile.dustLaneIntensity);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const dustPalette = [
      new THREE.Color("#100a1a"),
      new THREE.Color("#090d1a"),
      new THREE.Color("#1f110f"),
      new THREE.Color("#141022"),
    ];

    const maxTheta = computeLogarithmicSpiralAngleForRadius(
      ANDROMEDA_GALAXY_BOUNDS.diskRadius * 0.98,
    );

    for (let i = 0; i < count; i++) {
      const armIndex = i % ANDROMEDA_ARM_COUNT;
      const armOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
      const stratum = i % 3;
      const theta = 0.8 + Math.pow(rng(), 0.84) * (maxTheta - 0.8);
      const baseR = ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);

      const laneOffset =
        stratum === 0
          ? -30 - baseR * 0.055 + gaussianSigned(rng) * (28 + baseR * 0.065)
          : stratum === 1
            ? -8 + gaussianSigned(rng) * (38 + baseR * 0.09)
            : 22 + gaussianSigned(rng) * (44 + baseR * 0.09);

      const r = Math.max(135, baseR + laneOffset);
      const angle =
        armOffset +
        theta -
        (stratum === 0 ? 0.14 : 0.04) +
        gaussianSigned(rng) * 0.22;

      radii[i] = r;
      angles[i] = angle;
      heights[i] = gaussianSigned(rng) * (stratum === 1 ? 20 : 12);
      sizes[i] = 16 + rng() * 26;
      alphas[i] = (0.09 + rng() * 0.14) * this.densityProfile.dustLaneIntensity;

      const c = dustPalette[Math.floor(rng() * dustPalette.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const dustMat = this.createAnimatedPointsMaterial({
      patternFactor: 0.28,
      blending: THREE.NormalBlending,
      fragmentKind: "dust",
    });
    this.dustGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        dustMat,
        "AndromedaDustLanes",
      ),
    );
  }

  private buildNebulaClouds(
    rng: () => number,
    clouds: StellarCloudPatch[],
  ): void {
    const count = Math.round(4800 * this.densityProfile.nebulaIntensity);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);

    const nebPalette = [
      new THREE.Color("#0284c7"),
      new THREE.Color("#3b82f6"),
      new THREE.Color("#6366f1"),
      new THREE.Color("#7c3aed"),
      new THREE.Color("#38bdf8"),
      new THREE.Color("#a78bfa"),
    ];

    const maxTheta = computeLogarithmicSpiralAngleForRadius(
      ANDROMEDA_GALAXY_BOUNDS.diskRadius * 0.98,
    );

    for (let i = 0; i < count; i++) {
      let r: number;
      let angle: number;

      if (i % 2 === 0 && clouds.length > 0) {
        const patch = clouds[Math.floor(rng() * clouds.length)]!;
        r = Math.max(150, patch.r + gaussianSigned(rng) * patch.spreadR * 1.45);
        angle = patch.angle + gaussianSigned(rng) * patch.spreadTheta * 1.45;
      } else {
        const armIndex = i % ANDROMEDA_ARM_COUNT;
        const armOffset = (2 * Math.PI * armIndex) / ANDROMEDA_ARM_COUNT;
        const theta = 0.95 + rng() * (maxTheta - 0.95);
        const spiralR =
          ANDROMEDA_SPIRAL_R0 * Math.exp(ANDROMEDA_SPIRAL_B * theta);
        r = Math.max(
          160,
          spiralR + gaussianSigned(rng) * (62 + spiralR * 0.16),
        );
        angle = armOffset + theta + gaussianSigned(rng) * 0.34;
      }

      radii[i] = r;
      angles[i] = angle;
      heights[i] = gaussianSigned(rng) * 26;
      sizes[i] = 28 + rng() * 48;
      alphas[i] =
        (0.025 + rng() * 0.045) *
        Math.min(1.15, this.densityProfile.nebulaIntensity);

      const c = nebPalette[Math.floor(rng() * nebPalette.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const nebMat = this.createAnimatedPointsMaterial({
      patternFactor: 0.28,
      blending: THREE.AdditiveBlending,
      fragmentKind: "nebula",
    });
    this.nebulaGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        nebMat,
        "AndromedaNebulaClouds",
      ),
    );
  }

  private buildGalacticHalo(rng: () => number): void {
    const count = Math.round(7800 * this.densityProfile.haloDensity);
    const radii = new Float32Array(count);
    const angles = new Float32Array(count);
    const heights = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color("#e2e8f0"),
      new THREE.Color("#c7d2fe"),
      new THREE.Color("#bae6fd"),
      new THREE.Color("#fef3c7"),
    ];

    for (let i = 0; i < count; i++) {
      const u = rng();
      const v = rng();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r3d =
        340 +
        Math.pow(rng(), 1.38) * (ANDROMEDA_GALAXY_BOUNDS.haloRadius - 340);

      radii[i] = r3d * Math.sin(phi);
      angles[i] = theta;
      heights[i] = r3d * Math.cos(phi) * 0.48;
      sizes[i] = 1.6 + rng() * 2.1;
      alphas[i] = Math.max(0.12, 0.44 - r3d / 4200);

      const c = palette[Math.floor(rng() * palette.length)]!;
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const mat = this.createAnimatedPointsMaterial({
      patternFactor: 0,
      blending: THREE.AdditiveBlending,
    });
    this.haloGroup.add(
      this.createPointsFromBuffer(
        count,
        radii,
        angles,
        heights,
        sizes,
        alphas,
        colors,
        mat,
        "GalacticHaloStars",
      ),
    );
  }

  private buildDeepSpace(rng: () => number): void {
    const scale = Math.max(0.65, this.densityProfile.haloDensity);
    const layers = [
      {
        count: Math.round(1250 * scale),
        minR: 2550,
        maxR: 3450,
        size: 10.5,
        opacity: 0.44,
      },
      {
        count: Math.round(1900 * scale),
        minR: 3450,
        maxR: 4380,
        size: 8.2,
        opacity: 0.36,
      },
      {
        count: Math.round(1650 * scale),
        minR: 4380,
        maxR: 5200,
        size: 6.4,
        opacity: 0.28,
      },
    ];

    const palette = [
      new THREE.Color("#cbd5e1"),
      new THREE.Color("#bae6fd"),
      new THREE.Color("#fde68a"),
      new THREE.Color("#c7d2fe"),
    ];

    for (let l = 0; l < layers.length; l++) {
      const cfg = layers[l]!;
      const radii = new Float32Array(cfg.count);
      const angles = new Float32Array(cfg.count);
      const heights = new Float32Array(cfg.count);
      const sizes = new Float32Array(cfg.count);
      const alphas = new Float32Array(cfg.count);
      const colors = new Float32Array(cfg.count * 3);

      for (let i = 0; i < cfg.count; i++) {
        const u = rng();
        const v = rng();
        const theta = u * Math.PI * 2;
        const phi = Math.acos(2 * v - 1);
        const r3d = cfg.minR + rng() * (cfg.maxR - cfg.minR);

        radii[i] = r3d * Math.sin(phi);
        angles[i] = theta;
        heights[i] = r3d * Math.cos(phi);
        sizes[i] = cfg.size * (0.7 + rng() * 0.65);
        alphas[i] = cfg.opacity * (0.55 + rng() * 0.45);

        const c = palette[Math.floor(rng() * palette.length)]!;
        colors[i * 3] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      const mat = this.createAnimatedPointsMaterial({
        patternFactor: 0,
        blending: THREE.AdditiveBlending,
      });
      this.deepSpaceGroup.add(
        this.createPointsFromBuffer(
          cfg.count,
          radii,
          angles,
          heights,
          sizes,
          alphas,
          colors,
          mat,
          `DeepSpaceLayer_${l}`,
        ),
      );
    }
  }

  private clearAllLayers(): void {
    this.coreGroup.clear();
    this.spiralArmsGroup.clear();
    this.dustGroup.clear();
    this.nebulaGroup.clear();
    this.haloGroup.clear();
    this.deepSpaceGroup.clear();

    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.shaderUniforms.length = 0;
    this.fadeMaterials.length = 0;
    this.totalPoints = 0;
  }

  public dispose(): void {
    this.clearAllLayers();
    this.group.clear();
  }
}
