import type {
  MemoryClaimDTO,
  MemoryGraphPartitionMode,
  MemoryTopicDTO,
  SpatialGraphRegionDTO,
} from "@vrm/platform-contracts";
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
} from "../indexers.js";
import { deriveTopicTreePath } from "../tree-hierarchy.js";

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

/**
 * Produces a concise display label for a 3D neural sphere (`<= maxChars`),
 * stripping verbose conversational prefixes and breaking on word boundaries.
 */
export function buildConciseClaimLabel(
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

function extractClusterKeywords(text: string): string {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9\p{L}]+/u)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  if (tokens.length === 0) return "General Context";
  return tokens
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" / ");
}

function mergeClusterCentroids(
  target: {
    centroid: number[];
    sumVec: number[];
    claimIds: string[];
  },
  source: {
    sumVec: number[];
    claimIds: string[];
  },
): void {
  target.claimIds.push(...source.claimIds);
  for (let d = 0; d < target.sumVec.length; d++) {
    target.sumVec[d] = (target.sumVec[d] || 0) + (source.sumVec[d] || 0);
  }
  const norm = Math.sqrt(target.sumVec.reduce((acc, v) => acc + v * v, 0));
  if (norm > 0) {
    target.centroid = target.sumVec.map((v) => v / norm);
  }
}

function clusterClaimsByContent(
  claims: MemoryClaimDTO[],
  threshold: number = 0.42,
): SpatialGraphRegionDTO[] {
  const clusters: Array<{
    key: string;
    label: string;
    centroid: number[];
    claimIds: string[];
    sumVec: number[];
  }> = [];

  for (const claim of claims) {
    const vec = computeDeterministicEmbedding(claim.statement);
    let bestIdx = -1;
    let bestSim = threshold;
    for (let i = 0; i < clusters.length; i++) {
      const sim = cosineSimilarity(vec, clusters[i]!.centroid);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1 && clusters.length > 0) {
      const target = clusters[bestIdx]!;
      target.claimIds.push(claim.id);
      for (let d = 0; d < vec.length; d++) {
        target.sumVec[d] = (target.sumVec[d] || 0) + (vec[d] || 0);
      }
      const norm = Math.sqrt(target.sumVec.reduce((acc, v) => acc + v * v, 0));
      if (norm > 0) {
        target.centroid = target.sumVec.map((v) => v / norm);
      }
    } else {
      const label = extractClusterKeywords(claim.statement);
      clusters.push({
        key: `content:${clusters.length}:${label.toLowerCase().replace(/\s+/g, "_")}`,
        label,
        centroid: [...vec],
        sumVec: [...vec],
        claimIds: [claim.id],
      });
    }
  }

  // Pass 2: Prevent singleton over-fragmentation on large knowledge graphs (> 24 zones)
  // by merging small clusters into their nearest semantic macro-cluster.
  const MAX_MACRO_ZONES = 28;
  if (clusters.length > MAX_MACRO_ZONES) {
    // Sort largest clusters first so major hubs act as semantic attractors
    clusters.sort((a, b) => b.claimIds.length - a.claimIds.length);
    const anchors = clusters.slice(0, MAX_MACRO_ZONES);
    const tail = clusters.slice(MAX_MACRO_ZONES);

    for (const orphan of tail) {
      let bestAnchorIdx = 0;
      let bestSim = -1;
      for (let i = 0; i < anchors.length; i++) {
        const sim = cosineSimilarity(orphan.centroid, anchors[i]!.centroid);
        if (sim > bestSim) {
          bestSim = sim;
          bestAnchorIdx = i;
        }
      }
      if (bestSim >= 0.14 || anchors.length >= MAX_MACRO_ZONES) {
        mergeClusterCentroids(anchors[bestAnchorIdx]!, orphan);
      }
    }

    // Secondary merge if any tiny clusters remain among anchors with high similarity
    let changed = true;
    while (changed && anchors.length > 16) {
      changed = false;
      for (let i = anchors.length - 1; i >= 0; i--) {
        if (anchors[i]!.claimIds.length > 2) continue;
        let bestIdx = -1;
        let bestSim = 0.22;
        for (let j = 0; j < anchors.length; j++) {
          if (i === j) continue;
          const sim = cosineSimilarity(
            anchors[i]!.centroid,
            anchors[j]!.centroid,
          );
          if (sim > bestSim) {
            bestSim = sim;
            bestIdx = j;
          }
        }
        if (bestIdx !== -1) {
          mergeClusterCentroids(anchors[bestIdx]!, anchors[i]!);
          anchors.splice(i, 1);
          changed = true;
          break;
        }
      }
    }

    return anchors.map((c, idx) => ({
      key: c.key,
      label: c.label,
      partitionBy: "content",
      colorHex: PARTITION_PALETTE[idx % PARTITION_PALETTE.length]!,
      claimIds: c.claimIds,
    }));
  }

  return clusters.map((c, idx) => ({
    key: c.key,
    label: c.label,
    partitionBy: "content",
    colorHex: PARTITION_PALETTE[idx % PARTITION_PALETTE.length]!,
    claimIds: c.claimIds,
  }));
}

