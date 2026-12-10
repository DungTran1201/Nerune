import * as THREE from "three";
import { createSeededRng } from "../catalog/galaxy-layouts.js";
import type { GalaxyQualityLevel } from "./galaxy-types.js";

const HYPERSPACE_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aAnchor;
  attribute vec2 aCorner;
  attribute float aSpeed;
  attribute float aRadius;
  attribute float aThickness;
  attribute float aAlpha;
  attribute vec3 aColor;

  uniform vec3 uCameraPos;
  uniform vec3 uTravelDir;
  uniform float uWarpPhase;
  uniform float uStreakLength;
  uniform float uIntensity;
  uniform float uBoxRadius;

  varying vec2 vCorner;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec3 forward = normalize(uTravelDir);
    vec3 upRef = abs(forward.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 rightAxis = normalize(cross(upRef, forward));
    vec3 upAxis = cross(forward, rightAxis);

    // Tile stars seamlessly in a local volume surrounding the moving camera
    vec3 boxOrigin = aAnchor;
    float radialAngle = atan(boxOrigin.y, boxOrigin.x);
    float radialDist = max(14.0, length(boxOrigin.xy) * aRadius);
    float span = uBoxRadius * 2.0;

    // Stream past the viewer opposite to uTravelDir
    float zWrap = mod(boxOrigin.z - uWarpPhase * aSpeed, span) - uBoxRadius;

    vec3 localOffset =
      rightAxis * (cos(radialAngle) * radialDist) +
      upAxis * (sin(radialAngle) * radialDist) +
      forward * zWrap;

    vec3 centerWorld = uCameraPos + localOffset;
    vec3 toCam = normalize(uCameraPos - centerWorld);
    vec3 side = normalize(cross(forward, toCam));
    if (length(side) < 0.001) side = rightAxis;

    float len = max(0.35, uStreakLength * aSpeed);
    vec3 vertexWorld =
      centerWorld +
      forward * ((aCorner.x - 0.5) * len) +
      side * (aCorner.y * aThickness);

    gl_Position = projectionMatrix * viewMatrix * vec4(vertexWorld, 1.0);
    vCorner = aCorner;
    vColor = aColor;

    // Smooth edge fade near front/back of local box to prevent popping
    float depthFade = 1.0 - smoothstep(uBoxRadius * 0.65, uBoxRadius, abs(zWrap));
    vAlpha = aAlpha * uIntensity * depthFade;
  }
