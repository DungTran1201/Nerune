<script setup lang="ts">
import { computed, ref } from "vue";
import type {
  MemoryClaimDTO,
  MemorySynapseDTO,
  MemoryTopicDTO,
} from "@vrm/platform-contracts";

const props = withDefaults(
  defineProps<{
    topics: MemoryTopicDTO[];
    claims: MemoryClaimDTO[];
    synapses: MemorySynapseDTO[];
    selectedClaimId?: string | null;
    maxVisibleNodes?: number;
  }>(),
  {
    selectedClaimId: null,
    maxVisibleNodes: 60,
  },
);

const emit = defineEmits<{
  (e: "select-claim", claimId: string): void;
  (e: "select-synapse", synapse: MemorySynapseDTO): void;
}>();

const zoom = ref(1);
const panX = ref(0);
const panY = ref(0);
const isDragging = ref(false);
const dragStart = ref({ x: 0, y: 0 });

const DOMAIN_COLORS: Record<string, string> = {
  identity: "#6366f1",
  preference: "#ec4899",
  fact: "#0ea5e9",
  habit: "#10b981",
  goal: "#f59e0b",
  constraint: "#ef4444",
  relationship: "#8b5cf6",
  skill_context: "#3b82f6",
  episode: "#14b8a6",
};

const EDGE_COLORS: Record<string, string> = {
  contradicts: "#ef4444",
  temporal_next: "#f59e0b",
  supports: "#10b981",
  refines: "#3b82f6",
  depends_on: "#8b5cf6",
  co_occurs: "#94a3b8",
};

const topicMap = computed(() => {
  const map = new Map<string, MemoryTopicDTO>();
  for (const t of props.topics) {
    map.set(t.id, t);
  }
  return map;
});

const visibleClaims = computed(() =>
  props.claims.slice(0, props.maxVisibleNodes),
);

const degreeMap = computed(() => {
  const map = new Map<string, number>();
  for (const s of props.synapses) {
    map.set(s.sourceClaimId, (map.get(s.sourceClaimId) || 0) + 1);
    map.set(s.targetClaimId, (map.get(s.targetClaimId) || 0) + 1);
  }
  return map;
});

interface PositionedNode {
  claim: MemoryClaimDTO;
  topic: MemoryTopicDTO | null;
  x: number;
  y: number;
  radius: number;
  color: string;
  isUnverified: boolean;
  isHidden: boolean;
}

const positionedNodes = computed<PositionedNode[]>(() => {
  const list = [...visibleClaims.value].sort(
    (a, b) =>
      (degreeMap.value.get(b.id) || 0) - (degreeMap.value.get(a.id) || 0),
  );
  const cx = 420;
  const cy = 240;

  return list.map((claim, index) => {
    let x = cx;
    let y = cy;
    if (index > 0 || list.length > 1) {
      const ring = index === 0 ? 0 : index <= 8 ? 1 : index <= 24 ? 2 : 3;
      const ringRadius =
        ring === 0 ? 0 : ring === 1 ? 105 : ring === 2 ? 175 : 230;
      const ringStart = ring === 1 ? 1 : ring === 2 ? 9 : 25;
      const ringCap =
        ring === 1
          ? Math.min(8, Math.max(1, list.length - 1))
          : ring === 2
            ? Math.min(16, Math.max(1, list.length - 9))
            : Math.max(1, list.length - 25);
      const posInRing = index - ringStart;
      const angle =
        ring === 0
          ? 0
          : (posInRing / ringCap) * Math.PI * 2 - Math.PI / 2 + ring * 0.35;
      x = Math.round((cx + Math.cos(angle) * ringRadius) * 10) / 10;
      y = Math.round((cy + Math.sin(angle) * ringRadius * 0.84) * 10) / 10;
    }

    const topic = topicMap.value.get(claim.topicId) ?? null;
    const deg = degreeMap.value.get(claim.id) || 0;
    const radius = Math.min(
      24,
      13 + Math.round(claim.importance * 6) + Math.min(5, deg),
    );
    return {
      claim,
      topic,
      x,
      y,
      radius,
      color: DOMAIN_COLORS[topic?.domainKind || "fact"] || "#6366f1",
      isUnverified: claim.trustState !== "corroborated",
      isHidden: claim.visibilityScope === "user_private",
    };
  });
});

const nodePositionMap = computed(() => {
  const map = new Map<string, PositionedNode>();
  for (const pn of positionedNodes.value) {
    map.set(pn.claim.id, pn);
  }
  return map;
});

const renderedEdges = computed(() => {
  const edges: Array<{
    synapse: MemorySynapseDTO;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    mx: number;
    my: number;
    color: string;
    dashed: boolean;
  }> = [];

  for (const syn of props.synapses) {
    const src = nodePositionMap.value.get(syn.sourceClaimId);
    const tgt = nodePositionMap.value.get(syn.targetClaimId);
    if (!src || !tgt) continue;
    edges.push({
      synapse: syn,
      x1: src.x,
      y1: src.y,
      x2: tgt.x,
      y2: tgt.y,
      mx: (src.x + tgt.x) / 2,
      my: (src.y + tgt.y) / 2,
      color: EDGE_COLORS[syn.relType] || "#94a3b8",
      dashed: syn.relType === "contradicts" || syn.relType === "temporal_next",
    });
  }
  return edges;
});

function zoomIn() {
  zoom.value = Math.min(2.2, Math.round((zoom.value + 0.2) * 10) / 10);
}

function zoomOut() {
  zoom.value = Math.max(0.5, Math.round((zoom.value - 0.2) * 10) / 10);
}

