import { computed, ref } from "vue";
import type {
  GraphSourceDocumentNodeDTO,
  MemoryClaimDTO,
  MemorySynapseDTO,
  TopicDomainKind,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { AppState } from "@vrm/app-core";
import {
  buildClientPartitionRegions,
  summarizeClaimLabel,
} from "../utils/spatial-graph-layout.js";

/** Computes reactive graph topics, filtered claims, and partitioned regions. */
export function useMemoryGraphProjections(state: AppState) {
  const searchQuery = ref("");
  const trustFilter = ref<TrustState | "all">("all");
  const visibilityFilter = ref<VisibilityScope | "all">("all");
  const domainFilter = ref<TopicDomainKind | "all">("all");

  const overview = computed(() => state.memoryOverview);
  const selectedDetail = computed(() => state.selectedClaimDetail);
  const learningLog = computed(() => state.memoryLearningLog);
  const graphView = computed(() => state.memoryObservatoryGraph);
  const trashItems = computed(() => state.memoryTrash);
  const graphPrefs = computed(() => state.memoryGraphPreferences);
  const ingestedSources = computed(() => state.ingestedSources);

  const agentNameMap = computed(() => {
    const map: Record<string, string> = {};
    for (const a of state.agents) {
      map[a.id] = a.name;
    }
    return map;
  });

  const allActiveTopics = computed(() => {
    if (graphView.value?.topics && graphView.value.topics.length > 0) {
      return graphView.value.topics;
    }
    return state.memoryTopics.map((t) => ({
      id: t.id,
      userId: t.userId,
      canonicalKey: t.canonicalKey,
      label: t.label,
      domainKind: t.domainKind,
      needsConsolidation: t.needsConsolidation,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    }));
  });

  const allActiveClaims = computed<MemoryClaimDTO[]>(() => {
    if (graphView.value?.claims && graphView.value.claims.length > 0) {
      return graphView.value.claims;
    }
    return state.memoryTopics.flatMap((t) => t.claims);
  });

  const allSynapses = computed<MemorySynapseDTO[]>(
    () => graphView.value?.synapses || [],
  );
  const allDocuments = computed<GraphSourceDocumentNodeDTO[]>(
    () => graphView.value?.documents || [],
  );
  const claimEvidenceCounts = computed<Record<string, number>>(
    () => graphView.value?.claimEvidenceCounts || {},
  );
  const totalActiveClaims = computed<number>(
    () =>
      graphView.value?.totalActiveClaims ??
      overview.value?.counts.activeClaims ??
      filteredClaims.value.length,
  );

  const topicLookup = computed(
    () => new Map(allActiveTopics.value.map((t) => [t.id, t])),
  );

  const filteredClaims = computed(() => {
    const q = searchQuery.value.trim().toLowerCase();
    const tFilter = trustFilter.value;
    const vFilter = visibilityFilter.value;
    const dFilter = domainFilter.value;

    return allActiveClaims.value.filter((c) => {
      const topic = topicLookup.value.get(c.topicId);
      if (tFilter !== "all" && c.trustState !== tFilter) return false;
      if (vFilter !== "all" && c.visibilityScope !== vFilter) return false;
      if (dFilter !== "all" && topic?.domainKind !== dFilter) return false;
      if (!q) return true;
      return (
        c.statement.toLowerCase().includes(q) ||
        (topic?.label.toLowerCase().includes(q) ?? false) ||
        (topic?.canonicalKey.toLowerCase().includes(q) ?? false) ||
        (c.subjectSlot ? c.subjectSlot.toLowerCase().includes(q) : false)
      );
    });
  });

  const partitionRegions = computed(() => {
    const mode = graphPrefs.value.partitionBy;
    const claimMap = new Map(filteredClaims.value.map((c) => [c.id, c]));
    const baseRegions =
      graphView.value?.regions &&
      graphView.value.regions.length > 0 &&
      graphView.value.partitionBy === mode
        ? graphView.value.regions
        : buildClientPartitionRegions(
            allActiveTopics.value,
            filteredClaims.value,
            mode,
            agentNameMap.value,
          );

    return baseRegions
      .map((reg) => ({
        ...reg,
        claims: reg.claimIds
          .map((id) => claimMap.get(id))
          .filter((c): c is MemoryClaimDTO => Boolean(c)),
      }))
      .filter((reg) => reg.claims.length > 0);
  });

  function agentLabel(agentId: string | null): string {
    if (!agentId) return "Global Scope";
    return agentNameMap.value[agentId] || agentId;
  }

  function claimShortLabel(claim: MemoryClaimDTO): string {
    return (
      graphView.value?.shortLabels?.[claim.id] || summarizeClaimLabel(claim, 24)
    );
  }

  return {
    searchQuery,
    trustFilter,
    visibilityFilter,
    domainFilter,
    overview,
    selectedDetail,
    learningLog,
    graphView,
    trashItems,
    graphPrefs,
    ingestedSources,
    allActiveTopics,
    allSynapses,
    allDocuments,
    claimEvidenceCounts,
    totalActiveClaims,
    filteredClaims,
    partitionRegions,
    agentLabel,
    claimShortLabel,
  };
}
