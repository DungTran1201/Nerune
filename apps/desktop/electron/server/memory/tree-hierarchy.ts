import type { MemoryClaimDTO, TopicDomainKind } from "@vrm/platform-contracts";
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
  DEFAULT_EMBEDDING_DIMENSIONS,
} from "./indexers.js";

export const TOPIC_SPLIT_THRESHOLD = 64;
export const MAX_TREE_DEPTH = 4;

const TREE_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "have",
  "has",
  "been",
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
  "about",
  "their",
  "there",
  "they",
  "nguoi",
  "người",
  "dung",
  "dùng",
  "thich",
  "thích",
  "dang",
  "đang",
  "trong",
  "cua",
  "của",
  "minh",
  "mình",
  "toi",
  "tôi",
  "claim",
  "memory",
]);

export interface DerivedTreePath {
  treePath: string;
  treeDepth: number;
  segments: string[];
  macroPath: string;
  macroLabel: string;
}

function sanitizePathSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\p{L}-]+/gu, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 48);
}

function formatSegmentTitle(seg: string): string {
  return seg
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Deterministically maps `(domainKind, canonicalKey)` into a normalized 1..4 level
 * materialized tree path (e.g., `("preference", "preference.beverage.coffee")` -> `"/preference/beverage/coffee"`).
 */
export function deriveTopicTreePath(
  domainKind: TopicDomainKind,
  canonicalKey: string,
): DerivedTreePath {
  const domainSeg = sanitizePathSegment(domainKind) || "fact";
  const rawParts = (canonicalKey || "")
    .split(/[./:]+/)
    .map(sanitizePathSegment)
    .filter((s) => s.length > 0);

  const subParts =
    rawParts.length > 0 && rawParts[0] === domainSeg
      ? rawParts.slice(1)
      : rawParts;

  const segments = [domainSeg, ...subParts].slice(0, MAX_TREE_DEPTH);
  const treePath = `/${segments.join("/")}`;
  const treeDepth = segments.length;
  const macroSegments = segments.slice(0, Math.min(2, segments.length));
  const macroPath = `/${macroSegments.join("/")}`;
  const macroLabel = macroSegments.map(formatSegmentTitle).join(" · ");

  return {
    treePath,
    treeDepth,
    segments,
    macroPath,
    macroLabel,
  };
}

export function extractSalientTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_\p{L}]+/u)
    .filter((t) => t.length >= 3 && !TREE_STOP_WORDS.has(t));
}

export function buildBranchSummaryText(
  topicLabel: string,
  statements: string[],
  maxKeywords = 12,
): string {
  if (statements.length === 0) return "";
  const counts = new Map<string, number>();
  for (const stmt of statements) {
    const seenInStmt = new Set<string>();
    for (const tok of extractSalientTokens(stmt)) {
      if (seenInStmt.has(tok)) continue;
      seenInStmt.add(tok);
      counts.set(tok, (counts.get(tok) ?? 0) + 1);
    }
  }
  const topTokens = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxKeywords)
    .map(([tok]) => tok);

  if (topTokens.length === 0) {
    return topicLabel.slice(0, 120);
  }
  const prefix = topicLabel ? `${topicLabel}: ` : "";
  return `${prefix}${topTokens.join(", ")}`.slice(0, 220);
}

export function appendIncrementalSummaryKeywords(
  existingSummary: string,
  topicLabel: string,
  statement: string,
): string {
  if (!existingSummary) {
    return buildBranchSummaryText(topicLabel, [statement], 10);
  }
  if (existingSummary.length >= 200) {
    return existingSummary;
  }
  const lowerExisting = existingSummary.toLowerCase();
  const additions: string[] = [];
  for (const tok of extractSalientTokens(statement)) {
    if (!lowerExisting.includes(tok) && !additions.includes(tok)) {
      additions.push(tok);
      if (additions.length >= 3) break;
    }
  }
  if (additions.length === 0) return existingSummary;
  return `${existingSummary}, ${additions.join(", ")}`.slice(0, 220);
}

export function roundCentroidVector(vec: ArrayLike<number>): number[] {
  const out = new Array<number>(vec.length);
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = Number(vec[i] || 0);
    normSq += v * v;
  }
  const norm = normSq > 0 ? Math.sqrt(normSq) : 1;
  for (let i = 0; i < vec.length; i++) {
    out[i] = Math.round((Number(vec[i] || 0) / norm) * 1_000_000) / 1_000_000;
  }
  return out;
}

/**
 * O(d) incremental running centroid update when adding a new active claim to a branch.
 */
export function computeIncrementalCentroid(
  prevCentroid: ArrayLike<number> | null,
  prevActiveCount: number,
  addedVec: ArrayLike<number>,
): number[] {
  const dims = addedVec.length || DEFAULT_EMBEDDING_DIMENSIONS;
  if (!prevCentroid || prevCentroid.length !== dims || prevActiveCount <= 0) {
    return roundCentroidVector(addedVec);
  }
  const weightPrev = Math.max(1, prevActiveCount);
  const combined = new Float64Array(dims);
  for (let i = 0; i < dims; i++) {
    combined[i] =
      Number(prevCentroid[i] || 0) * weightPrev + Number(addedVec[i] || 0);
  }
  return roundCentroidVector(combined);
}

export function computeBatchCentroid(
  vectors: Array<ArrayLike<number>>,
): number[] | null {
  if (vectors.length === 0) return null;
  const dims = vectors[0]!.length || DEFAULT_EMBEDDING_DIMENSIONS;
  const sum = new Float64Array(dims);
  for (const v of vectors) {
    for (let i = 0; i < dims; i++) {
      sum[i] = (sum[i] ?? 0) + Number(v[i] || 0);
    }
  }
  return roundCentroidVector(sum);
}

