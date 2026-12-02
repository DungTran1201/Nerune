<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  MemoryClaimDTO,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  MemoryTopicDTO,
  SpatialGraphRegionDTO,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import {
  computeSpatialGraphLayout,
  type SpatialNodePosition,
} from "../utils/spatial-graph-layout";

const props = withDefaults(
  defineProps<{
    topics: MemoryTopicDTO[];
    claims: MemoryClaimDTO[];
    synapses: MemorySynapseDTO[];
    regions?: SpatialGraphRegionDTO[];
    shortLabels?: Record<string, string>;
    partitionBy?: MemoryGraphPartitionMode;
    labelDensity?: MemoryGraphLabelDensity;
    showSynapses?: boolean;
    showRegionHalos?: boolean;
    selectedClaimId?: string | null;
    maxVisibleNodes?: number;
  }>(),
  {
    regions: undefined,
    shortLabels: undefined,
    partitionBy: "topic",
    labelDensity: "focused",
    showSynapses: true,
    showRegionHalos: true,
    selectedClaimId: null,
    maxVisibleNodes: 250,
  },
);

const emit = defineEmits<{
  (e: "select-claim", claimId: string): void;
  (e: "select-synapse", synapse: MemorySynapseDTO): void;
}>();

const containerRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const webglSupported = ref(true);
const hoveredClaimId = ref<string | null>(null);

interface ProjectedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  kind: "node" | "region";
  colorHex: string;
  selected: boolean;
  hiddenClaim: boolean;
  fullStatement?: string;
}

const projectedLabels = ref<ProjectedLabel[]>([]);
const hoveredNode = computed<SpatialNodePosition | null>(() => {
  if (!hoveredClaimId.value) return null;
  return (
    layout.value.nodes.find((n) => n.claim.id === hoveredClaimId.value) ?? null
  );
});

const layout = computed(() =>
  computeSpatialGraphLayout({
    topics: props.topics,
    claims: props.claims,
    synapses: props.synapses,
    partitionBy: props.partitionBy,
    regions: props.regions,
    shortLabels: props.shortLabels,
    maxVisibleNodes: props.maxVisibleNodes,
  }),
);

// Non-reactive Three.js runtime handles (must never trigger Vue proxy overhead)
let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let graphGroup: THREE.Group | null = null;
let resizeObserver: ResizeObserver | null = null;
let rafId: number | null = null;
let pointerDownPos: { x: number; y: number } | null = null;
let targetFlyLookAt: THREE.Vector3 | null = null;
let targetFlyCamPos: THREE.Vector3 | null = null;

const nodeMeshMap = new Map<string, THREE.Mesh>();
const pickableMeshes: THREE.Mesh[] = [];
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const tempProjVec = new THREE.Vector3();

function clearGroupResources(group: THREE.Group) {
  for (const child of [...group.children]) {
    group.remove(child);
    if ((child as THREE.Mesh).geometry) {
      (child as THREE.Mesh).geometry.dispose();
    }
    const mat = (child as THREE.Mesh).material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  }
  nodeMeshMap.clear();
  pickableMeshes.length = 0;
}

