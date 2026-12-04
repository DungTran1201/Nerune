<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type {
  ClaimSynapseRelType,
  GraphSourceDocumentNodeDTO,
  MemoryClaimDTO,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  MemoryTopicDTO,
  SpatialGraphRegionDTO,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import {
  computeDynamicCameraFraming,
  computeSpatialGraphLayout,
  SYNAPSE_EDGE_COLORS,
  SYNAPSE_REL_LABELS,
  type SpatialDocumentNode,
  type SpatialEdge,
  type SpatialNodePosition,
} from "../utils/spatial-graph-layout";

const props = withDefaults(
  defineProps<{
    topics: MemoryTopicDTO[];
    claims: MemoryClaimDTO[];
    synapses: MemorySynapseDTO[];
    documents?: GraphSourceDocumentNodeDTO[];
    regions?: SpatialGraphRegionDTO[];
    shortLabels?: Record<string, string>;
    claimEvidenceCounts?: Record<string, number>;
    partitionBy?: MemoryGraphPartitionMode;
    labelDensity?: MemoryGraphLabelDensity;
    showSynapses?: boolean;
    showRegionHalos?: boolean;
    showDocumentRoots?: boolean;
    hiddenSynapseTypes?: ClaimSynapseRelType[];
    selectedClaimId?: string | null;
    selectedDocumentId?: string | null;
    maxVisibleNodes?: number;
  }>(),
  {
    documents: () => [],
    regions: undefined,
    shortLabels: undefined,
    claimEvidenceCounts: undefined,
    partitionBy: "topic",
    labelDensity: "focused",
    showSynapses: true,
    showRegionHalos: true,
    showDocumentRoots: false,
    hiddenSynapseTypes: () => [],
    selectedClaimId: null,
    selectedDocumentId: null,
    maxVisibleNodes: 600,
  },
);

const emit = defineEmits<{
  (e: "select-claim", claimId: string): void;
  (e: "select-document", docId: string): void;
  (e: "select-synapse", synapse: MemorySynapseDTO): void;
  (e: "toggle-synapse-type", relType: ClaimSynapseRelType): void;
  (e: "toggle-document-roots"): void;
  (e: "exit-focus"): void;
}>();

const containerRef = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const webglSupported = ref(true);
const hoveredClaimId = ref<string | null>(null);
const hoveredDocumentId = ref<string | null>(null);
const hoveredSynapse = ref<SpatialEdge | null>(null);

interface ProjectedLabel {
  id: string;
  text: string;
  x: number;
  y: number;
  kind: "node" | "region" | "document";
  colorHex: string;
  selected: boolean;
  hiddenClaim: boolean;
  opacity: number;
}

const projectedLabels = ref<ProjectedLabel[]>([]);

const layout = computed(() =>
  computeSpatialGraphLayout({
    topics: props.topics,
    claims: props.claims,
    synapses: props.synapses,
    documents: props.documents,
    partitionBy: props.partitionBy,
    regions: props.regions,
    shortLabels: props.shortLabels,
    claimEvidenceCounts: props.claimEvidenceCounts,
    hiddenSynapseTypes: props.hiddenSynapseTypes,
    showDocumentRoots: props.showDocumentRoots,
    focusedClaimId: props.selectedClaimId,
    maxVisibleNodes: props.maxVisibleNodes,
  }),
);

const hoveredNode = computed<SpatialNodePosition | null>(() => {
  if (!hoveredClaimId.value) return null;
  return (
    layout.value.nodes.find((n) => n.claim.id === hoveredClaimId.value) ?? null
  );
});

const hoveredDocument = computed<SpatialDocumentNode | null>(() => {
  if (!hoveredDocumentId.value) return null;
  return (
    layout.value.documentNodes.find(
      (d) => d.document.id === hoveredDocumentId.value,
    ) ?? null
  );
});

const synapseTypeStats = computed(() => {
  const counts: Record<ClaimSynapseRelType, number> = {
    supports: 0,
    contradicts: 0,
    depends_on: 0,
    refines: 0,
    temporal_next: 0,
    co_occurs: 0,
  };
  const visibleClaimIds = new Set(layout.value.nodes.map((n) => n.claim.id));
  for (const s of props.synapses) {
    if (
      visibleClaimIds.has(s.sourceClaimId) &&
      visibleClaimIds.has(s.targetClaimId)
    ) {
      counts[s.relType] = (counts[s.relType] || 0) + 1;
    }
  }
  return (Object.keys(SYNAPSE_EDGE_COLORS) as ClaimSynapseRelType[]).map(
    (relType) => ({
      relType,
      label: SYNAPSE_REL_LABELS[relType],
      color: SYNAPSE_EDGE_COLORS[relType],
      count: counts[relType] || 0,
      hidden: props.hiddenSynapseTypes.includes(relType),
    }),
  );
});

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

// Picking & Animation caches
let activeSpheresMesh: THREE.InstancedMesh | null = null;
let activeInstanceClaimIds: string[] = [];
let dimmedSpheresMesh: THREE.InstancedMesh | null = null;
let dimmedInstanceClaimIds: string[] = [];
let documentSpheresMesh: THREE.InstancedMesh | null = null;
let documentInstanceIds: string[] = [];

interface AnimatedPulseLine {
  p0: THREE.Vector3;
  p2: THREE.Vector3;
  color: THREE.Color;
  speed: number;
  phase: number;
}
let activePulsePoints: THREE.Points | null = null;
let activePulseLines: AnimatedPulseLine[] = [];
let pulseClock = 0;
let hasAutoFittedInitial = false;
let lastFittedPartitionKey = "";

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const tempProjVec = new THREE.Vector3();
const tempMatrix = new THREE.Matrix4();
const tempPos = new THREE.Vector3();
const tempQuat = new THREE.Quaternion();
const tempScale = new THREE.Vector3();
const tempUp = new THREE.Vector3(0, 1, 0);

function clearGroupResources(group: THREE.Group) {
  const disposeObj = (obj: THREE.Object3D) => {
    for (const child of [...obj.children]) {
      disposeObj(child);
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
    if (typeof (mesh as THREE.InstancedMesh).dispose === "function") {
      (mesh as THREE.InstancedMesh).dispose();
    }
  };
  for (const child of [...group.children]) {
    group.remove(child);
    disposeObj(child);
  }
  activeSpheresMesh = null;
  activeInstanceClaimIds = [];
  dimmedSpheresMesh = null;
  dimmedInstanceClaimIds = [];
  documentSpheresMesh = null;
  documentInstanceIds = [];
  activePulsePoints = null;
  activePulseLines = [];
}

function applyDynamicCameraBounds() {
  if (!camera || !controls) return;
  const framing = computeDynamicCameraFraming(layout.value.boundingSphere, 48);
  controls.minDistance = framing.minDistance;
  controls.maxDistance = framing.maxDistance;
  if (Math.abs(camera.far - framing.farPlane) > 10) {
    camera.far = framing.farPlane;
    camera.updateProjectionMatrix();
  }
}

function buildThreeSceneContent() {
  if (!scene || !graphGroup) return;
  clearGroupResources(graphGroup);
  applyDynamicCameraBounds();

  const { regions, nodes, edges, documentNodes, documentEdges } = layout.value;
  const selId = props.selectedClaimId;
  const hovId = hoveredClaimId.value;
  const focusId = selId || hovId;

  const connectedToFocus = new Set<string>();
  if (focusId) {
    connectedToFocus.add(focusId);
    for (const e of edges) {
      if (e.source.claim.id === focusId)
        connectedToFocus.add(e.target.claim.id);
      if (e.target.claim.id === focusId)
        connectedToFocus.add(e.source.claim.id);
    }
  }

  // 1. Spatial Partition Halos (Region Domes & Equatorial Rings)
  if (props.showRegionHalos) {
    for (const reg of regions) {
      const regColor = new THREE.Color(reg.colorHex);
      const ringGeo = new THREE.RingGeometry(
        Math.max(0.6, reg.radius - 0.12),
        reg.radius,
        40,
      );
      const ringMat = new THREE.MeshBasicMaterial({
        color: regColor,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(reg.cx, reg.cy - reg.radius * 0.12, reg.cz);
      ringMesh.rotation.x = Math.PI / 2;
      graphGroup.add(ringMesh);

      const domeGeo = new THREE.IcosahedronGeometry(reg.radius, 1);
      const domeMat = new THREE.MeshBasicMaterial({
        color: regColor,
        wireframe: true,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
      });
      const domeMesh = new THREE.Mesh(domeGeo, domeMat);
      domeMesh.position.set(reg.cx, reg.cy, reg.cz);
      graphGroup.add(domeMesh);
    }
  }

  // 2. Instanced Neural Spheres (High-Contrast Tiered Scale, 2 Draw Calls Total)
  const activeBatch: Array<{
    node: SpatialNodePosition;
    scale: number;
    color: THREE.Color;
  }> = [];
  const dimmedBatch: Array<{
    node: SpatialNodePosition;
    scale: number;
    color: THREE.Color;
  }> = [];
  const coreRings: Array<{ node: SpatialNodePosition; scale: number }> = [];
  const stateHalos: Array<{
    node: SpatialNodePosition;
    scale: number;
    color: number;
  }> = [];

  for (const node of nodes) {
    const isSelected = node.claim.id === selId;
    const isHovered = node.claim.id === hovId;
    const isNeighbor = focusId ? connectedToFocus.has(node.claim.id) : true;
    const scale = node.radius * (isSelected ? 1.28 : isHovered ? 1.16 : 1);

    const c = new THREE.Color(node.color);
    if (isSelected) {
      c.lerp(new THREE.Color("#ffffff"), 0.25);
    } else if (node.tier === "core") {
      c.lerp(new THREE.Color("#ffffff"), 0.1);
    }

    if (node.isHidden || (focusId && !isNeighbor)) {
      dimmedBatch.push({ node, scale, color: c });
    } else {
      activeBatch.push({ node, scale, color: c });
    }

    if (node.tier === "core") {
      coreRings.push({ node, scale });
    }
    // Keep wireframe warning halos strictly for selected, hovered, or contested nodes
    // so large unverified document graphs stay clean and legible.
    if (isSelected || isHovered || node.isContested) {
      stateHalos.push({
        node,
        scale,
        color: isSelected ? 0x38bdf8 : isHovered ? 0xe0f2fe : 0xfb7185,
      });
    }
  }

  if (activeBatch.length > 0) {
    const sphereGeo = new THREE.SphereGeometry(1, 24, 18);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.26,
      metalness: 0.16,
      emissive: new THREE.Color(0x1e293b),
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.96,
    });
    const inst = new THREE.InstancedMesh(sphereGeo, mat, activeBatch.length);
    activeBatch.forEach((item, idx) => {
      tempPos.set(item.node.x, item.node.y, item.node.z);
      tempQuat.identity();
      tempScale.set(item.scale, item.scale, item.scale);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      inst.setMatrixAt(idx, tempMatrix);
      inst.setColorAt(idx, item.color);
      activeInstanceClaimIds.push(item.node.claim.id);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    graphGroup.add(inst);
    activeSpheresMesh = inst;
  }

  if (dimmedBatch.length > 0) {
    const sphereGeo = new THREE.SphereGeometry(1, 16, 12);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0.1,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const inst = new THREE.InstancedMesh(sphereGeo, mat, dimmedBatch.length);
    dimmedBatch.forEach((item, idx) => {
      tempPos.set(item.node.x, item.node.y, item.node.z);
      tempQuat.identity();
      tempScale.set(item.scale, item.scale, item.scale);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      inst.setMatrixAt(idx, tempMatrix);
      inst.setColorAt(idx, item.color);
      dimmedInstanceClaimIds.push(item.node.claim.id);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    graphGroup.add(inst);
    dimmedSpheresMesh = inst;
  }

  // Orbital rings for Tier-1 Core Hub claims
  if (coreRings.length > 0) {
    const torusGeo = new THREE.TorusGeometry(1.32, 0.045, 8, 32);
    const torusMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const inst = new THREE.InstancedMesh(torusGeo, torusMat, coreRings.length);
    coreRings.forEach((item, idx) => {
      tempPos.set(item.node.x, item.node.y, item.node.z);
      tempQuat.setFromEuler(new THREE.Euler(Math.PI / 2.6, idx * 0.5, 0));
      tempScale.set(item.scale, item.scale, item.scale);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      inst.setMatrixAt(idx, tempMatrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    graphGroup.add(inst);
  }

  // Epistemic / Selection state wireframe halos
  if (stateHalos.length > 0) {
    const haloGeo = new THREE.IcosahedronGeometry(1.38, 1);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const inst = new THREE.InstancedMesh(haloGeo, haloMat, stateHalos.length);
    stateHalos.forEach((item, idx) => {
      tempPos.set(item.node.x, item.node.y, item.node.z);
      tempQuat.identity();
      tempScale.set(item.scale, item.scale, item.scale);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      inst.setMatrixAt(idx, tempMatrix);
      inst.setColorAt(idx, new THREE.Color(item.color));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    graphGroup.add(inst);
  }

  // 3. Multi-Layer Straight Synapses + Directional Cones + Active Pulse Particles
  if (props.showSynapses && edges.length > 0) {
    const coOccursPositions: number[] = [];
    const semanticPositions: number[] = [];
    const semanticColors: number[] = [];
    const activePositions: number[] = [];
    const activeColors: number[] = [];
    const directedArrows: Array<{
      pos: THREE.Vector3;
      dir: THREE.Vector3;
      color: THREE.Color;
      scale: number;
    }> = [];

    const p0 = new THREE.Vector3();
    const p2 = new THREE.Vector3();

    for (const edge of edges) {
      const isActive =
        (Boolean(focusId) &&
          (edge.source.claim.id === focusId ||
            edge.target.claim.id === focusId)) ||
        hoveredSynapse.value?.synapse.id === edge.synapse.id;

      const isCoOccurs = edge.synapse.relType === "co_occurs";
      const col = new THREE.Color(edge.color);
      const weightBoost = 0.72 + (edge.synapse.weight ?? 0.7) * 0.28;
      col.multiplyScalar(weightBoost);

      if (isCoOccurs && !isActive) {
        coOccursPositions.push(
          edge.source.x,
          edge.source.y,
          edge.source.z,
          edge.target.x,
          edge.target.y,
          edge.target.z,
        );
        continue;
      }

      p0.set(edge.source.x, edge.source.y, edge.source.z);
      p2.set(edge.target.x, edge.target.y, edge.target.z);

      const targetPos = isActive ? activePositions : semanticPositions;
      const targetCol = isActive ? activeColors : semanticColors;
      targetPos.push(p0.x, p0.y, p0.z, p2.x, p2.y, p2.z);
      targetCol.push(col.r, col.g, col.b, col.r, col.g, col.b);

      if (
        isActive ||
        (!focusId && !isCoOccurs && directedArrows.length < 300)
      ) {
        const dir = p2.clone().sub(p0);
        const len = dir.length();
        if (len > 0.01) {
          dir.divideScalar(len);
          const arrowPos = new THREE.Vector3().lerpVectors(p0, p2, 0.72);
          directedArrows.push({
            pos: arrowPos,
            dir,
            color: new THREE.Color(edge.color),
            scale: isActive ? 0.34 : 0.22,
          });
        }
      }

      if (isActive && activePulseLines.length < 64) {
        activePulseLines.push({
          p0: p0.clone(),
          p2: p2.clone(),
          color: new THREE.Color(edge.color),
          speed: 0.45 + (edge.synapse.weight ?? 0.7) * 0.45,
          phase: (activePulseLines.length * 0.27) % 1,
        });
      }
    }

    if (coOccursPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(coOccursPositions, 3),
      );
      const mat = new THREE.LineBasicMaterial({
        color: 0x64748b,
        transparent: true,
        opacity: focusId ? 0.05 : 0.12,
        depthWrite: false,
      });
      graphGroup.add(new THREE.LineSegments(geo, mat));
    }

    if (semanticPositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(semanticPositions, 3),
      );
      geo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(semanticColors, 3),
      );
      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: focusId ? 0.2 : 0.62,
        depthWrite: false,
      });
      graphGroup.add(new THREE.LineSegments(geo, mat));
    }

    if (activePositions.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(activePositions, 3),
      );
      geo.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(activeColors, 3),
      );
      const mat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.96,
      });
      graphGroup.add(new THREE.LineSegments(geo, mat));
    }

    if (directedArrows.length > 0) {
      const coneGeo = new THREE.ConeGeometry(0.45, 1.35, 8);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: focusId ? 0.92 : 0.68,
      });
      const arrowInst = new THREE.InstancedMesh(
        coneGeo,
        coneMat,
        directedArrows.length,
      );
      directedArrows.forEach((a, idx) => {
        tempQuat.setFromUnitVectors(tempUp, a.dir);
        tempScale.set(a.scale, a.scale, a.scale);
        tempMatrix.compose(a.pos, tempQuat, tempScale);
        arrowInst.setMatrixAt(idx, tempMatrix);
        arrowInst.setColorAt(idx, a.color);
      });
      arrowInst.instanceMatrix.needsUpdate = true;
      if (arrowInst.instanceColor) arrowInst.instanceColor.needsUpdate = true;
      graphGroup.add(arrowInst);
    }

    if (activePulseLines.length > 0) {
      const pulsePositions = new Float32Array(activePulseLines.length * 3);
      const pulseColors = new Float32Array(activePulseLines.length * 3);
      activePulseLines.forEach((arc, i) => {
        pulsePositions[i * 3] = arc.p0.x;
        pulsePositions[i * 3 + 1] = arc.p0.y;
        pulsePositions[i * 3 + 2] = arc.p0.z;
        pulseColors[i * 3] = arc.color.r;
        pulseColors[i * 3 + 1] = arc.color.g;
        pulseColors[i * 3 + 2] = arc.color.b;
      });
      const pulseGeo = new THREE.BufferGeometry();
      pulseGeo.setAttribute(
        "position",
        new THREE.BufferAttribute(pulsePositions, 3),
      );
      pulseGeo.setAttribute("color", new THREE.BufferAttribute(pulseColors, 3));
      const pulseMat = new THREE.PointsMaterial({
        size: 0.55,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        sizeAttenuation: true,
      });
      activePulsePoints = new THREE.Points(pulseGeo, pulseMat);
      graphGroup.add(activePulsePoints);
    }
  }

  // 4. Optional Source Document Roots (smooth spheres + equatorial ring + straight amber tethers)
  if (
    props.showDocumentRoots &&
    !layout.value.isFocusedView &&
    documentNodes.length > 0
  ) {
    const docGeo = new THREE.SphereGeometry(1, 32, 24);
    const docMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.2,
      emissive: new THREE.Color(0x78350f),
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.94,
    });
    const docInst = new THREE.InstancedMesh(
      docGeo,
      docMat,
      documentNodes.length,
    );
    const ringGeo = new THREE.TorusGeometry(1.32, 0.045, 8, 32);
    ringGeo.rotateX(Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
    });
    const ringInst = new THREE.InstancedMesh(
      ringGeo,
      ringMat,
      documentNodes.length,
    );

    const selDocId = props.selectedDocumentId;
    const hovDocId = hoveredDocumentId.value;
    documentNodes.forEach((docNode, idx) => {
      const isSelected = docNode.document.id === selDocId;
      const isHovered = docNode.document.id === hovDocId;
      const sc = docNode.radius * (isSelected ? 1.24 : isHovered ? 1.14 : 1);
      tempPos.set(docNode.x, docNode.y, docNode.z);
      tempQuat.identity();
      tempScale.set(sc, sc, sc);
      tempMatrix.compose(tempPos, tempQuat, tempScale);
      docInst.setMatrixAt(idx, tempMatrix);
      ringInst.setMatrixAt(idx, tempMatrix);

      const c = new THREE.Color(docNode.color);
      if (isSelected) {
        c.lerp(new THREE.Color("#ffffff"), 0.28);
      } else if (isHovered) {
        c.lerp(new THREE.Color("#fef3c7"), 0.22);
      }
      docInst.setColorAt(idx, c);
      ringInst.setColorAt(
        idx,
        new THREE.Color(isSelected ? "#fde68a" : "#f59e0b"),
      );
      documentInstanceIds.push(docNode.document.id);
    });
    docInst.instanceMatrix.needsUpdate = true;
    if (docInst.instanceColor) docInst.instanceColor.needsUpdate = true;
    ringInst.instanceMatrix.needsUpdate = true;
    if (ringInst.instanceColor) ringInst.instanceColor.needsUpdate = true;
    graphGroup.add(docInst);
    graphGroup.add(ringInst);
    documentSpheresMesh = docInst;

    if (documentEdges.length > 0) {
      const tetherPos: number[] = [];
      for (const edge of documentEdges) {
        tetherPos.push(
          edge.source.x,
          edge.source.y,
          edge.source.z,
          edge.target.x,
          edge.target.y,
          edge.target.z,
        );
      }
      const tetherGeo = new THREE.BufferGeometry();
      tetherGeo.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(tetherPos, 3),
      );
      const tetherMat = new THREE.LineBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: selDocId || hovDocId ? 0.52 : 0.26,
        depthWrite: false,
      });
      graphGroup.add(new THREE.LineSegments(tetherGeo, tetherMat));
    }
  }
}