function resetViewport() {
  zoom.value = 1;
  panX.value = 0;
  panY.value = 0;
}

function onPointerDown(ev: MouseEvent) {
  if ((ev.target as HTMLElement)?.closest(".graph-node-group")) return;
  isDragging.value = true;
  dragStart.value = { x: ev.clientX - panX.value, y: ev.clientY - panY.value };
}

function onPointerMove(ev: MouseEvent) {
  if (!isDragging.value) return;
  panX.value = ev.clientX - dragStart.value.x;
  panY.value = ev.clientY - dragStart.value.y;
}

function onPointerUp() {
  isDragging.value = false;
}

function shortLabel(text: string): string {
  const clean = text.trim();
  return clean.length > 22 ? `${clean.slice(0, 20)}…` : clean;
}
</script>

<template>
  <div class="neural-graph-shell" data-testid="neural-graph-canvas">
    <div class="graph-toolbar">
      <div class="graph-legend">
        <span class="legend-item">
          <span class="legend-dot solid"></span> Corroborated Claim
        </span>
        <span class="legend-item">
          <span class="legend-dot dashed"></span> Unverified / Contested
        </span>
        <span class="readonly-pill">Read-Only Projection</span>
        <span v-if="claims.length > maxVisibleNodes" class="node-cap-badge">
          Showing top {{ visibleClaims.length }} of {{ claims.length }} claims
        </span>
      </div>
      <div class="viewport-controls">
        <button type="button" class="vp-btn" title="Zoom Out" @click="zoomOut">
          −
        </button>
        <span class="zoom-readout">{{ Math.round(zoom * 100) }}%</span>
        <button type="button" class="vp-btn" title="Zoom In" @click="zoomIn">
          +
        </button>
        <button
          type="button"
          class="vp-btn"
          title="Reset Viewport"
          @click="resetViewport"
        >
          Reset
        </button>
      </div>
    </div>

    <div v-if="visibleClaims.length === 0" class="graph-empty-state">
      <p>No active claims available to project on the knowledge graph.</p>
    </div>

    <svg
      v-else
      class="graph-svg"
      viewBox="0 0 840 480"
      @mousedown="onPointerDown"
      @mousemove="onPointerMove"
      @mouseup="onPointerUp"
      @mouseleave="onPointerUp"
    >
      <g
        :transform="`translate(${panX}, ${panY}) translate(420, 240) scale(${zoom}) translate(-420, -240)`"
      >
        <g
          v-for="edge in renderedEdges"
          :key="edge.synapse.id"
          class="graph-edge-group"
          @click.stop="emit('select-synapse', edge.synapse)"
        >
          <line
            :x1="edge.x1"
            :y1="edge.y1"
            :x2="edge.x2"
            :y2="edge.y2"
            :stroke="edge.color"
            :stroke-width="Math.max(1.4, edge.synapse.weight * 2.8)"
            :stroke-dasharray="edge.dashed ? '5,4' : undefined"
            stroke-opacity="0.72"
          />
          <text
            :x="edge.mx"
            :y="edge.my - 4"
            text-anchor="middle"
            class="edge-label"
          >
            {{ edge.synapse.relType }}
          </text>
        </g>

        <g
          v-for="node in positionedNodes"
          :key="node.claim.id"
          class="graph-node-group"
          :data-claim-id="node.claim.id"
          @click.stop="emit('select-claim', node.claim.id)"
        >
          <circle
            v-if="selectedClaimId === node.claim.id"
            :cx="node.x"
            :cy="node.y"
            :r="node.radius + 6"
            fill="none"
            :stroke="node.color"
            stroke-width="2.5"
            stroke-opacity="0.65"
          />
          <circle
            :cx="node.x"
            :cy="node.y"
            :r="node.radius"
            :fill="node.color"
            :fill-opacity="node.isHidden ? 0.08 : 0.22"
            :stroke="node.color"
            :stroke-width="selectedClaimId === node.claim.id ? 2.6 : 1.8"
            :stroke-dasharray="node.isUnverified ? '4,3' : undefined"
          />
          <text
            :x="node.x"
            :y="node.y + node.radius + 13"
            text-anchor="middle"
            class="node-label"
          >
            {{ shortLabel(node.claim.statement) }}
          </text>
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.neural-graph-shell {
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
  margin-bottom: 18px;
}

.graph-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}

.graph-legend {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 0.78rem;
  color: var(--text-secondary);
  flex-wrap: wrap;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.legend-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
}

.legend-dot.solid {
  border: 2px solid var(--accent-primary);
  background: rgba(99, 102, 241, 0.25);
}

.legend-dot.dashed {
  border: 2px dashed #f59e0b;
}

.readonly-pill,
.node-cap-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-tertiary);
  font-size: 0.74rem;
}

.viewport-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.vp-btn {
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-tertiary);
  color: var(--text-primary);
  font-size: 0.8rem;
  cursor: pointer;
}

.zoom-readout {
  font-size: 0.78rem;
  color: var(--text-secondary);
  min-width: 42px;
  text-align: center;
}

.graph-svg {
  width: 100%;
  height: 430px;
  display: block;
  cursor: grab;
  user-select: none;
}

.graph-svg:active {
  cursor: grabbing;
}

.graph-node-group,
.graph-edge-group {
  cursor: pointer;
}

.node-label {
  fill: var(--text-primary);
  font-size: 10.5px;
  font-weight: 500;
  pointer-events: none;
}

.edge-label {
  fill: var(--text-secondary);
  font-size: 9px;
  pointer-events: none;
}

.graph-empty-state {
  padding: 48px 20px;
  text-align: center;
  color: var(--text-secondary);
}
</style>