function buildThreeSceneContent() {
  if (!scene || !graphGroup) return;
  clearGroupResources(graphGroup);

  const { regions, nodes, edges } = layout.value;
  const selId = props.selectedClaimId;
  const connectedToSelected = new Set<string>();
  if (selId) {
    connectedToSelected.add(selId);
    for (const e of edges) {
      if (e.source.claim.id === selId)
        connectedToSelected.add(e.target.claim.id);
      if (e.target.claim.id === selId)
        connectedToSelected.add(e.source.claim.id);
    }
  }

  // 1. Spatial Partition Halos (Region Domes & Equatorial Rings)
  if (props.showRegionHalos) {
    for (const reg of regions) {
      const regColor = new THREE.Color(reg.colorHex);
      const ringGeo = new THREE.RingGeometry(
        Math.max(0.6, reg.radius - 0.1),
        reg.radius,
        48,
      );
      const ringMat = new THREE.MeshBasicMaterial({
        color: regColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(reg.cx, reg.cy - reg.radius * 0.15, reg.cz);
      ringMesh.rotation.x = Math.PI / 2;
      graphGroup.add(ringMesh);

      const domeGeo = new THREE.IcosahedronGeometry(reg.radius, 1);
      const domeMat = new THREE.MeshBasicMaterial({
        color: regColor,
        wireframe: true,
        transparent: true,
        opacity: 0.08,
        depthWrite: false,
      });
      const domeMesh = new THREE.Mesh(domeGeo, domeMat);
      domeMesh.position.set(reg.cx, reg.cy, reg.cz);
      graphGroup.add(domeMesh);
    }
  }

  // 2. Neural Spheres & State Halos
  const baseSphereGeo = new THREE.SphereGeometry(1, 24, 18);
  for (const node of nodes) {
    const isSelected = node.claim.id === selId;
    const isHovered = node.claim.id === hoveredClaimId.value;
    const isNeighbor = selId ? connectedToSelected.has(node.claim.id) : true;

    const baseColor = new THREE.Color(node.color);
    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: baseColor
        .clone()
        .multiplyScalar(isSelected ? 0.85 : isHovered ? 0.55 : 0.22),
      roughness: 0.28,
      metalness: 0.18,
      transparent: true,
      opacity: node.isHidden ? 0.35 : selId && !isNeighbor ? 0.45 : 0.94,
    });

    const mesh = new THREE.Mesh(baseSphereGeo, mat);
    const scale = node.radius * (isSelected ? 1.38 : isHovered ? 1.2 : 1);
    mesh.scale.set(scale, scale, scale);
    mesh.position.set(node.x, node.y, node.z);
    mesh.userData = { claimId: node.claim.id };
    graphGroup.add(mesh);
    nodeMeshMap.set(node.claim.id, mesh);
    pickableMeshes.push(mesh);

    if (isSelected || node.isUnverified || node.isContested) {
      const haloGeo = new THREE.SphereGeometry(scale * 1.38, 16, 12);
      const haloMat = new THREE.MeshBasicMaterial({
        color: isSelected ? 0x38bdf8 : node.isContested ? 0xef4444 : 0xf59e0b,
        wireframe: true,
        transparent: true,
        opacity: isSelected ? 0.72 : 0.42,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.set(node.x, node.y, node.z);
      graphGroup.add(halo);
    }
  }

  // 3. Batched Synapses (Single Draw Call + Active Highlight Call)
  if (props.showSynapses && edges.length > 0) {
    const dimPositions: number[] = [];
    const dimColors: number[] = [];
    const hiPositions: number[] = [];
    const hiColors: number[] = [];

    for (const edge of edges) {
      const isActive =
        Boolean(selId) &&
        (edge.source.claim.id === selId || edge.target.claim.id === selId);
      const targetPos = isActive ? hiPositions : dimPositions;
      const targetCol = isActive ? hiColors : dimColors;
      targetPos.push(
        edge.source.x,
        edge.source.y,
        edge.source.z,
        edge.target.x,
        edge.target.y,
        edge.target.z,
      );
      const c = new THREE.Color(edge.color);
      targetCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }

    if (dimPositions.length > 0) {
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(dimPositions, 3),
      );
      lineGeo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(dimColors, 3),
      );
      const lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: selId ? 0.16 : 0.34,
        depthWrite: false,
      });
      graphGroup.add(new THREE.LineSegments(lineGeo, lineMat));
    }

    if (hiPositions.length > 0) {
      const hiGeo = new THREE.BufferGeometry();
      hiGeo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(hiPositions, 3),
      );
      hiGeo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(hiColors, 3),
      );
      const hiMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
      });
      graphGroup.add(new THREE.LineSegments(hiGeo, hiMat));
    }
  }
}

