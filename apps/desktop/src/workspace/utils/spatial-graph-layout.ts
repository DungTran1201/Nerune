import type {
  MemoryClaimDTO,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  MemoryTopicDTO,
  SpatialGraphRegionDTO,
} from "@vrm/platform-contracts";

const DOMAIN_COLORS: Record<string, string> = {
  identity: "#6366f1",
  preference: "#ec4899",
  fact: "#0284c7",
  habit: "#059669",
  goal: "#d97706",
  constraint: "#dc2626",
  relationship: "#7c3aed",
  skill_context: "#2563eb",
  episode: "#0d9488",
};

const PARTITION_PALETTE = [
  "#0284c7",
  "#4f46e5",
  "#059669",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0d9488",
  "#e11d48",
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

export interface SpatialNodePosition {
  claim: MemoryClaimDTO;
  topic: MemoryTopicDTO | null;
  regionKey: string;
  regionLabel: string;
  x: number;
  y: number;
  z: number;
  radius: number;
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

export interface SpatialEdge {
  synapse: MemorySynapseDTO;
  source: SpatialNodePosition;
  target: SpatialNodePosition;
  color: string;
}

const EDGE_COLORS: Record<string, string> = {
  contradicts: "#ef4444",
  temporal_next: "#f59e0b",
  supports: "#10b981",
  refines: "#3b82f6",
  depends_on: "#8b5cf6",
  co_occurs: "#94a3b8",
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
          ? "#059669"
          : c.trustState === "contested"
            ? "#dc2626"
            : c.trustState === "unverified"
              ? "#d97706"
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
            ? "#7c3aed"
            : "#0284c7";
    } else if (partitionBy === "agent") {
      const agId = c.learnedByAgentId || "global";
      key = `agent:${agId}`;
      label = c.learnedByAgentId
        ? agentNames[c.learnedByAgentId] || c.learnedByAgentId
        : "Shared / Imported";
      colorHex =
        PARTITION_PALETTE[buckets.size % PARTITION_PALETTE.length] || "#4f46e5";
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

export function computeSpatialGraphLayout(input: {
  topics: MemoryTopicDTO[];
  claims: MemoryClaimDTO[];
  synapses: MemorySynapseDTO[];
  partitionBy: MemoryGraphPartitionMode;
  regions?: SpatialGraphRegionDTO[];
  shortLabels?: Record<string, string>;
  agentNames?: Record<string, string>;
  maxVisibleNodes?: number;
}): {
  regions: SpatialRegionBoundary[];
  nodes: SpatialNodePosition[];
  edges: SpatialEdge[];
} {
  const maxNodes = input.maxVisibleNodes ?? 250;
  const visibleClaims = input.claims.slice(0, maxNodes);
  const topicMap = new Map(input.topics.map((t) => [t.id, t]));
  const claimMap = new Map(visibleClaims.map((c) => [c.id, c]));

  const degreeMap = new Map<string, number>();
  for (const s of input.synapses) {
    degreeMap.set(s.sourceClaimId, (degreeMap.get(s.sourceClaimId) || 0) + 1);
    degreeMap.set(s.targetClaimId, (degreeMap.get(s.targetClaimId) || 0) + 1);
  }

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

  // Filter regions strictly down to visible claims and place their centroids in 3D space
  const activeRegions = rawRegions
    .map((r) => ({
      ...r,
      claimIds: r.claimIds.filter((id) => claimMap.has(id)),
    }))
    .filter((r) => r.claimIds.length > 0);

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const regionBoundaries: SpatialRegionBoundary[] = [];
  const nodePositions: SpatialNodePosition[] = [];
  const nodeById = new Map<string, SpatialNodePosition>();

  const regionCount = Math.max(1, activeRegions.length);

  activeRegions.forEach((region, rIdx) => {
    const innerRadius = Math.max(
      2.8,
      2.2 + Math.sqrt(region.claimIds.length) * 1.45,
    );

    let cx = 0;
    let cy = 0;
    let cz = 0;
    if (regionCount > 1) {
      const ringSpread =
        6.5 + Math.sqrt(regionCount) * 5.8 + (rIdx / regionCount) * 4.5;
      const angle = rIdx * goldenAngle;
      cx = Math.cos(angle) * ringSpread;
      cz = Math.sin(angle) * ringSpread;
      cy = ((rIdx % 3) - 1) * 3.2 + Math.sin(rIdx * 1.7) * 1.6;
    }

    regionBoundaries.push({
      key: region.key,
      label: region.label,
      colorHex: region.colorHex,
      cx: Math.round(cx * 100) / 100,
      cy: Math.round(cy * 100) / 100,
      cz: Math.round(cz * 100) / 100,
      radius: Math.round(innerRadius * 100) / 100,
      claimIds: region.claimIds,
    });

    const sortedClaims = region.claimIds
      .map((id) => claimMap.get(id)!)
      .sort(
        (a, b) =>
          (degreeMap.get(b.id) || 0) - (degreeMap.get(a.id) || 0) ||
          b.confidence - a.confidence,
      );

    const nInRegion = sortedClaims.length;
    sortedClaims.forEach((claim, nIdx) => {
      const topic = topicMap.get(claim.topicId) ?? null;
      const deg = degreeMap.get(claim.id) || 0;

      let ox = 0;
      let oy = 0;
      let oz = 0;
      if (nInRegion > 1) {
        // Fibonacci spherical distribution inside the region volume
        const yUnit = 1 - ((nIdx + 0.5) / nInRegion) * 2;
        const radialXZ = Math.sqrt(Math.max(0, 1 - yUnit * yUnit));
        const theta = goldenAngle * (nIdx + 1) + rIdx * 0.4;
        const shellScale =
          nIdx === 0 && nInRegion >= 3
            ? 0.25 * innerRadius
            : (0.45 + 0.48 * Math.sqrt((nIdx + 1) / nInRegion)) *
              (innerRadius - 0.8);
        ox = Math.cos(theta) * radialXZ * shellScale;
        oy = yUnit * shellScale * 0.72;
        oz = Math.sin(theta) * radialXZ * shellScale;
      }

      const shortLabel =
        input.shortLabels?.[claim.id] || summarizeClaimLabel(claim, 24);

      const node: SpatialNodePosition = {
        claim,
        topic,
        regionKey: region.key,
        regionLabel: region.label,
        x: Math.round((cx + ox) * 100) / 100,
        y: Math.round((cy + oy) * 100) / 100,
        z: Math.round((cz + oz) * 100) / 100,
        radius: Math.min(
          0.68,
          0.34 + claim.confidence * 0.16 + Math.min(deg, 5) * 0.03,
        ),
        color: DOMAIN_COLORS[topic?.domainKind || "fact"] || region.colorHex,
        shortLabel,
        degree: deg,
        isUnverified: claim.trustState === "unverified",
        isContested: claim.trustState === "contested",
        isHidden: claim.visibilityScope === "user_private",
      };

      nodePositions.push(node);
      nodeById.set(claim.id, node);
    });
  });

  const edges: SpatialEdge[] = [];
  for (const syn of input.synapses) {
    const src = nodeById.get(syn.sourceClaimId);
    const tgt = nodeById.get(syn.targetClaimId);
    if (!src || !tgt) continue;
    edges.push({
      synapse: syn,
      source: src,
      target: tgt,
      color: EDGE_COLORS[syn.relType] || "#94a3b8",
    });
  }

  return {
    regions: regionBoundaries,
    nodes: nodePositions,
    edges,
  };
}