`;

const HYPERSPACE_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vCorner;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    // Taper head/tail along streak length (x: 0..1) and edges (y: -1..1)
    float along = pow(max(0.0, sin(vCorner.x * 3.14159265)), 0.72);
    float headAccent = smoothstep(0.0, 0.85, vCorner.x) * 0.35 + 0.65;
    float across = exp(-vCorner.y * vCorner.y * 4.5);
    float alpha = clamp(along * across * headAccent * vAlpha, 0.0, 1.0);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

const STREAK_COUNTS: Record<GalaxyQualityLevel, number> = {
  performance: 420,
  balanced: 840,
  cinematic: 1280,
};

/**
 * Single-draw-call GPU procedural Hyperspace Star-Streak tunnel.
 * Aligns star streaks strictly with the camera velocity vector (`uTravelDir`),
 * applying depth parallax (`aSpeed`) without obstructing the center of focus.
 */
export class HyperspaceTunnel {
  public readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private geometry: THREE.BufferGeometry | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private qualityLevel: GalaxyQualityLevel;
  private warpPhase = 0;

  private readonly uniforms = {
    uCameraPos: { value: new THREE.Vector3() },
    uTravelDir: { value: new THREE.Vector3(0, 0, -1) },
    uWarpPhase: { value: 0 },
    uStreakLength: { value: 1.5 },
    uIntensity: { value: 0 },
    uBoxRadius: { value: 260 },
  };

  constructor(qualityLevel: GalaxyQualityLevel = "balanced") {
    this.group.name = "HyperspaceTunnel";
    this.group.visible = false;
    this.qualityLevel = qualityLevel;
    this.rebuildGeometry();
  }

  public getStreakCount(): number {
    return STREAK_COUNTS[this.qualityLevel];
  }

  public setQualityLevel(level: GalaxyQualityLevel): void {
    if (this.qualityLevel === level) return;
    this.qualityLevel = level;
    this.rebuildGeometry();
  }

  public reset(): void {
    this.warpPhase = 0;
    this.uniforms.uWarpPhase.value = 0;
    this.uniforms.uIntensity.value = 0;
    this.uniforms.uStreakLength.value = 1.5;
    this.group.visible = false;
  }

  public update(params: {
    cameraPos: THREE.Vector3;
    travelDir: THREE.Vector3;
    speedNormalized: number; // 0..1
    intensity: number; // 0..1
    dt: number;
  }): void {
    const active = params.intensity > 0.01;
    this.group.visible = active;
    if (!active) return;

    const travelLen = params.travelDir.length();
    if (travelLen > 0.0001) {
      this.uniforms.uTravelDir.value
        .copy(params.travelDir)
        .divideScalar(travelLen);
    }

    this.uniforms.uCameraPos.value.copy(params.cameraPos);
    this.warpPhase += params.dt * (42 + params.speedNormalized * 380);
    this.uniforms.uWarpPhase.value = this.warpPhase;
    this.uniforms.uStreakLength.value = 1.8 + params.speedNormalized * 68;
    this.uniforms.uIntensity.value = Math.max(0, Math.min(1, params.intensity));
  }

  private rebuildGeometry(): void {
    this.disposeMeshOnly();

    const count = STREAK_COUNTS[this.qualityLevel];
    const vertsPerQuad = 4;
    const indicesPerQuad = 6;
    const totalVerts = count * vertsPerQuad;

    const positions = new Float32Array(totalVerts * 3);
    const anchors = new Float32Array(totalVerts * 3);
    const corners = new Float32Array(totalVerts * 2);
    const speeds = new Float32Array(totalVerts);
    const radii = new Float32Array(totalVerts);
    const thicknesses = new Float32Array(totalVerts);
    const alphas = new Float32Array(totalVerts);
    const colors = new Float32Array(totalVerts * 3);
    const indices = new Uint16Array(count * indicesPerQuad);

    const rng = createSeededRng(0x48595045);
    const palette = [
      new THREE.Color("#e0f2fe"),
      new THREE.Color("#bae6fd"),
      new THREE.Color("#ffffff"),
      new THREE.Color("#c7d2fe"),
      new THREE.Color("#fef3c7"),
    ];

    const cornerCoords: Array<[number, number]> = [
      [0, -1],
      [1, -1],
      [1, 1],
      [0, 1],
    ];

    for (let i = 0; i < count; i++) {
      const ang = rng() * Math.PI * 2;
      // Leave a gentle center corridor so streaks surround the destination rather than blinding center
      const normDist = 0.24 + Math.pow(rng(), 0.7) * 0.96;
      const ax = Math.cos(ang);
      const ay = Math.sin(ang);
      const az = (rng() - 0.5) * 520;

      // Near tunnel radius streaks faster & brighter than distant stars
      const nearFactor = 1.35 - Math.min(0.9, normDist * 0.65);
      const speed = (0.45 + rng() * 0.95) * nearFactor;
      const radiusFactor = 135 * normDist;
      const thickness = 0.28 + rng() * 0.42;
      const alpha = (0.28 + rng() * 0.48) * Math.min(1, nearFactor);
      const col = palette[Math.floor(rng() * palette.length)]!;

      const vBase = i * 4;
      for (let k = 0; k < 4; k++) {
        const idx = vBase + k;
        anchors[idx * 3] = ax;
        anchors[idx * 3 + 1] = ay;
        anchors[idx * 3 + 2] = az;

        corners[idx * 2] = cornerCoords[k]![0];
        corners[idx * 2 + 1] = cornerCoords[k]![1];

        speeds[idx] = speed;
        radii[idx] = radiusFactor;
        thicknesses[idx] = thickness;
        alphas[idx] = alpha;

        colors[idx * 3] = col.r;
        colors[idx * 3 + 1] = col.g;
        colors[idx * 3 + 2] = col.b;
      }

      const iBase = i * 6;
      indices[iBase] = vBase;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase;
      indices[iBase + 4] = vBase + 2;
      indices[iBase + 5] = vBase + 3;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("aAnchor", new THREE.BufferAttribute(anchors, 3));
    geom.setAttribute("aCorner", new THREE.BufferAttribute(corners, 2));
    geom.setAttribute("aSpeed", new THREE.BufferAttribute(speeds, 1));
    geom.setAttribute("aRadius", new THREE.BufferAttribute(radii, 1));
    geom.setAttribute("aThickness", new THREE.BufferAttribute(thicknesses, 1));
    geom.setAttribute("aAlpha", new THREE.BufferAttribute(alphas, 1));
    geom.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: HYPERSPACE_VERTEX_SHADER,
      fragmentShader: HYPERSPACE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = "HyperspaceStreakMesh";
    mesh.frustumCulled = false;

    this.geometry = geom;
    this.material = mat;
    this.mesh = mesh;
    this.group.add(mesh);
  }

  private disposeMeshOnly(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh = null;
    }
    this.geometry?.dispose();
    this.geometry = null;
    this.material?.dispose();
    this.material = null;
  }

  public dispose(): void {
    this.disposeMeshOnly();
    this.group.clear();
  }
}