function updateProjectedLabels() {
  if (!camera || !containerRef.value || !renderer) return;
  const width = containerRef.value.clientWidth;
  const height = containerRef.value.clientHeight;
  if (width <= 0 || height <= 0) return;

  const { regions, nodes, edges } = layout.value;
  const selId = props.selectedClaimId;
  const hovId = hoveredClaimId.value;
  const adjacentSet = new Set<string>();
  if (selId) {
    adjacentSet.add(selId);
    for (const e of edges) {
      if (e.source.claim.id === selId) adjacentSet.add(e.target.claim.id);
      if (e.target.claim.id === selId) adjacentSet.add(e.source.claim.id);
    }
  }

  // Pick top hub node per region for focused LOD clarity
  const regionHubIds = new Set<string>();
  const seenRegions = new Set<string>();
  for (const n of nodes) {
    if (!seenRegions.has(n.regionKey)) {
      seenRegions.add(n.regionKey);
      regionHubIds.add(n.claim.id);
    }
  }

  const nextLabels: ProjectedLabel[] = [];

  if (props.showRegionHalos) {
    for (const reg of regions) {
      tempProjVec.set(reg.cx, reg.cy + reg.radius * 0.78, reg.cz);
      tempProjVec.project(camera);
      if (tempProjVec.z > 1) continue;
      const sx = (tempProjVec.x * 0.5 + 0.5) * width;
      const sy = (-tempProjVec.y * 0.5 + 0.5) * height;
      if (sx < -40 || sx > width + 40 || sy < -30 || sy > height + 30) continue;
      nextLabels.push({
        id: `reg:${reg.key}`,
        text: `${reg.label} (${reg.claimIds.length})`,
        x: Math.round(sx),
        y: Math.round(sy),
        kind: "region",
        colorHex: reg.colorHex,
        selected: false,
        hiddenClaim: false,
      });
    }
  }

  let shownCount = 0;
  const maxBalanced = 18;

  for (const node of nodes) {
    const isSelected = node.claim.id === selId;
    const isHovered = node.claim.id === hovId;
    const isAdjacent = adjacentSet.has(node.claim.id);
    const isHub = regionHubIds.has(node.claim.id);

    const shouldShow =
      props.labelDensity === "all" ||
      isSelected ||
      isHovered ||
      isAdjacent ||
      (props.labelDensity === "focused" && isHub && nodes.length <= 80) ||
      (props.labelDensity === "balanced" && shownCount < maxBalanced);

    if (!shouldShow) continue;

    tempProjVec.set(node.x, node.y + node.radius + 0.42, node.z);
    tempProjVec.project(camera);
    if (tempProjVec.z > 1) continue;
    const sx = (tempProjVec.x * 0.5 + 0.5) * width;
    const sy = (-tempProjVec.y * 0.5 + 0.5) * height;
    if (sx < 10 || sx > width - 10 || sy < 10 || sy > height - 10) continue;

    shownCount += 1;
    nextLabels.push({
      id: `node:${node.claim.id}`,
      text: node.shortLabel,
      x: Math.round(sx),
      y: Math.round(sy),
      kind: "node",
      colorHex: node.color,
      selected: isSelected || isHovered,
      hiddenClaim: node.isHidden,
      fullStatement: node.claim.statement,
    });
  }

  projectedLabels.value = nextLabels;
}

function flyToClaim(claimId: string) {
  if (!camera || !controls) return;
  const node = layout.value.nodes.find((n) => n.claim.id === claimId);
  if (!node) return;
  targetFlyLookAt = new THREE.Vector3(node.x, node.y, node.z);
  const offsetDir = camera.position.clone().sub(controls.target).normalize();
  if (offsetDir.lengthSq() < 0.01) {
    offsetDir.set(0.35, 0.25, 0.9).normalize();
  }
  const desiredDist = Math.max(
    8,
    Math.min(18, controls.target.distanceTo(camera.position)),
  );
  targetFlyCamPos = targetFlyLookAt
    .clone()
    .addScaledVector(offsetDir, desiredDist);
}

function resetView() {
  const { regions } = layout.value;
  const spread = Math.max(14, regions.length * 4.2 + 12);
  if (!camera || !controls) return;
  targetFlyLookAt = new THREE.Vector3(0, 0, 0);
  targetFlyCamPos = new THREE.Vector3(0, spread * 0.35, Math.min(48, spread));
}

function zoomStep(factor: number) {
  if (!camera || !controls) return;
  targetFlyLookAt = null;
  targetFlyCamPos = null;
  const dir = camera.position.clone().sub(controls.target);
  const nextDist = Math.max(5, Math.min(95, dir.length() * factor));
  dir.setLength(nextDist);
  camera.position.copy(controls.target).add(dir);
}