/**
 * O(N) Hierarchical Tree Spatial Projection (`partitionBy === "tree"`):
 * Aligns 3D Observatory regions 1-to-1 with the Agent's L1/L2 routing branches,
 * rolling up auto-split L3 sub-branches into their L2 Macro Branch (capped cleanly at <= 28 zones).
 */
function buildTreeBranchRegions(
  topics: MemoryTopicDTO[],
  claims: MemoryClaimDTO[],
): SpatialGraphRegionDTO[] {
  const topicMap = new Map(topics.map((t) => [t.id, t]));
  const macroBuckets = new Map<
    string,
    {
      label: string;
      domainKind: string;
      colorHex: string;
      claimIds: string[];
    }
  >();

  for (const claim of claims) {
    const topic = topicMap.get(claim.topicId);
    const domainKind = topic?.domainKind || "fact";
    const derived = deriveTopicTreePath(
      domainKind,
      topic?.canonicalKey || "general",
    );
    const rawPath =
      topic?.treePath && topic.treePath !== "/"
        ? topic.treePath
        : derived.treePath;
    const segs = rawPath.split("/").filter(Boolean);
    const macroSegs = segs.slice(0, Math.min(2, segs.length));
    const macroKey = `tree:/${macroSegs.join("/")}`;
    const macroLabel =
      macroSegs.length > 0
        ? macroSegs
            .map((s) =>
              s
                .split(/[_-]+/)
                .filter(Boolean)
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(" "),
            )
            .join(" › ")
        : derived.macroLabel;

    const existing = macroBuckets.get(macroKey);
    if (existing) {
      existing.claimIds.push(claim.id);
    } else {
      macroBuckets.set(macroKey, {
        label: macroLabel,
        domainKind,
        colorHex: DOMAIN_COLORS[domainKind] || PARTITION_PALETTE[0]!,
        claimIds: [claim.id],
      });
    }
  }

  const entries = Array.from(macroBuckets.entries());
  const MAX_TREE_ZONES = 28;
  if (entries.length <= MAX_TREE_ZONES) {
    return entries.map(([key, val]) => ({
      key,
      label: val.label,
      partitionBy: "tree",
      colorHex: val.colorHex,
      claimIds: val.claimIds,
    }));
  }

  // Roll up small tail macro-branches into their L1 Domain Pillar so 3D space stays readable
  entries.sort((a, b) => b[1].claimIds.length - a[1].claimIds.length);
  const kept = entries.slice(0, 19);
  const tail = entries.slice(19);
  const pillarRollup = new Map<
    string,
    { label: string; colorHex: string; claimIds: string[] }
  >();

  for (const [, val] of tail) {
    const pKey = `tree:/${val.domainKind}`;
    const pTitle = val.domainKind
      .replace(/_/g, " ")
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
    const existing = pillarRollup.get(pKey);
    if (existing) {
      existing.claimIds.push(...val.claimIds);
    } else {
      pillarRollup.set(pKey, {
        label: `${pTitle} › Other Branches`,
        colorHex: DOMAIN_COLORS[val.domainKind] || PARTITION_PALETTE[0]!,
        claimIds: [...val.claimIds],
      });
    }
  }

  return [
    ...kept.map(([key, val]) => ({
      key,
      label: val.label,
      partitionBy: "tree" as const,
      colorHex: val.colorHex,
      claimIds: val.claimIds,
    })),
    ...Array.from(pillarRollup.entries()).map(([key, val]) => ({
      key,
      label: val.label,
      partitionBy: "tree" as const,
      colorHex: val.colorHex,
      claimIds: val.claimIds,
    })),
  ];
}

