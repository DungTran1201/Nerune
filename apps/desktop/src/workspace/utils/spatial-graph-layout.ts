import type {
  ClaimSynapseRelType,
  GraphSourceDocumentNodeDTO,
  MemoryClaimDTO,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  MemoryTopicDTO,
  SpatialGraphRegionDTO,
} from "@vrm/platform-contracts";

const DOMAIN_COLORS: Record<string, string> = {
  identity: "#818cf8",
  preference: "#f472b6",
  fact: "#38bdf8",
  habit: "#34d399",
  goal: "#fbbf24",
  constraint: "#f87171",
  relationship: "#a78bfa",
  skill_context: "#60a5fa",
  episode: "#2dd4bf",
};

const PARTITION_PALETTE = [
  "#38bdf8",
  "#818cf8",
  "#34d399",
  "#fbbf24",
  "#f472b6",
  "#a78bfa",
  "#2dd4bf",
  "#fb7185",
];

const STOP_WORDS = new Set([
  "user",
  "prefers",
  "prefer",
  "likes",
  "like",
  "loves",
  "love",
  "wants",
  "want",
  "uses",
  "using",
  "used",
  "their",
  "there",
  "about",
  "this",
  "that",
  "with",
  "from",
  "into",
  "have",
  "been",
  "they",
  "nguoi",
  "dung",
  "thich",
  "dang",
  "trong",
  "cua",
  "minh",
]);

export type NodeVisualTier = "core" | "standard" | "leaf";

export interface SpatialNodePosition {
  claim: MemoryClaimDTO;
  topic: MemoryTopicDTO | null;
  regionKey: string;
  regionLabel: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: NodeVisualTier;
  evidenceCount: number;
  importanceScore: number;
  color: string;
  shortLabel: string;
  degree: number;
  isUnverified: boolean;
  isContested: boolean;
  isHidden: boolean;
}

export interface SpatialRegionBoundary {
  key: string;
  label: string;
  colorHex: string;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  claimIds: string[];
}

export interface SpatialDocumentNode {
  document: GraphSourceDocumentNodeDTO;
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  color: string;
  claimIds: string[];
}

export interface SpatialDocumentEdge {
  documentId: string;
  claimId: string;
  source: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  color: string;
}

export interface SpatialEdge {
  synapse: MemorySynapseDTO;
  source: SpatialNodePosition;
  target: SpatialNodePosition;
  color: string;
  curveIndex: number;
}