function animateLoop() {
  if (!renderer || !scene || !camera || !controls) return;
  rafId = requestAnimationFrame(animateLoop);

  if (targetFlyLookAt && targetFlyCamPos) {
    controls.target.lerp(targetFlyLookAt, 0.08);
    camera.position.lerp(targetFlyCamPos, 0.08);
    if (
      controls.target.distanceTo(targetFlyLookAt) < 0.06 &&
      camera.position.distanceTo(targetFlyCamPos) < 0.1
    ) {
      targetFlyLookAt = null;
      targetFlyCamPos = null;
    }
  }

  controls.update();
  renderer.render(scene, camera);
  updateProjectedLabels();
}

function initThreeScene() {
  const canvas = canvasRef.value;
  const container = containerRef.value;
  if (!canvas || !container) return;

  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    if (typeof WebGLRenderingContext !== "undefined") {
      gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    }
  } catch {
    gl = null;
  }

  if (!gl) {
    webglSupported.value = false;
    return;
  }

  const width = Math.max(300, container.clientWidth || 800);
  const height = Math.max(240, container.clientHeight || 540);

  renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 300);
  camera.position.set(0, 10, 26);

  const ambient = new THREE.AmbientLight(0xffffff, 0.95);
  scene.add(ambient);
  const dirLight1 = new THREE.DirectionalLight(0xe0f2fe, 1.35);
  dirLight1.position.set(14, 22, 18);
  scene.add(dirLight1);
  const dirLight2 = new THREE.DirectionalLight(0xc7d2fe, 0.65);
  dirLight2.position.set(-16, -10, -14);
  scene.add(dirLight2);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = true;
  controls.enableZoom = true;
  controls.minDistance = 4;
  controls.maxDistance = 110;

  graphGroup = new THREE.Group();
  scene.add(graphGroup);

  buildThreeSceneContent();
  resetView();

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !renderer || !camera) return;
      const w = Math.max(100, Math.round(entry.contentRect.width));
      const h = Math.max(100, Math.round(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);
  }

  animateLoop();
}

function pickClaimAtPointer(clientX: number, clientY: number): string | null {
  const canvas = canvasRef.value;
  if (!canvas || !camera || pickableMeshes.length === 0) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObjects(pickableMeshes, false);
  const first = hits[0];
  if (first?.object?.userData?.claimId) {
    return String(first.object.userData.claimId);
  }
  return null;
}

function handlePointerDown(e: PointerEvent) {
  pointerDownPos = { x: e.clientX, y: e.clientY };
  targetFlyLookAt = null;
  targetFlyCamPos = null;
}

function handlePointerMove(e: PointerEvent) {
  if (!webglSupported.value || !renderer) return;
  const hitId = pickClaimAtPointer(e.clientX, e.clientY);
  if (hitId !== hoveredClaimId.value) {
    hoveredClaimId.value = hitId;
  }
}

function handlePointerUp(e: PointerEvent) {
  if (!pointerDownPos) return;
  const dist = Math.hypot(
    e.clientX - pointerDownPos.x,
    e.clientY - pointerDownPos.y,
  );
  pointerDownPos = null;
  if (dist > 6) return;

  const hitId = pickClaimAtPointer(e.clientX, e.clientY);
  if (hitId) {
    emit("select-claim", hitId);
  }
}

// Re-render Three.js meshes when data, filters, or styles change
watch(
  () => [
    layout.value,
    props.selectedClaimId,
    hoveredClaimId.value,
    props.showSynapses,
    props.showRegionHalos,
  ],
  () => {
    if (webglSupported.value) {
      buildThreeSceneContent();
    }
  },
);

watch(
  () => props.selectedClaimId,
  (nextId) => {
    if (nextId && webglSupported.value) {
      flyToClaim(nextId);
    }
  },
);

watch(
  () => props.partitionBy,
  () => {
    if (webglSupported.value) {
      resetView();
    }
  },
);

onMounted(() => {
  initThreeScene();
});

onBeforeUnmount(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
  if (controls) {
    controls.dispose();
    controls = null;
  }
  if (graphGroup) {
    clearGroupResources(graphGroup);
  }
  if (renderer) {
    renderer.dispose();
    renderer = null;
  }
  scene = null;
  camera = null;
  graphGroup = null;
});

// Fallback 2D coordinate helper for non-WebGL / jsdom environments
function projectFallbackX(x: number): number {
  return 440 + x * 11;
}

function projectFallbackY(z: number, y: number): number {
  return 260 + z * 8 - y * 4;
}