function updateProjectedLabels() {
  if (!camera || !containerRef.value || !renderer) return;
  const width = containerRef.value.clientWidth;
  const height = containerRef.value.clientHeight;
  if (width <= 0 || height <= 0) return;

  const { regions, nodes, edges, documentNodes } = layout.value;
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

  const regionHubIds = new Set<string>();
  const seenRegions = new Set<string>();
  for (const n of nodes) {
    if (!seenRegions.has(n.regionKey)) {
      seenRegions.add(n.regionKey);
      regionHubIds.add(n.claim.id);
    }
  }

  interface CandidateLabel extends ProjectedLabel {
    priority: number;
    dist: number;
  }
  const candidates: CandidateLabel[] = [];

  const projectPoint = (
    x: number,
    y: number,
    z: number,
  ): { sx: number; sy: number; dist: number } | null => {
    tempProjVec.set(x, y, z);
    const dist = camera!.position.distanceTo(tempProjVec);
    tempProjVec.project(camera!);
    if (tempProjVec.z > 1 || tempProjVec.z < -1) return null;
    const sx = (tempProjVec.x * 0.5 + 0.5) * width;
    const sy = (-tempProjVec.y * 0.5 + 0.5) * height;
    if (sx < 14 || sx > width - 14 || sy < 14 || sy > height - 14) return null;
    return { sx: Math.round(sx), sy: Math.round(sy), dist };
  };

  // Region zone labels (capped & sorted by region size so major topics win)
  if (props.showRegionHalos) {
    const sortedRegions = [...regions]
      .sort((a, b) => b.claimIds.length - a.claimIds.length)
      .slice(0, 28);
    for (const reg of sortedRegions) {
      const proj = projectPoint(reg.cx, reg.cy + reg.radius * 0.85, reg.cz);
      if (!proj) continue;
      candidates.push({
        id: `reg:${reg.key}`,
        text: `${reg.label} (${reg.claimIds.length})`,
        x: proj.sx,
        y: proj.sy,
        kind: "region",
        colorHex: reg.colorHex,
        selected: false,
        hiddenClaim: false,
        opacity: 0.9,
        priority: 450 + Math.min(200, reg.claimIds.length * 4),
        dist: proj.dist,
      });
    }
  }

  // Node labels
  let balancedBudget = 22;
  for (const node of nodes) {
    const isSelected = node.claim.id === selId;
    const isHovered = node.claim.id === hovId;
    const isAdjacent = adjacentSet.has(node.claim.id);
    const isHub = regionHubIds.has(node.claim.id) || node.tier === "core";

    const shouldShow =
      props.labelDensity === "all" ||
      isSelected ||
      isHovered ||
      isAdjacent ||
      (props.labelDensity === "focused" && isHub && nodes.length <= 160) ||
      (props.labelDensity === "balanced" && (isHub || balancedBudget > 0));

    if (!shouldShow) continue;
    const proj = projectPoint(node.x, node.y + node.radius + 0.4, node.z);
    if (!proj) continue;

    if (!isSelected && !isHovered && !isAdjacent && !isHub) {
      balancedBudget -= 1;
    }

    const priority =
      isSelected || isHovered
        ? 980
        : isAdjacent
          ? 760
          : node.tier === "core"
            ? 620
            : isHub
              ? 480
              : 200 + Math.round(node.importanceScore * 100);

    candidates.push({
      id: `node:${node.claim.id}`,
      text: node.shortLabel,
      x: proj.sx,
      y: proj.sy,
      kind: "node",
      colorHex: node.color,
      selected: isSelected || isHovered,
      hiddenClaim: node.isHidden,
      opacity:
        isSelected || isHovered
          ? 1
          : Math.max(0.58, Math.min(0.95, 1.18 - proj.dist / 160)),
      priority,
      dist: proj.dist,
    });
  }

  // Source Document labels (when toggled ON in Global View)
  if (
    props.showDocumentRoots &&
    !layout.value.isFocusedView &&
    documentNodes.length > 0
  ) {
    let docBudget = props.labelDensity === "all" ? documentNodes.length : 14;
    for (const docNode of documentNodes) {
      const isSelected = docNode.document.id === props.selectedDocumentId;
      const isHovered = docNode.document.id === hoveredDocumentId.value;
      if (!isSelected && !isHovered && docBudget <= 0) continue;
      const proj = projectPoint(
        docNode.x,
        docNode.y + docNode.radius + 0.5,
        docNode.z,
      );
      if (!proj) continue;
      if (!isSelected && !isHovered) docBudget -= 1;
      candidates.push({
        id: `doc:${docNode.document.id}`,
        text: docNode.label,
        x: proj.sx,
        y: proj.sy,
        kind: "document",
        colorHex: docNode.color,
        selected: isSelected || isHovered,
        hiddenClaim: false,
        opacity: isSelected || isHovered ? 1 : 0.88,
        priority: isSelected || isHovered ? 970 : 410,
        dist: proj.dist,
      });
    }
  }

  // Sort by priority desc, then closer camera distance
  candidates.sort((a, b) => b.priority - a.priority || a.dist - b.dist);

  // Screen-space AABB collision culling so chips never stack illegibly
  const acceptedBoxes: Array<{ l: number; t: number; r: number; b: number }> =
    [];
  const nextLabels: ProjectedLabel[] = [];
  let regionLabelCount = 0;

  for (const cand of candidates) {
    if (cand.kind === "region" && regionLabelCount >= 16) continue;
    if (nextLabels.length >= 44 && !cand.selected) continue;

    const estW = Math.min(188, cand.text.length * 6.8 + 22);
    const estH = 24;
    const pad = cand.selected ? 2 : 6;
    const box = {
      l: cand.x - estW * 0.5 - pad,
      r: cand.x + estW * 0.5 + pad,
      t: cand.y - estH - pad,
      b: cand.y + pad,
    };

    const overlaps = acceptedBoxes.some(
      (b) => !(box.r < b.l || box.l > b.r || box.b < b.t || box.t > b.b),
    );
    if (overlaps && !cand.selected) continue;

    acceptedBoxes.push(box);
    if (cand.kind === "region") regionLabelCount += 1;
    nextLabels.push({
      id: cand.id,
      text: cand.text,
      x: cand.x,
      y: cand.y,
      kind: cand.kind,
      colorHex: cand.colorHex,
      selected: cand.selected,
      hiddenClaim: cand.hiddenClaim,
      opacity: cand.opacity,
    });
  }

  projectedLabels.value = nextLabels;
}