export interface SubBranchSplitGroup {
  slug: string;
  labelSuffix: string;
  claims: MemoryClaimDTO[];
  centroid: number[];
  summaryText: string;
}

/**
 * Deterministic farthest-first cosine medoid + 2-pass k-means sub-branch partitioning
 * for overgrown leaf topics (`activeClaimCount > TOPIC_SPLIT_THRESHOLD`).
 */
export function computeSubBranchSplit(
  topicLabel: string,
  claims: MemoryClaimDTO[],
  minClusterSize = 6,
): SubBranchSplitGroup[] | null {
  if (claims.length < minClusterSize * 2) return null;

  const k = Math.min(4, Math.max(2, Math.floor(claims.length / 32)));
  const claimVecs = claims.map((c) =>
    computeDeterministicEmbedding(
      [c.statement, c.subjectSlot || ""].filter(Boolean).join(" "),
    ),
  );

  // 1. Deterministic farthest-first initialization starting from claim[0]
  const centroids: number[][] = [[...claimVecs[0]!]];
  while (centroids.length < k) {
    let farthestIdx = -1;
    let lowestMaxSim = 2;
    for (let i = 0; i < claimVecs.length; i++) {
      let maxSimToExisting = -1;
      for (const cent of centroids) {
        const sim = cosineSimilarity(claimVecs[i]!, cent);
        if (sim > maxSimToExisting) maxSimToExisting = sim;
      }
      if (maxSimToExisting < lowestMaxSim) {
        lowestMaxSim = maxSimToExisting;
        farthestIdx = i;
      }
    }
    if (farthestIdx === -1 || lowestMaxSim > 0.94) {
      break;
    }
    centroids.push([...claimVecs[farthestIdx]!]);
  }

  if (centroids.length < 2) return null;

  // 2. Two refinement passes of spherical k-means
  let assignments = new Array<number>(claims.length).fill(0);
  for (let pass = 0; pass < 2; pass++) {
    const buckets: Array<number[][]> = Array.from(
      { length: centroids.length },
      () => [],
    );
    for (let i = 0; i < claimVecs.length; i++) {
      let bestC = 0;
      let bestSim = -2;
      for (let c = 0; c < centroids.length; c++) {
        const sim = cosineSimilarity(claimVecs[i]!, centroids[c]!);
        if (sim > bestSim) {
          bestSim = sim;
          bestC = c;
        }
      }
      assignments[i] = bestC;
      buckets[bestC]!.push(claimVecs[i]!);
    }
    for (let c = 0; c < centroids.length; c++) {
      if (buckets[c]!.length > 0) {
        const nextCent = computeBatchCentroid(buckets[c]!);
        if (nextCent) centroids[c] = nextCent;
      }
    }
  }

  // 3. Collect clusters and merge tiny clusters (< minClusterSize) into nearest valid cluster
  const grouped = Array.from({ length: centroids.length }, (_, idx) => ({
    centroid: centroids[idx]!,
    claims: [] as MemoryClaimDTO[],
    vecs: [] as number[][],
  }));
  for (let i = 0; i < claims.length; i++) {
    const g = grouped[assignments[i]!]!;
    g.claims.push(claims[i]!);
    g.vecs.push(claimVecs[i]!);
  }

  const valid = grouped.filter((g) => g.claims.length >= minClusterSize);
  if (valid.length < 2) return null;

  const tiny = grouped.filter(
    (g) => g.claims.length > 0 && g.claims.length < minClusterSize,
  );
  for (const orphan of tiny) {
    let bestIdx = 0;
    let bestSim = -2;
    for (let i = 0; i < valid.length; i++) {
      const sim = cosineSimilarity(orphan.centroid, valid[i]!.centroid);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    valid[bestIdx]!.claims.push(...orphan.claims);
    valid[bestIdx]!.vecs.push(...orphan.vecs);
    const updated = computeBatchCentroid(valid[bestIdx]!.vecs);
    if (updated) valid[bestIdx]!.centroid = updated;
  }

  // 4. Derive distinctive slugs & summaries for each sub-branch
  const usedSlugs = new Set<string>();
  return valid.map((group, idx) => {
    const counts = new Map<string, number>();
    for (const c of group.claims) {
      for (const tok of extractSalientTokens(c.statement)) {
        counts.set(tok, (counts.get(tok) ?? 0) + 1);
      }
    }
    const topWords = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 2)
      .map(([w]) => sanitizePathSegment(w))
      .filter(Boolean);

    let baseSlug =
      topWords.length > 0
        ? topWords.join("_").slice(0, 32)
        : `branch_${idx + 1}`;
    if (!baseSlug || usedSlugs.has(baseSlug)) {
      baseSlug = `${baseSlug || "sub"}_${idx + 1}`;
    }
    usedSlugs.add(baseSlug);

    const labelSuffix =
      topWords.length > 0
        ? topWords.map(formatSegmentTitle).join(" / ")
        : `Sub-branch ${idx + 1}`;
    const childLabel = `${topicLabel} › ${labelSuffix}`;

    return {
      slug: baseSlug,
      labelSuffix: childLabel,
      claims: group.claims,
      centroid: group.centroid,
      summaryText: buildBranchSummaryText(
        childLabel,
        group.claims.map((c) => c.statement),
        10,
      ),
    };
  });
}
