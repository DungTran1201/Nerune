import type {
  AgentMemoryPolicyDTO,
  ClaimDetailResponseDTO,
  LearningLogResponseDTO,
  MemoryClaimDTO,
  MemoryGraphPartitionMode,
  MemoryGraphPreferencesDTO,
  MemoryGraphViewResponseDTO,
  MemoryOverviewResponseDTO,
  SensitiveMemoryPolicy,
  TopicWithClaimsDTO,
  TrustState,
  UserMemoryProfileDTO,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { StoreActionContext } from "./store-types.js";

/** Creates Autonomous Memory Observatory & Governance actions (AMEM-10). */
export function createMemoryObservatoryActions(ctx: StoreActionContext) {
  const { state, apiRequest } = ctx;

  async function fetchMemoryOverview(): Promise<MemoryOverviewResponseDTO | null> {
    state.memoryObservatoryError = null;
    try {
      const overview = (await apiRequest(
        "/api/v1/memory/overview",
      )) as MemoryOverviewResponseDTO;
      if (overview?.profile) {
        state.memoryOverview = overview;
        if (overview.profile.graphPreferences) {
          state.memoryGraphPreferences = {
            ...state.memoryGraphPreferences,
            ...overview.profile.graphPreferences,
          };
        }
      }
      return overview;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory observatory overview";
      return null;
    }
  }

  async function updateGlobalMemoryPolicy(
    patch: Partial<{
      globalLearningEnabled: boolean;
      globalMemoryUsageEnabled: boolean;
      sensitiveMemoryPolicy: SensitiveMemoryPolicy;
      softForgetRetentionDays: number;
      graphPreferences: Partial<MemoryGraphPreferencesDTO>;
    }>,
  ): Promise<UserMemoryProfileDTO> {
    const prevOverview = state.memoryOverview
      ? {
          ...state.memoryOverview,
          profile: { ...state.memoryOverview.profile },
        }
      : null;
    if (state.memoryOverview) {
      Object.assign(state.memoryOverview.profile, patch);
    }
    try {
      const updated = (await apiRequest("/api/v1/memory/policies/global", {
        method: "PATCH",
        body: JSON.stringify(patch),
      })) as UserMemoryProfileDTO;
      if (state.memoryOverview && updated) {
        state.memoryOverview.profile = updated;
      }
      return updated;
    } catch (err: any) {
      if (prevOverview) {
        state.memoryOverview = prevOverview;
      }
      state.errorMessage =
        err?.message || "Failed to update global memory policy";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function updateAgentMemoryPolicy(
    agentId: string,
    patch: Partial<{
      memoryContextEnabled: boolean;
      memoryLearningEnabled: boolean;
      defaultVisibilityScope: Exclude<VisibilityScope, "user_private">;
    }>,
  ): Promise<AgentMemoryPolicyDTO> {
    const prevPolicies = state.memoryOverview
      ? state.memoryOverview.agentPolicies.map((p) => ({ ...p }))
      : null;
    if (state.memoryOverview) {
      const target = state.memoryOverview.agentPolicies.find(
        (p) => p.agentId === agentId,
      );
      if (target) Object.assign(target, patch);
    }
    try {
      const updated = (await apiRequest(
        `/api/v1/memory/policies/agents/${encodeURIComponent(agentId)}`,
        {
          method: "PATCH",
          body: JSON.stringify(patch),
        },
      )) as AgentMemoryPolicyDTO;
      if (state.memoryOverview && updated) {
        const idx = state.memoryOverview.agentPolicies.findIndex(
          (p) => p.agentId === agentId,
        );
        if (idx >= 0) {
          state.memoryOverview.agentPolicies[idx] = updated;
        } else {
          state.memoryOverview.agentPolicies.push(updated);
        }
      }
      return updated;
    } catch (err: any) {
      if (state.memoryOverview && prevPolicies) {
        state.memoryOverview.agentPolicies = prevPolicies;
      }
      state.errorMessage =
        err?.message || "Failed to update agent memory policy";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function fetchMemoryTopics(filters?: {
    query?: string;
    trustState?: TrustState | "all";
    visibilityScope?: VisibilityScope | "all";
  }): Promise<TopicWithClaimsDTO[]> {
    state.memoryObservatoryLoading = true;
    state.memoryObservatoryError = null;
    try {
      const params = new URLSearchParams();
      if (filters?.query?.trim()) params.set("query", filters.query.trim());
      if (filters?.trustState && filters.trustState !== "all") {
        params.set("trustState", filters.trustState);
      }
      if (filters?.visibilityScope && filters.visibilityScope !== "all") {
        params.set("visibilityScope", filters.visibilityScope);
      }
      const qs = params.toString();
      const res = (await apiRequest(
        `/api/v1/memory/topics${qs ? `?${qs}` : ""}`,
      )) as { topics?: TopicWithClaimsDTO[] };
      const topics = Array.isArray(res?.topics) ? res.topics : [];
      state.memoryTopics = topics;
      return topics;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory topics";
      return [];
    } finally {
      state.memoryObservatoryLoading = false;
    }
  }

  async function fetchClaimDetail(
    claimId: string,
  ): Promise<ClaimDetailResponseDTO | null> {
    state.memoryObservatoryError = null;
    try {
      const detail = (await apiRequest(
        `/api/v1/memory/claims/${encodeURIComponent(claimId)}`,
      )) as ClaimDetailResponseDTO;
      state.selectedClaimDetail = detail;
      return detail;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load claim detail";
      return null;
    }
  }

  async function fetchLearningLog(
    limit: number = 80,
  ): Promise<LearningLogResponseDTO | null> {
    try {
      const log = (await apiRequest(
        `/api/v1/memory/learning-log?limit=${limit}`,
      )) as LearningLogResponseDTO;
      if (log) {
        state.memoryLearningLog = log;
      }
      return log;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load learning activity";
      return null;
    }
  }

  async function fetchObservatoryGraph(
    partitionBy?: MemoryGraphPartitionMode,
  ): Promise<MemoryGraphViewResponseDTO | null> {
    const mode = partitionBy ?? state.memoryGraphPreferences.partitionBy;
    const limit = Math.max(
      100,
      Math.min(2000, state.memoryGraphPreferences.maxVisibleNodes ?? 600),
    );
    try {
      const graph = (await apiRequest(
        `/api/v1/memory/graph?partitionBy=${encodeURIComponent(mode)}&limit=${limit}`,
      )) as MemoryGraphViewResponseDTO;
      if (graph && Array.isArray(graph.claims)) {
        state.memoryObservatoryGraph = graph;
      }
      return graph;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory graph";
      return null;
    }
  }

  async function updateMemoryGraphPreferences(
    patch: Partial<MemoryGraphPreferencesDTO>,
  ): Promise<void> {
    const prevPrefs = { ...state.memoryGraphPreferences };
    const nextPrefs = { ...prevPrefs, ...patch };
    state.memoryGraphPreferences = nextPrefs;
    try {
      await updateGlobalMemoryPolicy({ graphPreferences: nextPrefs });
      if (
        (patch.partitionBy && patch.partitionBy !== prevPrefs.partitionBy) ||
        (patch.maxVisibleNodes !== undefined &&
          patch.maxVisibleNodes !== prevPrefs.maxVisibleNodes)
      ) {
        await fetchObservatoryGraph(nextPrefs.partitionBy);
      }
    } catch (err) {
      state.memoryGraphPreferences = prevPrefs;
      throw err;
    }
  }

  async function fetchMemoryTrash(): Promise<MemoryClaimDTO[]> {
    try {
      const res = (await apiRequest("/api/v1/memory/trash")) as {
        items?: MemoryClaimDTO[];
      };
      const items = Array.isArray(res?.items) ? res.items : [];
      state.memoryTrash = items;
      return items;
    } catch (err: any) {
      state.memoryObservatoryError =
        err?.message || "Failed to load memory trash";
      return [];
    }
  }

  async function loadObservatoryData(filters?: {
    query?: string;
    trustState?: TrustState | "all";
    visibilityScope?: VisibilityScope | "all";
  }): Promise<void> {
    state.memoryObservatoryLoading = true;
    state.memoryObservatoryError = null;
    try {
      await Promise.all([
        fetchMemoryOverview(),
        fetchMemoryTopics(filters),
        fetchLearningLog(),
        fetchObservatoryGraph(),
        fetchMemoryTrash(),
      ]);
    } finally {
      state.memoryObservatoryLoading = false;
    }
  }

  async function submitClaimFeedback(
    claimId: string,
    action: "corroborate" | "contest",
    note?: string,
  ): Promise<MemoryClaimDTO | null> {
    const res = (await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/feedback`,
      {
        method: "POST",
        body: JSON.stringify({ action, note }),
      },
    )) as { claim?: MemoryClaimDTO };
    await Promise.all([
      fetchMemoryOverview(),
      fetchMemoryTopics(),
      fetchObservatoryGraph(),
      state.selectedClaimDetail?.claim.id === claimId
        ? fetchClaimDetail(claimId)
        : Promise.resolve(null),
    ]);
    return res?.claim ?? null;
  }

  async function updateClaimVisibility(
    claimId: string,
    visibilityScope: VisibilityScope,
  ): Promise<MemoryClaimDTO | null> {
    const prevTopics = state.memoryTopics.map((t) => ({
      ...t,
      claims: t.claims.map((c) => ({ ...c })),
    }));
    for (const topic of state.memoryTopics) {
      const c = topic.claims.find((item) => item.id === claimId);
      if (c) c.visibilityScope = visibilityScope;
    }
    try {
      const res = (await apiRequest(
        `/api/v1/memory/claims/${encodeURIComponent(claimId)}/visibility`,
        {
          method: "PATCH",
          body: JSON.stringify({ visibilityScope }),
        },
      )) as { claim?: MemoryClaimDTO };
      await Promise.all([
        fetchMemoryTopics(),
        fetchObservatoryGraph(),
        state.selectedClaimDetail?.claim.id === claimId
          ? fetchClaimDetail(claimId)
          : Promise.resolve(null),
      ]);
      return res?.claim ?? null;
    } catch (err: any) {
      state.memoryTopics = prevTopics;
      state.errorMessage =
        err?.message || "Failed to update claim visibility scope";
      state.memoryObservatoryError = state.errorMessage;
      throw err;
    }
  }

  async function forgetClaim(
    claimId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean = false,
  ): Promise<void> {
    await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/forget`,
      {
        method: "POST",
        body: JSON.stringify({ mode, confirmIrreversible }),
      },
    );
    if (state.selectedClaimDetail?.claim.id === claimId) {
      state.selectedClaimDetail = null;
    }
    await loadObservatoryData();
  }

  async function restoreSoftForgottenClaim(claimId: string): Promise<void> {
    await apiRequest(
      `/api/v1/memory/claims/${encodeURIComponent(claimId)}/restore`,
      {
        method: "POST",
        body: "{}",
      },
    );
    await loadObservatoryData();
  }

  async function forgetAllClaims(confirmIrreversible: boolean): Promise<void> {
    await apiRequest("/api/v1/memory/forget-all", {
      method: "POST",
      body: JSON.stringify({ confirmIrreversible }),
    });
    state.selectedClaimDetail = null;
    await loadObservatoryData();
  }

  async function exportVerifiedMemory(): Promise<Record<string, unknown>> {
    return (await apiRequest("/api/v1/memory/export")) as Record<
      string,
      unknown
    >;
  }

  async function restoreVerifiedMemory(
    bundle: unknown,
  ): Promise<{ restoredClaims: number; tombstonedSkipped: number }> {
    const res = (await apiRequest("/api/v1/memory/restore", {
      method: "POST",
      body: JSON.stringify(bundle),
    })) as { restoredClaims: number; tombstonedSkipped: number };
    await loadObservatoryData();
    return res;
  }

  return {
    fetchMemoryOverview,
    updateGlobalMemoryPolicy,
    updateAgentMemoryPolicy,
    fetchMemoryTopics,
    fetchClaimDetail,
    fetchLearningLog,
    fetchObservatoryGraph,
    updateMemoryGraphPreferences,
    fetchMemoryTrash,
    loadObservatoryData,
    submitClaimFeedback,
    updateClaimVisibility,
    forgetClaim,
    restoreSoftForgottenClaim,
    forgetAllClaims,
    exportVerifiedMemory,
    restoreVerifiedMemory,
  };
}