function flyToPoint(x: number, y: number, z: number, nodeRadius: number) {
  if (!camera || !controls) return;
  targetFlyLookAt = new THREE.Vector3(x, y, z);
  const offsetDir = camera.position.clone().sub(controls.target).normalize();
  if (offsetDir.lengthSq() < 0.01) {
    offsetDir.set(0.35, 0.25, 0.9).normalize();
  }
  const idealDist = Math.max(7, Math.min(28, nodeRadius * 13));
  const currentDist = controls.target.distanceTo(camera.position);
  const desiredDist = Math.min(currentDist, idealDist);
  targetFlyCamPos = targetFlyLookAt
    .clone()
    .addScaledVector(offsetDir, Math.max(6, desiredDist));
}

function flyToClaim(claimId: string) {
  const node = layout.value.nodes.find((n) => n.claim.id === claimId);
  if (!node) return;
  flyToPoint(node.x, node.y, node.z, node.radius);
}

function resetView() {
  if (!camera || !controls) return;
  const framing = computeDynamicCameraFraming(layout.value.boundingSphere, 48);
  controls.minDistance = framing.minDistance;
  controls.maxDistance = framing.maxDistance;
  camera.far = framing.farPlane;
  camera.updateProjectionMatrix();

  targetFlyLookAt = new THREE.Vector3(
    framing.target.x,
    framing.target.y,
    framing.target.z,
  );
  targetFlyCamPos = new THREE.Vector3(
    framing.position.x,
    framing.position.y,
    framing.position.z,
  );
}