export function summarizeDocumentLabel(
  displayName: string,
  maxLen = 24,
): string {
  const clean = (displayName || "document").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(8, maxLen - 3))}...`;
}

export interface SpatialBoundingSphere {
  cx: number;
  cy: number;
  cz: number;
  radius: number;
}

export interface DynamicCameraFraming {
  target: { x: number; y: number; z: number };
  position: { x: number; y: number; z: number };
  minDistance: number;
  maxDistance: number;
  farPlane: number;
}

export const SYNAPSE_EDGE_COLORS: Record<ClaimSynapseRelType, string> = {
  supports: "#34d399",
  contradicts: "#fb7185",
  depends_on: "#a78bfa",
  refines: "#38bdf8",
  temporal_next: "#fbbf24",
  co_occurs: "#64748b",
};

export const SYNAPSE_REL_LABELS: Record<ClaimSynapseRelType, string> = {
  supports: "Supports",
  contradicts: "Contradicts",
  depends_on: "Depends On",
  refines: "Refines",
  temporal_next: "Temporal Next",
  co_occurs: "Co-occurs",
};

/**
 * Generates a concise readable label (`<= maxChars`) for a 3D neural sphere,
 * keeping full statements reserved for the right list and left detail drawer.
 */
export function summarizeClaimLabel(
  claim: Pick<MemoryClaimDTO, "statement" | "subjectSlot">,
  maxChars: number = 24,
): string {
  const cleaned = claim.statement
    .replace(/\s+/g, " ")
    .replace(
      /^(?:the\s+)?(?:user|người\s+dùng|mình|tôi)\s+(?:prefers?|likes?|loves?|enjoys?|is|has|wants?|currently|usually|thích|yêu\s+thích|đang|sống\s+tại|làm\s+nghề)\s+/i,
      "",
    )
    .trim();

  const candidate =
    cleaned || claim.statement.trim() || claim.subjectSlot || "Claim";
  if (candidate.length <= maxChars) return candidate;

  const sliced = candidate.slice(0, Math.max(8, maxChars - 1));
  const lastSpace = sliced.lastIndexOf(" ");
  const cut =
    lastSpace >= Math.floor(maxChars * 0.45)
      ? sliced.slice(0, lastSpace)
      : sliced;
  return `${cut.replace(/[,:;.\s]+$/, "")}…`;
}

function tokenizeContentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\p{L}]+/u)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function tokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hits = 0;
  for (const w of a) {
    if (b.has(w)) hits += 1;
  }
  return hits / (a.size + b.size - hits);
}

/**
 * Client-side deterministic partition fallback so switching partition modes works
 * seamlessly even in offline/mock UI tests before or without server-computed regions.
 */
export function buildClientPartitionRegions(
  topics: MemoryTopicDTO[],
  claims: MemoryClaimDTO[],
  partitionBy: MemoryGraphPartitionMode,
  agentNames: Record<string, string> = {},
): SpatialGraphRegionDTO[] {
  if (partitionBy === "tree") {
    const topicMap = new Map(topics.map((t) => [t.id, t]));
    const buckets = new Map<
      string,
      {
        label: string;
        domainKind: string;
        colorHex: string;
        claimIds: string[];
      }
    >();
    for (const c of claims) {
      const topic = topicMap.get(c.topicId);
      const dk = topic?.domainKind || "fact";
      const rawPath =
        topic?.treePath && topic.treePath !== "/"
          ? topic.treePath
          : `/${dk}/${(topic?.canonicalKey || "general")
              .split(/[./:]+/)
              .filter((s) => s && s !== dk)
              .join("/")}`;
      const segs = rawPath.split("/").filter(Boolean);
      const macroSegs = segs.slice(0, Math.min(2, segs.length));
      const key = `tree:/${macroSegs.join("/")}`;
      const label = macroSegs
        .map((s) =>
          s
            .split(/[_-]+/)
            .filter(Boolean)
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" "),
        )
        .join(" › ");
      const existing = buckets.get(key);
      if (existing) {
        existing.claimIds.push(c.id);
      } else {
        buckets.set(key, {
          label: label || "Memory Branch",
          domainKind: dk,
          colorHex: DOMAIN_COLORS[dk] || PARTITION_PALETTE[0]!,
          claimIds: [c.id],
        });
      }
    }
    return Array.from(buckets.entries()).map(([key, val]) => ({
      key,
      label: val.label,
      partitionBy: "tree",
      colorHex: val.colorHex,
      claimIds: val.claimIds,
    }));
  }

  if (partitionBy === "content") {
    const clusters: Array<{
      key: string;
      label: string;
      tokens: Set<string>;
      claimIds: string[];
    }> = [];
    for (const c of claims) {
      const toks = new Set(tokenizeContentWords(c.statement));
      let bestIdx = -1;
      let bestSim = 0.06;
      for (let i = 0; i < clusters.length; i++) {
        const sim = tokenJaccard(toks, clusters[i]!.tokens);
        if (sim > bestSim) {
          bestSim = sim;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1) {
        const target = clusters[bestIdx]!;
        target.claimIds.push(c.id);
        for (const t of toks) target.tokens.add(t);
      } else {
        const words = Array.from(toks).slice(0, 2);
        const label =
          words.length > 0
            ? words
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(" / ")
            : "General Context";
        clusters.push({
          key: `content:${clusters.length}`,
          label,
          tokens: toks,
          claimIds: [c.id],
        });
      }
    }

    // Macro-zone consolidation for large graphs (> 28 clusters)
    const MAX_CLIENT_ZONES = 28;
    if (clusters.length > MAX_CLIENT_ZONES) {
      clusters.sort((a, b) => b.claimIds.length - a.claimIds.length);
      const anchors = clusters.slice(0, MAX_CLIENT_ZONES);
      const tail = clusters.slice(MAX_CLIENT_ZONES);
      for (const orphan of tail) {
        let bestIdx = 0;
        let bestSim = -1;
        for (let i = 0; i < anchors.length; i++) {
          const sim = tokenJaccard(orphan.tokens, anchors[i]!.tokens);
          if (sim > bestSim) {
            bestSim = sim;
            bestIdx = i;
          }
        }
        anchors[bestIdx]!.claimIds.push(...orphan.claimIds);
        for (const t of orphan.tokens) anchors[bestIdx]!.tokens.add(t);
      }
      return anchors.map((cl, idx) => ({
        key: cl.key,
        label: cl.label,
        partitionBy: "content",
        colorHex: PARTITION_PALETTE[idx % PARTITION_PALETTE.length]!,
        claimIds: cl.claimIds,
      }));
    }

    return clusters.map((cl, idx) => ({
      key: cl.key,
      label: cl.label,
      partitionBy: "content",
      colorHex: PARTITION_PALETTE[idx % PARTITION_PALETTE.length]!,
      claimIds: cl.claimIds,
    }));
  }

  const topicMap = new Map(topics.map((t) => [t.id, t]));
  const buckets = new Map<
    string,
    { label: string; colorHex: string; claimIds: string[] }
  >();

  for (const c of claims) {
    const topic = topicMap.get(c.topicId);
    let key = c.topicId;
    let label = topic?.label || "General Topic";
    let colorHex =
      DOMAIN_COLORS[topic?.domainKind || "fact"] || PARTITION_PALETTE[0]!;

    if (partitionBy === "type") {
      const dk = topic?.domainKind || "fact";
      key = `type:${dk}`;
      label = dk.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
      colorHex = DOMAIN_COLORS[dk] || PARTITION_PALETTE[0]!;
    } else if (partitionBy === "trust") {
      key = `trust:${c.trustState}`;
      label = c.trustState.charAt(0).toUpperCase() + c.trustState.slice(1);
      colorHex =
        c.trustState === "corroborated"
          ? "#10b981"
          : c.trustState === "contested"
            ? "#fb7185"
            : c.trustState === "unverified"
              ? "#fbbf24"
              : "#64748b";
    } else if (partitionBy === "visibility") {
      key = `vis:${c.visibilityScope}`;
      label =
        c.visibilityScope === "user_global"
          ? "Global Recall"
          : c.visibilityScope === "agent_scoped"
            ? "Agent Scoped"
            : "Hidden (Private)";
      colorHex =
        c.visibilityScope === "user_private"
          ? "#64748b"
          : c.visibilityScope === "agent_scoped"
            ? "#a78bfa"
            : "#38bdf8";
    } else if (partitionBy === "agent") {
      const agId = c.learnedByAgentId || "global";
      key = `agent:${agId}`;
      label = c.learnedByAgentId
        ? agentNames[c.learnedByAgentId] || c.learnedByAgentId
        : "Shared / Imported";
      colorHex =
        PARTITION_PALETTE[buckets.size % PARTITION_PALETTE.length] || "#818cf8";
    }

    const existing = buckets.get(key);
    if (existing) {
      existing.claimIds.push(c.id);
    } else {
      buckets.set(key, { label, colorHex, claimIds: [c.id] });
    }
  }

  return Array.from(buckets.entries()).map(([key, val]) => ({
    key,
    label: val.label,
    partitionBy,
    colorHex: val.colorHex,
    claimIds: val.claimIds,
  }));
}

/**
 * Computes hierarchical node radius and visual tier so core hubs and
 * high-importance memories stand out clearly from peripheral leaf claims.
 */
function computeClaimVisualMetrics(
  claim: MemoryClaimDTO,
  degree: number,
  evidenceCount: number,
): { radius: number; tier: NodeVisualTier; importanceScore: number } {
  const degNorm = Math.min(1, Math.log2(1 + degree) / 4);
  const evNorm = Math.min(1, Math.log2(1 + Math.max(1, evidenceCount)) / 3);
  const accessNorm = Math.min(1, Math.log2(1 + (claim.accessCount || 0)) / 4);
  const directBonus = claim.provenanceSource === "user_direct" ? 0.12 : 0;
  const corroboratedBonus = claim.trustState === "corroborated" ? 0.06 : 0;

  const importanceScore = Math.max(
    0,
    Math.min(
      1,
      0.34 * (claim.importance ?? 0.65) +
        0.22 * (claim.confidence ?? 0.72) +
        0.22 * degNorm +
        0.12 * evNorm +
        0.1 * accessNorm +
        directBonus +
        corroboratedBonus,
    ),
  );

  const isCore =
    degree >= 5 ||
    evidenceCount >= 3 ||
    (claim.provenanceSource === "user_direct" &&
      (claim.importance ?? 0) >= 0.78) ||
    importanceScore >= 0.74;

  const isLeaf =
    !isCore &&
    (claim.trustState === "unverified" ||
      (degree <= 1 && evidenceCount <= 1 && (claim.importance ?? 0.65) < 0.7));

  const tier: NodeVisualTier = isCore ? "core" : isLeaf ? "leaf" : "standard";
  const rawRadius = 0.26 + 1.28 * Math.pow(importanceScore, 1.75);
  const tierFloor = tier === "core" ? 0.94 : tier === "standard" ? 0.56 : 0.28;
  const radius =
    Math.round(Math.max(tierFloor, Math.min(1.52, rawRadius)) * 1000) / 1000;

  return { radius, tier, importanceScore };
}

/**
 * Computes optimal PerspectiveCamera framing from the graph's 3D bounding sphere
 * so Zoom Out and Reset View cleanly frame arbitrarily large graphs.
 */
export function computeDynamicCameraFraming(
  sphere: SpatialBoundingSphere,
  fovDeg: number = 48,
): DynamicCameraFraming {
  const safeRadius = Math.max(8, sphere.radius);
  const halfFovRad = ((fovDeg * Math.PI) / 180) * 0.5;
  const sinHalfFov = Math.max(0.2, Math.sin(halfFovRad));
  const fitDistance = Math.max(18, (safeRadius / sinHalfFov) * 1.22);

  return {
    target: { x: sphere.cx, y: sphere.cy, z: sphere.cz },
    position: {
      x: Math.round((sphere.cx + fitDistance * 0.24) * 100) / 100,
      y: Math.round((sphere.cy + fitDistance * 0.34) * 100) / 100,
      z: Math.round((sphere.cz + fitDistance * 0.91) * 100) / 100,
    },
    minDistance: 2.5,
    maxDistance: Math.max(360, Math.round(safeRadius * 7.5)),
    farPlane: Math.max(2400, Math.round(safeRadius * 18)),
  };
}

/**
 * Isolates a single neural node and all directly synapse-connected neighbors
 * into a clean 3D Ego-Network star layout centered at the origin.
 */
function buildFocusedEgoLayout(input: {
  focusedClaimId: string;
  topics: MemoryTopicDTO[];
  claims: MemoryClaimDTO[];
  synapses: MemorySynapseDTO[];
  shortLabels?: Record<string, string>;
  claimEvidenceCounts?: Record<string, number>;
  degreeMap: Map<string, number>;
  hiddenSet: Set<ClaimSynapseRelType>;
}): {
  regions: SpatialRegionBoundary[];
  nodes: SpatialNodePosition[];
  edges: SpatialEdge[];
  documentNodes: SpatialDocumentNode[];
  documentEdges: SpatialDocumentEdge[];
  boundingSphere: SpatialBoundingSphere;
  isFocusedView: boolean;
} | null {
  const allClaimsMap = new Map(input.claims.map((c) => [c.id, c]));
  const focusClaim = allClaimsMap.get(input.focusedClaimId);
  if (!focusClaim) return null;

  const topicMap = new Map(input.topics.map((t) => [t.id, t]));
  const matchingSynapses: MemorySynapseDTO[] = [];
  const neighborIds = new Set<string>();

  for (const syn of input.synapses) {
    if (input.hiddenSet.has(syn.relType)) continue;
    if (syn.sourceClaimId === focusClaim.id) {
      if (allClaimsMap.has(syn.targetClaimId)) {
        matchingSynapses.push(syn);
        neighborIds.add(syn.targetClaimId);
      }
    } else if (syn.targetClaimId === focusClaim.id) {
      if (allClaimsMap.has(syn.sourceClaimId)) {
        matchingSynapses.push(syn);
        neighborIds.add(syn.sourceClaimId);
      }
    }
  }

  const makeNode = (
    claim: MemoryClaimDTO,
    x: number,
    y: number,
    z: number,
    isCenter: boolean,
  ): SpatialNodePosition => {
    const topic = topicMap.get(claim.topicId) ?? null;
    const deg = input.degreeMap.get(claim.id) || 0;
    const evCount = input.claimEvidenceCounts?.[claim.id] ?? 1;
    const { radius, tier, importanceScore } = computeClaimVisualMetrics(
      claim,
      deg,
      evCount,
    );
    const finalRadius = isCenter
      ? Math.max(1.2, Math.round(radius * 1.18 * 1000) / 1000)
      : Math.max(0.55, radius);

    return {
      claim,
      topic,
      regionKey: topic?.id || claim.topicId,
      regionLabel: topic?.label || "Memory Topic",
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      z: Math.round(z * 100) / 100,
      radius: finalRadius,
      tier: isCenter ? "core" : tier,
      evidenceCount: evCount,
      importanceScore,
      color: DOMAIN_COLORS[topic?.domainKind || "fact"] || "#38bdf8",
      shortLabel:
        input.shortLabels?.[claim.id] || summarizeClaimLabel(claim, 24),
      degree: deg,
      isUnverified: claim.trustState === "unverified",
      isContested: claim.trustState === "contested",
      isHidden: claim.visibilityScope === "user_private",
    };
  };

  const centerNode = makeNode(focusClaim, 0, 0, 0, true);
  const egoNodes: SpatialNodePosition[] = [centerNode];
  const nodeById = new Map<string, SpatialNodePosition>([
    [centerNode.claim.id, centerNode],
  ]);

  const neighborClaims = Array.from(neighborIds)
    .map((id) => allClaimsMap.get(id)!)
    .sort(
      (a, b) =>
        (input.degreeMap.get(b.id) || 0) - (input.degreeMap.get(a.id) || 0) ||
        b.importance - a.importance,
    );

  const k = neighborClaims.length;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  if (k > 0) {
    const orbitRadius =
      k <= 8
        ? Math.max(9.5, 6.5 + k * 0.95)
        : Math.max(13, 8.5 + Math.sqrt(k) * 3.6);

    neighborClaims.forEach((nc, idx) => {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      if (k <= 8) {
        const angle = (idx / k) * Math.PI * 2;
        nx = Math.cos(angle) * orbitRadius;
        ny = Math.sin(idx * 1.85) * 2.2;
        nz = Math.sin(angle) * orbitRadius;
      } else {
        const yUnit = 1 - ((idx + 0.5) / k) * 2;
        const rXZ = Math.sqrt(Math.max(0, 1 - yUnit * yUnit));
        const theta = idx * goldenAngle;
        nx = Math.cos(theta) * rXZ * orbitRadius;
        ny = yUnit * orbitRadius * 0.82;
        nz = Math.sin(theta) * rXZ * orbitRadius;
      }
      const nNode = makeNode(nc, nx, ny, nz, false);
      egoNodes.push(nNode);
      nodeById.set(nNode.claim.id, nNode);
    });

    // Separate neighbors cleanly when many links exist
    if (k > 1) {
      for (let pass = 0; pass < 12; pass++) {
        for (let i = 1; i < egoNodes.length; i++) {
          const a = egoNodes[i]!;
          for (let j = i + 1; j < egoNodes.length; j++) {
            const b = egoNodes[j]!;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const dz = a.z - b.z;
            const dist = Math.hypot(dx, dy, dz) || 0.01;
            const minSep = a.radius + b.radius + 2.8;
            if (dist < minSep) {
              const push = ((minSep - dist) / dist) * 0.45;
              a.x += dx * push;
              a.y += dy * push;
              a.z += dz * push;
              b.x -= dx * push;
              b.y -= dy * push;
              b.z -= dz * push;
            }
          }
        }
      }
    }
  }

  const egoEdges: SpatialEdge[] = [];
  for (const syn of matchingSynapses) {
    const src = nodeById.get(syn.sourceClaimId);
    const tgt = nodeById.get(syn.targetClaimId);
    if (!src || !tgt) continue;
    egoEdges.push({
      synapse: syn,
      source: src,
      target: tgt,
      color: SYNAPSE_EDGE_COLORS[syn.relType] || "#94a3b8",
      curveIndex: 0,
    });
  }

  let maxExtent = 9;
  for (const n of egoNodes) {
    maxExtent = Math.max(maxExtent, Math.hypot(n.x, n.y, n.z) + n.radius + 2);
  }

  return {
    regions: [],
    nodes: egoNodes,
    edges: egoEdges,
    documentNodes: [],
    documentEdges: [],
    boundingSphere: {
      cx: 0,
      cy: 0,
      cz: 0,
      radius: Math.round(maxExtent * 100) / 100,
    },
    isFocusedView: true,
  };
}

export function computeSpatialGraphLayout(input: {
  topics: MemoryTopicDTO[];
  claims: MemoryClaimDTO[];
  synapses: MemorySynapseDTO[];
  documents?: GraphSourceDocumentNodeDTO[];
  partitionBy: MemoryGraphPartitionMode;
  regions?: SpatialGraphRegionDTO[];
  shortLabels?: Record<string, string>;
  agentNames?: Record<string, string>;
  claimEvidenceCounts?: Record<string, number>;
  hiddenSynapseTypes?: ClaimSynapseRelType[];
  showDocumentRoots?: boolean;
  focusedClaimId?: string | null;
  maxVisibleNodes?: number;
}): {
  regions: SpatialRegionBoundary[];
  nodes: SpatialNodePosition[];
  edges: SpatialEdge[];
  documentNodes: SpatialDocumentNode[];
  documentEdges: SpatialDocumentEdge[];
  boundingSphere: SpatialBoundingSphere;
  isFocusedView: boolean;
} {
  const maxNodes = input.maxVisibleNodes ?? 600;
  const degreeMap = new Map<string, number>();
  for (const s of input.synapses) {
    degreeMap.set(s.sourceClaimId, (degreeMap.get(s.sourceClaimId) || 0) + 1);
    degreeMap.set(s.targetClaimId, (degreeMap.get(s.targetClaimId) || 0) + 1);
  }
  const hiddenSet = new Set(input.hiddenSynapseTypes ?? []);

  if (input.focusedClaimId) {
    const egoLayout = buildFocusedEgoLayout({
      focusedClaimId: input.focusedClaimId,
      topics: input.topics,
      claims: input.claims,
      synapses: input.synapses,
      shortLabels: input.shortLabels,
      claimEvidenceCounts: input.claimEvidenceCounts,
      degreeMap,
      hiddenSet,
    });
    if (egoLayout) {
      return egoLayout;
    }
  }

  // Prioritize highest-salience/degree claims if trimming above maxVisibleNodes
  const visibleClaims =
    input.claims.length <= maxNodes
      ? input.claims
      : [...input.claims]
          .sort((a, b) => {
            const scoreA =
              (a.importance ?? 0.6) * 0.4 +
              (a.salienceScore ?? 0.6) * 0.3 +
              Math.min(1, (degreeMap.get(a.id) || 0) / 6) * 0.3;
            const scoreB =
              (b.importance ?? 0.6) * 0.4 +
              (b.salienceScore ?? 0.6) * 0.3 +
              Math.min(1, (degreeMap.get(b.id) || 0) / 6) * 0.3;
            return scoreB - scoreA;
          })
          .slice(0, maxNodes);

  const topicMap = new Map(input.topics.map((t) => [t.id, t]));
  const claimMap = new Map(visibleClaims.map((c) => [c.id, c]));

  const rawRegions =
    input.regions &&
    input.regions.length > 0 &&
    input.regions[0]?.partitionBy === input.partitionBy
      ? input.regions
      : buildClientPartitionRegions(
          input.topics,
          visibleClaims,
          input.partitionBy,
          input.agentNames,
        );

  const activeRegions = rawRegions
    .map((r) => ({
      ...r,
      claimIds: r.claimIds.filter((id) => claimMap.has(id)),
    }))
    .filter((r) => r.claimIds.length > 0)
    .sort((a, b) => b.claimIds.length - a.claimIds.length);

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const regionCount = activeRegions.length;

  // Map each claim to its region index for inter-region force attraction
  const claimToRegionIdx = new Map<string, number>();
  activeRegions.forEach((reg, idx) => {
    for (const cid of reg.claimIds) {
      claimToRegionIdx.set(cid, idx);
    }
  });

  interface MutableRegionState {
    region: (typeof activeRegions)[number];
    cx: number;
    cy: number;
    cz: number;
    radius: number;
  }

  // 1. Volumetric 3D Spherical Fibonacci initialization (fills 3D core & shells, wide spacing)
  const regionRadii = activeRegions.map((r) =>
    Math.max(
      3.8,
      2.8 +
        Math.cbrt(r.claimIds.length) * 2.8 +
        Math.sqrt(r.claimIds.length) * 1.4,
    ),
  );
  const totalVolumeProxy = regionRadii.reduce(
    (acc, rad) => acc + Math.pow(rad, 2.2),
    0,
  );
  const worldRadius =
    regionCount <= 1 ? 0 : Math.max(24, Math.pow(totalVolumeProxy, 0.44) * 3.6);

  const regionStates: MutableRegionState[] = activeRegions.map(
    (region, rIdx) => {
      const innerRadius = regionRadii[rIdx]!;
      let cx = 0;
      let cy = 0;
      let cz = 0;

      if (regionCount > 1) {
        const radialFraction = Math.cbrt((rIdx + 0.35) / (regionCount + 0.35));
        const r = worldRadius * radialFraction;
        const yDir =
          regionCount <= 3
            ? ((rIdx % 2) * 2 - 1) * 0.22
            : 1 - ((rIdx + 0.5) / regionCount) * 2;
        const xzDir = Math.sqrt(Math.max(0, 1 - yDir * yDir));
        const theta = rIdx * goldenAngle;
        cx = Math.cos(theta) * xzDir * r;
        cy = yDir * r * 0.84;
        cz = Math.sin(theta) * xzDir * r;
      }

      return { region, cx, cy, cz, radius: innerRadius };
    },
  );

  // Build inter-region synapse affinity weights
  const interRegionLinks = new Map<string, number>();
  for (const syn of input.synapses) {
    const ri = claimToRegionIdx.get(syn.sourceClaimId);
    const rj = claimToRegionIdx.get(syn.targetClaimId);
    if (ri === undefined || rj === undefined || ri === rj) continue;
    const a = Math.min(ri, rj);
    const b = Math.max(ri, rj);
    const key = `${a}:${b}`;
    interRegionLinks.set(key, (interRegionLinks.get(key) || 0) + syn.weight);
  }

  // 2. Deterministic Cluster Force Relaxation: generous REGION_GAP without axial collapse
  if (regionCount > 1) {
    const REGION_GAP = 14.0;
    const iterations = regionCount > 150 ? 24 : 36;
    const enableAttraction = regionCount <= 48;

    for (let iter = 0; iter < iterations; iter++) {
      const dispX = new Float64Array(regionCount);
      const dispY = new Float64Array(regionCount);
      const dispZ = new Float64Array(regionCount);

      // Pairwise collision repulsion
      for (let i = 0; i < regionCount; i++) {
        const a = regionStates[i]!;
        for (let j = i + 1; j < regionCount; j++) {
          const b = regionStates[j]!;
          let dx = a.cx - b.cx;
          let dy = a.cy - b.cy;
          let dz = a.cz - b.cz;
          let dist = Math.hypot(dx, dy, dz);
          if (dist < 0.001) {
            dx = Math.cos((i + 1) * goldenAngle);
            dy = (((i + j) % 3) - 1) * 0.5;
            dz = Math.sin((j + 1) * goldenAngle);
            dist = Math.hypot(dx, dy, dz) || 1;
          }

          const minDist = a.radius + b.radius + REGION_GAP;
          if (dist < minDist) {
            const push = ((minDist - dist) / dist) * 0.45;
            dispX[i]! += dx * push;
            dispY[i]! += dy * push;
            dispZ[i]! += dz * push;
            dispX[j]! -= dx * push;
            dispY[j]! -= dy * push;
            dispZ[j]! -= dz * push;
          }
        }
      }

      // Gentle synapse attraction only for macro-clustered modes (prevents collapsing 197 topics onto an axis)
      if (enableAttraction) {
        for (const [pairKey, weightSum] of interRegionLinks.entries()) {
          const [iStr, jStr] = pairKey.split(":");
          const i = Number(iStr);
          const j = Number(jStr);
          const a = regionStates[i]!;
          const b = regionStates[j]!;
          const dx = b.cx - a.cx;
          const dy = b.cy - a.cy;
          const dz = b.cz - a.cz;
          const dist = Math.hypot(dx, dy, dz);
          const idealDist = a.radius + b.radius + REGION_GAP * 1.4;
          if (dist > idealDist) {
            const pull =
              Math.min(0.08, 0.015 * Math.sqrt(weightSum)) *
              ((dist - idealDist) / dist);
            dispX[i]! += dx * pull;
            dispY[i]! += dy * pull;
            dispZ[i]! += dz * pull;
            dispX[j]! -= dx * pull;
            dispY[j]! -= dy * pull;
            dispZ[j]! -= dz * pull;
          }
        }
      }

      // Bounded displacement + gentle centering
      for (let i = 0; i < regionCount; i++) {
        const st = regionStates[i]!;
        let vx = dispX[i]! - st.cx * 0.008;
        let vy = dispY[i]! - st.cy * 0.008;
        let vz = dispZ[i]! - st.cz * 0.008;
        const mag = Math.hypot(vx, vy, vz);
        if (mag > 10) {
          const s = 10 / mag;
          vx *= s;
          vy *= s;
          vz *= s;
        }
        st.cx += vx;
        st.cy += vy;
        st.cz += vz;
      }
    }
  }

  const regionBoundaries: SpatialRegionBoundary[] = [];
  const nodePositions: SpatialNodePosition[] = [];
  const nodeById = new Map<string, SpatialNodePosition>();

  for (let rIdx = 0; rIdx < regionStates.length; rIdx++) {
    const st = regionStates[rIdx]!;
    const region = st.region;
    const innerRadius = st.radius;

    regionBoundaries.push({
      key: region.key,
      label: region.label,
      colorHex: region.colorHex,
      cx: Math.round(st.cx * 100) / 100,
      cy: Math.round(st.cy * 100) / 100,
      cz: Math.round(st.cz * 100) / 100,
      radius: Math.round(innerRadius * 100) / 100,
      claimIds: region.claimIds,
    });

    const sortedClaims = region.claimIds
      .map((id) => claimMap.get(id)!)
      .sort(
        (a, b) =>
          (degreeMap.get(b.id) || 0) - (degreeMap.get(a.id) || 0) ||
          b.importance - a.importance ||
          b.confidence - a.confidence,
      );

    const nInRegion = sortedClaims.length;
    const localNodes: SpatialNodePosition[] = [];

    sortedClaims.forEach((claim, nIdx) => {
      const topic = topicMap.get(claim.topicId) ?? null;
      const deg = degreeMap.get(claim.id) || 0;
      const evCount = input.claimEvidenceCounts?.[claim.id] ?? 1;
      const { radius, tier, importanceScore } = computeClaimVisualMetrics(
        claim,
        deg,
        evCount,
      );

      let ox = 0;
      let oy = 0;
      let oz = 0;
      if (nInRegion > 1) {
        const yUnit = 1 - ((nIdx + 0.5) / nInRegion) * 2;
        const radialXZ = Math.sqrt(Math.max(0, 1 - yUnit * yUnit));
        const theta = goldenAngle * (nIdx + 1) + rIdx * 0.4;
        const maxShell = Math.max(1.8, innerRadius - radius - 0.5);
        const shellScale =
          nIdx === 0 && nInRegion >= 3
            ? 0.2 * maxShell
            : (0.42 + 0.56 * Math.sqrt((nIdx + 1) / nInRegion)) * maxShell;
        ox = Math.cos(theta) * radialXZ * shellScale;
        oy = yUnit * shellScale * 0.85;
        oz = Math.sin(theta) * radialXZ * shellScale;
      }

      const shortLabel =
        input.shortLabels?.[claim.id] || summarizeClaimLabel(claim, 24);

      const node: SpatialNodePosition = {
        claim,
        topic,
        regionKey: region.key,
        regionLabel: region.label,
        x: Math.round((st.cx + ox) * 100) / 100,
        y: Math.round((st.cy + oy) * 100) / 100,
        z: Math.round((st.cz + oz) * 100) / 100,
        radius,
        tier,
        evidenceCount: evCount,
        importanceScore,
        color: DOMAIN_COLORS[topic?.domainKind || "fact"] || region.colorHex,
        shortLabel,
        degree: deg,
        isUnverified: claim.trustState === "unverified",
        isContested: claim.trustState === "contested",
        isHidden: claim.visibilityScope === "user_private",
      };

      localNodes.push(node);
    });

    // Generous intra-region separation so nodes and straight synapses remain airy and readable
    if (localNodes.length > 1) {
      for (let pass = 0; pass < 16; pass++) {
        for (let i = 0; i < localNodes.length; i++) {
          const a = localNodes[i]!;
          for (let j = i + 1; j < localNodes.length; j++) {
            const b = localNodes[j]!;
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let dz = a.z - b.z;
            let dist = Math.hypot(dx, dy, dz);
            if (dist < 0.01) {
              dx = Math.cos((i + 1) * goldenAngle);
              dy = 0.35;
              dz = Math.sin((j + 1) * goldenAngle);
              dist = Math.hypot(dx, dy, dz) || 1;
            }
            const minSep = a.radius + b.radius + 2.4;
            if (dist < minSep) {
              const push = ((minSep - dist) / dist) * 0.45;
              a.x += dx * push;
              a.y += dy * push;
              a.z += dz * push;
              b.x -= dx * push;
              b.y -= dy * push;
              b.z -= dz * push;
            }
          }
        }
      }
      for (const n of localNodes) {
        n.x = Math.round(n.x * 100) / 100;
        n.y = Math.round(n.y * 100) / 100;
        n.z = Math.round(n.z * 100) / 100;
      }
    }

    for (const node of localNodes) {
      nodePositions.push(node);
      nodeById.set(node.claim.id, node);
    }
  }

  // 3. Build Synapse Edges with optional type filtering
  const pairSeenCount = new Map<string, number>();
  const edges: SpatialEdge[] = [];
  for (const syn of input.synapses) {
    if (hiddenSet.has(syn.relType)) continue;
    const src = nodeById.get(syn.sourceClaimId);
    const tgt = nodeById.get(syn.targetClaimId);
    if (!src || !tgt) continue;
    const pairKey =
      src.claim.id < tgt.claim.id
        ? `${src.claim.id}::${tgt.claim.id}`
        : `${tgt.claim.id}::${src.claim.id}`;
    const idx = pairSeenCount.get(pairKey) || 0;
    pairSeenCount.set(pairKey, idx + 1);
    edges.push({
      synapse: syn,
      source: src,
      target: tgt,
      color: SYNAPSE_EDGE_COLORS[syn.relType] || "#94a3b8",
      curveIndex: idx,
    });
  }

  // 4. Optional Source Document Roots (only when toggled ON in Global View)
  const documentNodes: SpatialDocumentNode[] = [];
  const documentEdges: SpatialDocumentEdge[] = [];
  if (
    input.showDocumentRoots &&
    input.documents &&
    input.documents.length > 0
  ) {
    const outerRadiusBase =
      regionBoundaries.reduce(
        (maxR, reg) =>
          Math.max(maxR, Math.hypot(reg.cx, reg.cy, reg.cz) + reg.radius),
        28,
      ) + 10;

    let unlinkedIdx = 0;
    const unlinkedTotal = Math.max(
      1,
      input.documents.filter(
        (d) => !d.claimIds.some((cid) => nodeById.has(cid)),
      ).length,
    );

    for (const doc of input.documents) {
      const linkedNodes = doc.claimIds
        .map((cid) => nodeById.get(cid))
        .filter((n): n is SpatialNodePosition => Boolean(n));

      let x = 0;
      let y = 0;
      let z = 0;

      if (linkedNodes.length > 0) {
        for (const n of linkedNodes) {
          x += n.x;
          y += n.y;
          z += n.z;
        }
        x /= linkedNodes.length;
        y /= linkedNodes.length;
        z /= linkedNodes.length;
        const len = Math.hypot(x, y, z) || 1;
        const radialLift = 6.5;
        x += (x / len) * radialLift;
        y += (y / len) * radialLift + 4.2;
        z += (z / len) * radialLift;
      } else {
        const theta = (unlinkedIdx / unlinkedTotal) * Math.PI * 2;
        const ringBand = Math.floor(unlinkedIdx / 24);
        const r = outerRadiusBase + ringBand * 9.5;
        x = Math.cos(theta) * r;
        z = Math.sin(theta) * r;
        y = 12 + (ringBand % 3) * 6.5;
        unlinkedIdx += 1;
      }

      const radius = Math.min(
        2.35,
        1.25 + Math.sqrt(Math.max(1, doc.claimIds.length)) * 0.16,
      );

      documentNodes.push({
        document: doc,
        label: summarizeDocumentLabel(doc.displayName),
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
        z: Math.round(z * 100) / 100,
        radius: Math.round(radius * 100) / 100,
        color: "#f59e0b",
        claimIds: doc.claimIds,
      });
    }

    // Separate document nodes from one another and from claim nodes
    for (let iter = 0; iter < 5; iter++) {
      for (let i = 0; i < documentNodes.length; i++) {
        const a = documentNodes[i]!;
        for (let j = i + 1; j < documentNodes.length; j++) {
          const b = documentNodes[j]!;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dz = b.z - a.z;
          const dist = Math.hypot(dx, dy, dz) || 0.001;
          const minSep = a.radius + b.radius + 3.2;
          if (dist < minSep) {
            const push = ((minSep - dist) / dist) * 0.52;
            a.x -= dx * push;
            a.y -= dy * push;
            a.z -= dz * push;
            b.x += dx * push;
            b.y += dy * push;
            b.z += dz * push;
          }
        }
        for (const claimNode of nodePositions) {
          const dx = a.x - claimNode.x;
          const dy = a.y - claimNode.y;
          const dz = a.z - claimNode.z;
          const dist = Math.hypot(dx, dy, dz) || 0.001;
          const minSep = a.radius + claimNode.radius + 3.0;
          if (dist < minSep) {
            const push = (minSep - dist) / dist;
            a.x += dx * push;
            a.y += dy * push;
            a.z += dz * push;
          }
        }
      }
    }

    for (const docNode of documentNodes) {
      docNode.x = Math.round(docNode.x * 100) / 100;
      docNode.y = Math.round(docNode.y * 100) / 100;
      docNode.z = Math.round(docNode.z * 100) / 100;
      for (const cid of docNode.claimIds) {
        const targetClaim = nodeById.get(cid);
        if (!targetClaim) continue;
        documentEdges.push({
          documentId: docNode.document.id,
          claimId: cid,
          source: { x: docNode.x, y: docNode.y, z: docNode.z },
          target: { x: targetClaim.x, y: targetClaim.y, z: targetClaim.z },
          color: "#f59e0b",
        });
      }
    }
  }

  // 5. Compute Global Bounding Sphere for dynamic camera zoom & Reset View
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const includePoint = (x: number, y: number, z: number, r: number) => {
    if (x - r < minX) minX = x - r;
    if (y - r < minY) minY = y - r;
    if (z - r < minZ) minZ = z - r;
    if (x + r > maxX) maxX = x + r;
    if (y + r > maxY) maxY = y + r;
    if (z + r > maxZ) maxZ = z + r;
  };

  for (const reg of regionBoundaries) {
    includePoint(reg.cx, reg.cy, reg.cz, reg.radius);
  }
  for (const node of nodePositions) {
    includePoint(node.x, node.y, node.z, node.radius);
  }
  for (const docNode of documentNodes) {
    includePoint(docNode.x, docNode.y, docNode.z, docNode.radius);
  }

  const boundingSphere: SpatialBoundingSphere =
    minX === Infinity
      ? { cx: 0, cy: 0, cz: 0, radius: 12 }
      : {
          cx: Math.round((minX + maxX) * 0.5 * 100) / 100,
          cy: Math.round((minY + maxY) * 0.5 * 100) / 100,
          cz: Math.round((minZ + maxZ) * 0.5 * 100) / 100,
          radius:
            Math.round(
              Math.max(
                8,
                Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5,
              ) * 100,
            ) / 100,
        };

  return {
    regions: regionBoundaries,
    nodes: nodePositions,
    edges,
    documentNodes,
    documentEdges,
    boundingSphere,
    isFocusedView: false,
  };
}