defineExpose({
  resetView,
  zoomIn: () => zoomStep(0.78),
  zoomOut: () => zoomStep(1.28),
  flyToClaim,
});
</script>

<template>
  <div
    ref="containerRef"
    class="spatial-graph-root"
    data-testid="neural-graph-canvas"
  >
    <!-- WebGL 3D Interactive Canvas -->
    <canvas
      v-if="webglSupported"
      ref="canvasRef"
      class="three-graph-canvas"
      :style="{ cursor: hoveredClaimId ? 'pointer' : 'grab' }"
      aria-label="3D Autonomous Memory Neural Graph"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
    />

    <!-- Projected Concise 3D Labels Overlay (LOD Filtered) -->
    <div v-if="webglSupported" class="spatial-labels-layer" aria-hidden="true">
      <div
        v-for="lbl in projectedLabels"
        :key="lbl.id"
        :class="[
          'projected-chip',
          lbl.kind === 'region' ? 'region-chip' : 'node-chip',
          { selected: lbl.selected, hiddenClaim: lbl.hiddenClaim },
        ]"
        :style="{
          left: `${lbl.x}px`,
          top: `${lbl.y}px`,
          '--chip-accent': lbl.colorHex,
        }"
      >
        {{ lbl.text }}
      </div>
    </div>

    <!-- Graceful Spatial 2D Fallback when WebGL Context is Unavailable (e.g., headless tests) -->
    <div
      v-else
      class="spatial-fallback-canvas"
      data-testid="neural-graph-fallback"
    >
      <svg
        class="fallback-svg"
        viewBox="0 0 880 520"
        preserveAspectRatio="xMidYMid meet"
      >
        <g v-if="showRegionHalos">
          <g v-for="reg in layout.regions" :key="reg.key">
            <circle
              :cx="projectFallbackX(reg.cx)"
              :cy="projectFallbackY(reg.cz, reg.cy)"
              :r="Math.max(32, reg.radius * 11)"
              :fill="reg.colorHex"
              fill-opacity="0.06"
              :stroke="reg.colorHex"
              stroke-opacity="0.32"
              stroke-dasharray="4 4"
            />
            <text
              :x="projectFallbackX(reg.cx)"
              :y="
                projectFallbackY(reg.cz, reg.cy) - Math.max(36, reg.radius * 11)
              "
              text-anchor="middle"
              class="fallback-region-title"
              :fill="reg.colorHex"
            >
              {{ reg.label }} ({{ reg.claimIds.length }})
            </text>
          </g>
        </g>

        <g v-if="showSynapses">
          <line
            v-for="edge in layout.edges"
            :key="edge.synapse.id"
            :x1="projectFallbackX(edge.source.x)"
            :y1="projectFallbackY(edge.source.z, edge.source.y)"
            :x2="projectFallbackX(edge.target.x)"
            :y2="projectFallbackY(edge.target.z, edge.target.y)"
            :stroke="edge.color"
            stroke-opacity="0.48"
            :stroke-width="Math.max(1.2, edge.synapse.weight * 2.4)"
            class="graph-edge"
            @click="emit('select-synapse', edge.synapse)"
          />
        </g>
      </svg>

      <button
        v-for="node in layout.nodes"
        :key="node.claim.id"
        type="button"
        :data-claim-id="node.claim.id"
        :class="[
          'spatial-fallback-node',
          {
            selected: selectedClaimId === node.claim.id,
            unverified: node.isUnverified,
            contested: node.isContested,
            hiddenClaim: node.isHidden,
          },
        ]"
        :style="{
          left: `${Math.max(6, Math.min(92, (projectFallbackX(node.x) / 880) * 100))}%`,
          top: `${Math.max(8, Math.min(92, (projectFallbackY(node.z, node.y) / 520) * 100))}%`,
          '--node-accent': node.color,
        }"
        :title="node.claim.statement"
        :aria-label="`Inspect neural memory: ${node.shortLabel}`"
        @click="emit('select-claim', node.claim.id)"
      >
        <span class="node-dot" />
        <span class="node-short-lbl">{{ node.shortLabel }}</span>
      </button>
    </div>

    <!-- Top-Left Spatial HUD: Hover Info & Camera Controls -->
    <div class="spatial-hud-top-left">
      <div
        class="camera-controls-bar"
        role="toolbar"
        aria-label="3D Graph Camera Controls"
      >
        <button
          id="graph-zoom-in-btn"
          type="button"
          class="hud-ctrl-btn"
          title="Zoom In"
          aria-label="Zoom In 3D Graph"
          @click="zoomStep(0.78)"
        >
          <AppIcon name="zoom-in" size="14" />
        </button>
        <button
          id="graph-zoom-out-btn"
          type="button"
          class="hud-ctrl-btn"
          title="Zoom Out"
          aria-label="Zoom Out 3D Graph"
          @click="zoomStep(1.28)"
        >
          <AppIcon name="zoom-out" size="14" />
        </button>
        <button
          id="graph-reset-view-btn"
          type="button"
          class="hud-ctrl-btn"
          title="Reset 3D Camera View"
          aria-label="Reset 3D Camera View"
          @click="resetView"
        >
          <AppIcon name="compass" size="14" />
          <span>Reset View</span>
        </button>
      </div>

      <div v-if="hoveredNode" class="hover-tooltip-pill">
        <span class="tooltip-region">{{ hoveredNode.regionLabel }}</span>
        <span class="tooltip-stmt">{{ hoveredNode.claim.statement }}</span>
      </div>
    </div>

    <div v-if="layout.nodes.length === 0" class="spatial-empty-banner">
      <AppIcon name="memory" size="20" />
      <span
        >No active memories yet — chat naturally to grow your 3D Neural
        Graph.</span
      >
    </div>
  </div>