function zoomStep(factor: number) {
  if (!camera || !controls) return;
  targetFlyLookAt = null;
  targetFlyCamPos = null;
  applyDynamicCameraBounds();
  const dir = camera.position.clone().sub(controls.target);
  const nextDist = Math.max(
    controls.minDistance,
    Math.min(controls.maxDistance, dir.length() * factor),
  );
  dir.setLength(nextDist);
  camera.position.copy(controls.target).add(dir);
}

function animateLoop() {
  if (!renderer || !scene || !camera || !controls) return;
  rafId = requestAnimationFrame(animateLoop);

  if (targetFlyLookAt && targetFlyCamPos) {
    controls.target.lerp(targetFlyLookAt, 0.1);
    camera.position.lerp(targetFlyCamPos, 0.1);
    if (
      controls.target.distanceTo(targetFlyLookAt) < 0.08 &&
      camera.position.distanceTo(targetFlyCamPos) < 0.15
    ) {
      targetFlyLookAt = null;
      targetFlyCamPos = null;
    }
  }

  // Animate pulse particles along straight active synapses
  if (activePulsePoints && activePulseLines.length > 0) {
    pulseClock += 0.016;
    const posAttr = activePulsePoints.geometry.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    const temp = new THREE.Vector3();
    for (let i = 0; i < activePulseLines.length; i++) {
      const line = activePulseLines[i]!;
      const t = (pulseClock * line.speed + line.phase) % 1;
      temp.lerpVectors(line.p0, line.p2, t);
      posAttr.setXYZ(i, temp.x, temp.y, temp.z);
    }
    posAttr.needsUpdate = true;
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
  camera = new THREE.PerspectiveCamera(48, width / height, 0.2, 2400);
  camera.position.set(0, 14, 34);

  const ambient = new THREE.AmbientLight(0xffffff, 0.92);
  scene.add(ambient);
  const dirLight1 = new THREE.DirectionalLight(0xe0f2fe, 1.35);
  dirLight1.position.set(22, 34, 24);
  scene.add(dirLight1);
  const dirLight2 = new THREE.DirectionalLight(0xc7d2fe, 0.65);
  dirLight2.position.set(-24, -14, -20);
  scene.add(dirLight2);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = true;
  controls.enableZoom = true;
  controls.minDistance = 2.5;
  controls.maxDistance = 400;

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

function pickEntityAtPointer(
  clientX: number,
  clientY: number,
): {
  claimId: string | null;
  documentId: string | null;
  synapse: SpatialEdge | null;
} {
  const canvas = canvasRef.value;
  if (!canvas || !camera) {
    return { claimId: null, documentId: null, synapse: null };
  }
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { claimId: null, documentId: null, synapse: null };
  }

  pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);

  // 1. Active & Dimmed Claim Spheres + Optional Source Document Spheres
  const candidates: Array<{
    dist: number;
    claimId?: string;
    documentId?: string;
  }> = [];
  if (activeSpheresMesh) {
    const hits = raycaster.intersectObject(activeSpheresMesh, false);
    if (hits[0] && hits[0].instanceId !== undefined) {
      const cid = activeInstanceClaimIds[hits[0].instanceId];
      if (cid) candidates.push({ dist: hits[0].distance, claimId: cid });
    }
  }
  if (dimmedSpheresMesh) {
    const hits = raycaster.intersectObject(dimmedSpheresMesh, false);
    if (hits[0] && hits[0].instanceId !== undefined) {
      const cid = dimmedInstanceClaimIds[hits[0].instanceId];
      if (cid) candidates.push({ dist: hits[0].distance, claimId: cid });
    }
  }
  if (documentSpheresMesh) {
    const hits = raycaster.intersectObject(documentSpheresMesh, false);
    if (hits[0] && hits[0].instanceId !== undefined) {
      const did = documentInstanceIds[hits[0].instanceId];
      if (did) candidates.push({ dist: hits[0].distance, documentId: did });
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => a.dist - b.dist);
    const closest = candidates[0]!;
    return {
      claimId: closest.claimId ?? null,
      documentId: closest.documentId ?? null,
      synapse: null,
    };
  }

  // 2. Screen-space proximity picking for non-co_occurs / highlighted Synapses
  if (props.showSynapses && layout.value.edges.length > 0) {
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    let bestEdge: SpatialEdge | null = null;
    let bestDistSq = 49; // 7px threshold

    for (const edge of layout.value.edges) {
      if (
        edge.synapse.relType === "co_occurs" &&
        edge.source.claim.id !== props.selectedClaimId &&
        edge.target.claim.id !== props.selectedClaimId
      ) {
        continue;
      }
      vA.set(edge.source.x, edge.source.y, edge.source.z).project(camera);
      vB.set(edge.target.x, edge.target.y, edge.target.z).project(camera);
      if (vA.z > 1 || vB.z > 1) continue;

      const ax = (vA.x * 0.5 + 0.5) * rect.width;
      const ay = (-vA.y * 0.5 + 0.5) * rect.height;
      const bx = (vB.x * 0.5 + 0.5) * rect.width;
      const by = (-vB.y * 0.5 + 0.5) * rect.height;

      const abx = bx - ax;
      const aby = by - ay;
      const lenSq = abx * abx + aby * aby;
      if (lenSq < 1) continue;
      const t = Math.max(
        0,
        Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq),
      );
      const projX = ax + t * abx;
      const projY = ay + t * aby;
      const dSq = (px - projX) ** 2 + (py - projY) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestEdge = edge;
      }
    }
    if (bestEdge) {
      return { claimId: null, documentId: null, synapse: bestEdge };
    }
  }

  return { claimId: null, documentId: null, synapse: null };
}

