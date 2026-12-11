import * as THREE from "three";

function canUseCanvas2D(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  return true;
}

function createSoftStarTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.28, "rgba(226, 238, 255, 0.85)");
  grad.addColorStop(0.6, "rgba(148, 185, 255, 0.2)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createNebulaTexture(): THREE.CanvasTexture | null {
  if (!canUseCanvas2D()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 256);

  const g1 = ctx.createRadialGradient(110, 118, 8, 118, 122, 118);
  g1.addColorStop(0, "rgba(56, 189, 248, 0.22)");
  g1.addColorStop(0.45, "rgba(30, 58, 138, 0.14)");
  g1.addColorStop(1, "rgba(4, 7, 18, 0)");
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, 256, 256);

  const g2 = ctx.createRadialGradient(152, 146, 6, 152, 146, 98);
  g2.addColorStop(0, "rgba(245, 158, 11, 0.14)");
  g2.addColorStop(0.55, "rgba(120, 53, 15, 0.08)");
  g2.addColorStop(1, "rgba(4, 7, 18, 0)");
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export class GalaxyEnvironment {
  public readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly starLayers: Array<{
    points: THREE.Points;
    baseRotSpeed: number;
  }> = [];

  constructor() {
    this.group.name = "GalaxyEnvironment";
    const starTex = createSoftStarTexture();
    if (starTex) this.disposables.push(starTex);

    const rand = seededRandom(42013);

    // Layer 0: Distant fine field
    this.addStarLayer({
      count: 680,
      minRadius: 95,
      maxRadius: 175,
      size: 0.7,
      opacity: 0.55,
      rotSpeed: 0.004,
      starTex,
      rand,
    });

    // Layer 1: Mid-depth stars
    this.addStarLayer({
      count: 340,
      minRadius: 60,
      maxRadius: 115,
      size: 1.05,
      opacity: 0.75,
      rotSpeed: -0.007,
      starTex,
      rand,
    });

    // Layer 2: Sparse near warm/cool accent stars
    this.addStarLayer({
      count: 110,
      minRadius: 42,
      maxRadius: 85,
      size: 1.35,
      opacity: 0.85,
      rotSpeed: 0.011,
      starTex,
      rand,
    });

    // Subtle restrained deep-space nebula backdrop
    const nebulaTex = createNebulaTexture();
    if (nebulaTex) {
      this.disposables.push(nebulaTex);
      const spriteMat = new THREE.SpriteMaterial({
        map: nebulaTex,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.disposables.push(spriteMat);

      const nebulaA = new THREE.Sprite(spriteMat);
      nebulaA.position.set(-48, 16, -92);
      nebulaA.scale.set(130, 100, 1);
      this.group.add(nebulaA);

      const nebulaB = new THREE.Sprite(spriteMat);
      nebulaB.position.set(58, -18, -86);
      nebulaB.scale.set(110, 88, 1);
      this.group.add(nebulaB);
    }
  }

  private addStarLayer(opts: {
    count: number;
    minRadius: number;
    maxRadius: number;
    size: number;
    opacity: number;
    rotSpeed: number;
    starTex: THREE.CanvasTexture | null;
    rand: () => number;
  }): void {
    const positions = new Float32Array(opts.count * 3);
    const colors = new Float32Array(opts.count * 3);
    const palette = [
      new THREE.Color("#e2e8f0"),
      new THREE.Color("#bae6fd"),
      new THREE.Color("#fef3c7"),
      new THREE.Color("#c7d2fe"),
    ];

    for (let i = 0; i < opts.count; i++) {
      const u = opts.rand();
      const v = opts.rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r =
        opts.minRadius + opts.rand() * (opts.maxRadius - opts.minRadius);

      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) * 0.65;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const c = palette[Math.floor(opts.rand() * palette.length)]!;
      const brightness = 0.55 + opts.rand() * 0.45;
      colors[i * 3] = c.r * brightness;
      colors[i * 3 + 1] = c.g * brightness;
      colors[i * 3 + 2] = c.b * brightness;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geom.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: opts.size,
      ...(opts.starTex ? { map: opts.starTex } : {}),
      vertexColors: true,
      transparent: true,
      opacity: opts.opacity,
      depthWrite: false,
      sizeAttenuation: true,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geom, mat);
    this.group.add(points);
    this.disposables.push(geom, mat);
    this.starLayers.push({ points, baseRotSpeed: opts.rotSpeed });
  }

  public update(dt: number, motionScale: number): void {
    const safeDt = Math.max(0, Math.min(0.05, dt));
    for (const layer of this.starLayers) {
      layer.points.rotation.y += layer.baseRotSpeed * motionScale * safeDt;
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
    this.starLayers.length = 0;
  }
}