</template>

<style scoped>
.spatial-graph-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 420px;
  overflow: hidden;
  background: radial-gradient(
    circle at 38% 46%,
    rgba(56, 189, 248, 0.08),
    rgba(79, 70, 229, 0.04) 45%,
    transparent 76%
  );
}

.three-graph-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
}

.spatial-labels-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 2;
}

.projected-chip {
  position: absolute;
  transform: translate(-50%, -100%);
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 500;
  white-space: nowrap;
  max-width: 185px;
  overflow: hidden;
  text-overflow: ellipsis;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.projected-chip.region-chip {
  font-size: 0.74rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--text-primary);
  background: var(--glass-surface-strong);
  border: 1px solid color-mix(in srgb, var(--chip-accent) 45%, transparent);
  box-shadow: var(--glass-shadow-sm);
}

.projected-chip.node-chip {
  color: var(--text-primary);
  background: var(--glass-surface);
  border: 1px solid var(--btn-surface-border);
}

.projected-chip.node-chip.selected {
  font-weight: 700;
  border-color: var(--accent-cyan);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.projected-chip.node-chip.hiddenClaim {
  opacity: 0.6;
  font-style: italic;
}

/* Fallback 2D Spatial Surface */
.spatial-fallback-canvas {
  position: relative;
  width: 100%;
  height: 100%;
}

.fallback-svg {
  width: 100%;
  height: 100%;
}

.fallback-region-title {
  font-size: 11px;
  font-weight: 700;
}

.spatial-fallback-node {
  position: absolute;
  transform: translate(-50%, -50%);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 999px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.73rem;
  font-weight: 600;
  box-shadow: var(--glass-shadow-sm);
  cursor: pointer;
}

.spatial-fallback-node .node-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--node-accent, var(--accent-cyan));
  flex-shrink: 0;
}

.spatial-fallback-node.selected {
  border-color: var(--accent-cyan);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.spatial-fallback-node.unverified,
.spatial-fallback-node.contested {
  border-style: dashed;
}

.spatial-fallback-node.hiddenClaim {
  opacity: 0.55;
}

.spatial-hud-top-left {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}

.camera-controls-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  pointer-events: auto;
}

.hud-ctrl-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 30px;
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color var(--transition-fast),
    border-color var(--transition-fast);
}

.hud-ctrl-btn:hover {
  background: var(--btn-surface-hover-bg);
  border-color: var(--btn-surface-hover-border);
}

.hover-tooltip-pill {
  max-width: 340px;
  padding: 8px 11px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.tooltip-region {
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--accent-cyan);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.tooltip-stmt {
  font-size: 0.8rem;
  color: var(--text-primary);
  line-height: 1.35;
}

.spatial-empty-banner {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 12px 18px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  color: var(--text-secondary);
  font-size: 0.86rem;
}
</style>