function handlePointerDown(e: PointerEvent) {
  pointerDownPos = { x: e.clientX, y: e.clientY };
  targetFlyLookAt = null;
  targetFlyCamPos = null;
}

function handlePointerMove(e: PointerEvent) {
  if (!webglSupported.value || !renderer) return;
  const hit = pickEntityAtPointer(e.clientX, e.clientY);
  if (hit.claimId !== hoveredClaimId.value) {
    hoveredClaimId.value = hit.claimId;
  }
  if (hit.documentId !== hoveredDocumentId.value) {
    hoveredDocumentId.value = hit.documentId;
  }
  if (hit.synapse?.synapse.id !== hoveredSynapse.value?.synapse.id) {
    hoveredSynapse.value = hit.synapse;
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

  const hit = pickEntityAtPointer(e.clientX, e.clientY);
  if (hit.claimId) {
    emit("select-claim", hit.claimId);
    return;
  }
  if (hit.documentId) {
    emit("select-document", hit.documentId);
    return;
  }
  if (hit.synapse) {
    emit("select-synapse", hit.synapse.synapse);
    return;
  }
  if (layout.value.isFocusedView) {
    emit("exit-focus");
  }
}

watch(
  () => [
    layout.value,
    props.selectedClaimId,
    props.selectedDocumentId,
    hoveredClaimId.value,
    hoveredDocumentId.value,
    hoveredSynapse.value?.synapse.id,
    props.showSynapses,
    props.showRegionHalos,
    props.showDocumentRoots,
  ],
  () => {
    if (!webglSupported.value) return;
    buildThreeSceneContent();

    const curNodes = layout.value.nodes.length;
    const partKey = `${props.partitionBy}:${props.selectedClaimId ?? "global"}:${layout.value.regions.length}:${curNodes}:${layout.value.documentNodes.length}`;
    if (
      curNodes > 0 &&
      (!hasAutoFittedInitial || partKey !== lastFittedPartitionKey)
    ) {
      hasAutoFittedInitial = true;
      lastFittedPartitionKey = partKey;
      resetView();
    }
  },
);

watch(
  () => props.partitionBy,
  () => {
    if (webglSupported.value) {
      lastFittedPartitionKey = "";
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
  zoomIn: () => zoomStep(0.72),
  zoomOut: () => zoomStep(1.38),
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
      :style="{
        cursor:
          hoveredClaimId || hoveredDocumentId || hoveredSynapse
            ? 'pointer'
            : 'grab',
      }"
      aria-label="3D Autonomous Memory Neural Graph"
      @pointerdown="handlePointerDown"
      @pointermove="handlePointerMove"
      @pointerup="handlePointerUp"
    />

    <!-- Projected Concise 3D Labels Overlay (Collision-Culled & LOD Filtered) -->
    <div v-if="webglSupported" class="spatial-labels-layer" aria-hidden="true">
      <div
        v-for="lbl in projectedLabels"
        :key="lbl.id"
        :class="[
          'projected-chip',
          lbl.kind === 'region'
            ? 'region-chip'
            : lbl.kind === 'document'
              ? 'document-chip'
              : 'node-chip',
          { selected: lbl.selected, hiddenClaim: lbl.hiddenClaim },
        ]"
        :style="{
          left: `${lbl.x}px`,
          top: `${lbl.y}px`,
          opacity: lbl.opacity,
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
            :stroke-opacity="edge.synapse.relType === 'co_occurs' ? 0.22 : 0.68"
            :stroke-width="Math.max(1.2, edge.synapse.weight * 2.4)"
            class="graph-edge"
            @click="emit('select-synapse', edge.synapse)"
          />
        </g>

        <g v-if="showDocumentRoots && !layout.isFocusedView">
          <line
            v-for="dEdge in layout.documentEdges"
            :key="`${dEdge.documentId}:${dEdge.claimId}`"
            :x1="projectFallbackX(dEdge.source.x)"
            :y1="projectFallbackY(dEdge.source.z, dEdge.source.y)"
            :x2="projectFallbackX(dEdge.target.x)"
            :y2="projectFallbackY(dEdge.target.z, dEdge.target.y)"
            stroke="#f59e0b"
            stroke-opacity="0.48"
            stroke-dasharray="4 3"
            stroke-width="1.3"
          />
        </g>
      </svg>

      <button
        v-for="docNode in showDocumentRoots && !layout.isFocusedView
          ? layout.documentNodes
          : []"
        :key="docNode.document.id"
        type="button"
        :data-document-id="docNode.document.id"
        :class="[
          'spatial-fallback-node',
          'doc-node',
          { selected: selectedDocumentId === docNode.document.id },
        ]"
        :style="{
          left: `${Math.max(6, Math.min(92, (projectFallbackX(docNode.x) / 880) * 100))}%`,
          top: `${Math.max(8, Math.min(92, (projectFallbackY(docNode.z, docNode.y) / 520) * 100))}%`,
          '--node-accent': docNode.color,
        }"
        :title="docNode.document.displayName"
        :aria-label="`Inspect source document: ${docNode.document.displayName}`"
        @click="emit('select-document', docNode.document.id)"
      >
        <span class="node-dot" />
        <span class="node-short-lbl">{{ docNode.label }}</span>
      </button>

      <button
        v-for="node in layout.nodes"
        :key="node.claim.id"
        type="button"
        :data-claim-id="node.claim.id"
        :class="[
          'spatial-fallback-node',
          `tier-${node.tier}`,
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
          @click="zoomStep(0.72)"
        >
          <AppIcon name="zoom-in" size="14" />
        </button>
        <button
          id="graph-zoom-out-btn"
          type="button"
          class="hud-ctrl-btn"
          title="Zoom Out"
          aria-label="Zoom Out 3D Graph"
          @click="zoomStep(1.38)"
        >
          <AppIcon name="zoom-out" size="14" />
        </button>
        <button
          id="graph-reset-view-btn"
          type="button"
          class="hud-ctrl-btn"
          title="Fit & Reset 3D Camera View"
          aria-label="Reset 3D Camera View"
          @click="resetView"
        >
          <AppIcon name="compass" size="14" />
          <span>Fit View</span>
        </button>
        <button
          v-if="!layout.isFocusedView"
          id="toggle-document-roots-hud-btn"
          type="button"
          :class="['hud-ctrl-btn', { active: showDocumentRoots }]"
          :aria-pressed="showDocumentRoots"
          :title="
            showDocumentRoots
              ? 'Hide Source Document Nodes in Graph'
              : 'Show Source Document Nodes in Graph'
          "
          aria-label="Toggle Source Documents in Graph"
          @click="emit('toggle-document-roots')"
        >
          <AppIcon name="file-text" size="14" />
          <span>
            Source Docs{{
              props.documents.length > 0 ? ` (${props.documents.length})` : ""
            }}
          </span>
        </button>
        <button
          v-if="layout.isFocusedView"
          id="exit-focus-mode-btn"
          type="button"
          class="hud-ctrl-btn exit-focus-btn"
          title="Exit Focus Mode and Return to Global Neural Graph (Esc)"
          aria-label="Back to Global Graph"
          @click="emit('exit-focus')"
        >
          <AppIcon name="layers" size="14" />
          <span>Global Graph ({{ layout.nodes.length - 1 }} linked)</span>
        </button>
      </div>

      <div v-if="hoveredNode" class="hover-tooltip-pill">
        <span class="tooltip-region">
          {{ hoveredNode.regionLabel }} · {{ hoveredNode.tier }} ·
          {{ hoveredNode.degree }} links
        </span>
        <span class="tooltip-stmt">{{ hoveredNode.claim.statement }}</span>
      </div>

      <div v-else-if="hoveredDocument" class="hover-tooltip-pill">
        <span class="tooltip-region" :style="{ color: hoveredDocument.color }">
          Source Document · {{ hoveredDocument.document.mediaKind }} ·
          {{ hoveredDocument.claimIds.length }} claims
        </span>
        <span class="tooltip-stmt">{{
          hoveredDocument.document.displayName
        }}</span>
      </div>

      <div v-else-if="hoveredSynapse" class="hover-tooltip-pill">
        <span class="tooltip-region" :style="{ color: hoveredSynapse.color }">
          Synapse · {{ SYNAPSE_REL_LABELS[hoveredSynapse.synapse.relType] }} ({{
            Math.round(hoveredSynapse.synapse.weight * 100)
          }}%)
        </span>
        <span class="tooltip-stmt">
          {{ hoveredSynapse.source.shortLabel }} →
          {{ hoveredSynapse.target.shortLabel }}
        </span>
      </div>
    </div>

    <!-- Bottom-Left Synapse Color Legend & Interactive Filter Bar -->
    <div
      v-if="showSynapses && props.synapses.length > 0"
      class="synapse-legend-hud"
      role="group"
      aria-label="Synapse Relationship Filter Legend"
    >
      <button
        v-for="item in synapseTypeStats"
        :key="item.relType"
        :id="`synapse-legend-${item.relType}`"
        type="button"
        :class="['legend-pill', { muted: item.hidden || item.count === 0 }]"
        :aria-pressed="!item.hidden"
        :title="`Toggle ${item.label} synapses (${item.count})`"
        @click="emit('toggle-synapse-type', item.relType)"
      >
        <span class="legend-swatch" :style="{ backgroundColor: item.color }" />
        <span class="legend-name">{{ item.label }}</span>
        <span class="legend-cnt">{{ item.count }}</span>
      </button>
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

.projected-chip.document-chip {
  border-color: rgba(245, 158, 11, 0.55);
  color: #fde68a;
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

.spatial-fallback-node.tier-core {
  padding: 5px 11px;
  font-size: 0.78rem;
  border-color: var(--accent-cyan);
}

.spatial-fallback-node.tier-leaf {
  padding: 3px 7px;
  font-size: 0.69rem;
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

.hud-ctrl-btn.exit-focus-btn,
.hud-ctrl-btn.active {
  background: var(--btn-info-bg);
  border-color: var(--btn-info-border);
  color: var(--btn-info-fg);
}

.spatial-fallback-node.doc-node {
  border-color: rgba(245, 158, 11, 0.65);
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

.synapse-legend-hud {
  position: absolute;
  left: 14px;
  bottom: 14px;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-width: calc(100% - 390px);
  padding: 6px 8px;
  border-radius: var(--radius-md);
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow-sm);
}

.legend-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.71rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    opacity var(--transition-fast),
    border-color var(--transition-fast);
}

.legend-pill:hover {
  border-color: var(--btn-surface-hover-border);
}

.legend-pill.muted {
  opacity: 0.42;
  text-decoration: line-through;
}

.legend-swatch {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.legend-cnt {
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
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