/**
 * Computes deterministic spatial partition regions and concise 3D node labels
 * for the Read-Only 3D Memory Observatory.
 */
export function buildSpatialGraphProjection(
  topics: MemoryTopicDTO[],
  claims: MemoryClaimDTO[],
  partitionBy: MemoryGraphPartitionMode,
  agentNames: Map<string, string> = new Map(),
): {
  regions: SpatialGraphRegionDTO[];
  shortLabels: Record<string, string>;
} {
  const shortLabels: Record<string, string> = {};
  for (const c of claims) {
    shortLabels[c.id] = buildConciseClaimLabel(c, 24);
  }

  if (partitionBy === "tree") {
    return {
      regions: buildTreeBranchRegions(topics, claims),
      shortLabels,
    };
  }

  if (partitionBy === "content") {
    return {
      regions: clusterClaimsByContent(claims),
      shortLabels,
    };
  }

  const topicMap = new Map(topics.map((t) => [t.id, t]));
  const buckets = new Map<
    string,
    { label: string; colorHex: string; claimIds: string[] }
  >();

  claims.forEach((claim) => {
    const topic = topicMap.get(claim.topicId);
    let key = claim.topicId;
    let label = topic?.label || "General Topic";
    let colorHex =
      DOMAIN_COLORS[topic?.domainKind || "fact"] || PARTITION_PALETTE[0]!;

    if (partitionBy === "type") {
      const dk = topic?.domainKind || "fact";
      key = `type:${dk}`;
      label = dk.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
      colorHex = DOMAIN_COLORS[dk] || PARTITION_PALETTE[0]!;
    } else if (partitionBy === "trust") {
      key = `trust:${claim.trustState}`;
      label =
        claim.trustState === "corroborated"
          ? "Corroborated"
          : claim.trustState === "unverified"
            ? "Unverified"
            : claim.trustState === "contested"
              ? "Contested"
              : "Retracted";
      colorHex =
        claim.trustState === "corroborated"
          ? "#059669"
          : claim.trustState === "contested"
            ? "#dc2626"
            : claim.trustState === "unverified"
              ? "#d97706"
              : "#64748b";
    } else if (partitionBy === "visibility") {
      key = `vis:${claim.visibilityScope}`;
      label =
        claim.visibilityScope === "user_global"
          ? "Global Recall"
          : claim.visibilityScope === "agent_scoped"
            ? "Agent Scoped"
            : "Hidden (Private)";
      colorHex =
        claim.visibilityScope === "user_private"
          ? "#64748b"
          : claim.visibilityScope === "agent_scoped"
            ? "#7c3aed"
            : "#0284c7";
    } else if (partitionBy === "agent") {
      const agId = claim.learnedByAgentId || "global";
      key = `agent:${agId}`;
      label = claim.learnedByAgentId
        ? agentNames.get(claim.learnedByAgentId) || claim.learnedByAgentId
        : "Shared / Imported";
      colorHex =
        PARTITION_PALETTE[buckets.size % PARTITION_PALETTE.length] || "#4f46e5";
    }

    const existing = buckets.get(key);
    if (existing) {
      existing.claimIds.push(claim.id);
    } else {
      buckets.set(key, { label, colorHex, claimIds: [claim.id] });
    }
  });

  const regions: SpatialGraphRegionDTO[] = Array.from(buckets.entries()).map(
    ([key, val]) => ({
      key,
      label: val.label,
      partitionBy,
      colorHex: val.colorHex,
      claimIds: val.claimIds,
    }),
  );

  return { regions, shortLabels };
}
