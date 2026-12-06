import { nextTick, onBeforeUnmount, onMounted, ref, type Ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  ClaimSynapseRelType,
  MemoryClaimDTO,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  SensitiveMemoryPolicy,
  VisibilityScope,
} from "@vrm/platform-contracts";
import type { FlyoutMode, SettingsTab } from "./memory-view-constants.js";
import { useMemoryGraphProjections } from "./useMemoryGraphProjections.js";

/** Manages Autonomous Memory Observatory flyouts, filters, and governance actions. */
export function useMemoryObservatoryState(
  onScrollToClaim?: (claimId: string) => void,
) {
  const store = useAppStore();
  const projections = useMemoryGraphProjections(store.state);

  const flyoutMode = ref<FlyoutMode>(null);
  const activeSettingsTab = ref<SettingsTab>("layout");
  const filterDrawerOpen = ref(false);
  const collapsedRegions = ref<Record<string, boolean>>({});
  const selectedDocumentId = ref<string | null>(null);

  const noticeMessage = ref<string | null>(null);
  const localError = ref<string | null>(null);
  const confirmingHardForgetId = ref<string | null>(null);
  const confirmingHardForgetSourceId = ref<string | null>(null);
  const includeForgottenSources = ref(false);
  const confirmingForgetAll = ref(false);

  const exportedBundleJson: Ref<string | null> = ref(null);
  const exportedChecksum: Ref<string | null> = ref(null);
  const restoreInputJson = ref("");

  function showNotice(msg: string) {
    noticeMessage.value = msg;
    setTimeout(() => {
      if (noticeMessage.value === msg) noticeMessage.value = null;
    }, 3000);
  }

  function toggleRegionCollapse(key: string) {
    collapsedRegions.value = {
      ...collapsedRegions.value,
      [key]: !collapsedRegions.value[key],
    };
  }

  async function selectClaimAndSync(claimId: string) {
    localError.value = null;
    confirmingHardForgetId.value = null;
    selectedDocumentId.value = null;

    for (const reg of projections.partitionRegions.value) {
      if (reg.claims.some((c) => c.id === claimId)) {
        if (collapsedRegions.value[reg.key]) {
          collapsedRegions.value = {
            ...collapsedRegions.value,
            [reg.key]: false,
          };
        }
        break;
      }
    }

    flyoutMode.value = "claim";
    await store.fetchClaimDetail(claimId);
    await nextTick();
    onScrollToClaim?.(claimId);
  }

  function openSettingsFlyout(tab: SettingsTab = "layout") {
    const sameTab =
      flyoutMode.value === "settings" && activeSettingsTab.value === tab;
    activeSettingsTab.value = tab;
    flyoutMode.value = sameTab ? null : "settings";
    if (tab === "sources" && !sameTab) {
      void store.loadIngestedSources(includeForgottenSources.value);
    }
  }

  function selectSettingsTab(tab: SettingsTab) {
    activeSettingsTab.value = tab;
    flyoutMode.value = "settings";
    if (tab === "sources") {
      void store.loadIngestedSources(includeForgottenSources.value);
    }
  }

  function openIngestFlyout() {
    flyoutMode.value = flyoutMode.value === "ingest" ? null : "ingest";
  }

  function exitFocusMode() {
    store.state.selectedClaimDetail = null;
    selectedDocumentId.value = null;
    confirmingHardForgetId.value = null;
    if (flyoutMode.value === "claim") flyoutMode.value = null;
  }

  function closeFlyout() {
    if (flyoutMode.value === "claim") {
      exitFocusMode();
      return;
    }
    flyoutMode.value = null;
  }

  function handleSelectDocument(docId: string) {
    selectedDocumentId.value =
      selectedDocumentId.value === docId ? null : docId;
    store.state.selectedClaimDetail = null;
    confirmingHardForgetId.value = null;
    if (selectedDocumentId.value) {
      activeSettingsTab.value = "sources";
      flyoutMode.value = "settings";
      void store.loadIngestedSources(includeForgottenSources.value);
    }
  }

  async function handleToggleDocumentRoots() {
    const next = !(projections.graphPrefs.value.showDocumentRoots ?? false);
    if (!next) selectedDocumentId.value = null;
    try {
      await store.updateMemoryGraphPreferences({ showDocumentRoots: next });
      showNotice(
        next
          ? "Source document nodes shown in 3D Graph."
          : "Source document nodes hidden from 3D Graph.",
      );
    } catch (err: any) {
      localError.value =
        err?.message || "Failed to toggle source document nodes";
    }
  }

  function handleSelectSynapse(syn: MemorySynapseDTO) {
    const currentId = projections.selectedDetail.value?.claim.id;
    const targetId =
      syn.sourceClaimId === currentId ? syn.targetClaimId : syn.sourceClaimId;
    if (targetId) void selectClaimAndSync(targetId);
  }

  async function handleToggleSynapseType(relType: ClaimSynapseRelType) {
    const current = new Set(
      projections.graphPrefs.value.hiddenSynapseTypes ?? [],
    );
    if (current.has(relType)) current.delete(relType);
    else current.add(relType);
    try {
      await store.updateMemoryGraphPreferences({
        hiddenSynapseTypes: Array.from(current),
      });
    } catch (err: any) {
      localError.value = err?.message || "Failed to update synapse filter";
    }
  }

  async function handleMaxVisibleNodesChange(ev: Event) {
    const nextLimit = Number((ev.target as HTMLSelectElement).value);
    if (!Number.isFinite(nextLimit)) return;
    try {
      await store.updateMemoryGraphPreferences({ maxVisibleNodes: nextLimit });
    } catch (err: any) {
      localError.value = err?.message || "Failed to update node budget";
    }
  }

  async function handlePartitionChange(mode: MemoryGraphPartitionMode) {
    localError.value = null;
    store.state.selectedClaimDetail = null;
    selectedDocumentId.value = null;
    try {
      await store.updateMemoryGraphPreferences({ partitionBy: mode });
      showNotice(`3D space partitioned by ${mode}.`);
    } catch (err: any) {
      localError.value = err?.message || "Failed to update graph partitioning";
    }
  }

  async function handleLabelDensityChange(ev: Event) {
    const density = (ev.target as HTMLSelectElement)
      .value as MemoryGraphLabelDensity;
    try {
      await store.updateMemoryGraphPreferences({ labelDensity: density });
    } catch (err: any) {
      localError.value = err?.message || "Failed to update label density";
    }
  }

  async function handleToggleGraphFlag(
    field: "showSynapses" | "showRegionHalos" | "showDocumentRoots",
    ev: Event,
  ) {
    const checked = (ev.target as HTMLInputElement).checked;
    if (field === "showDocumentRoots" && !checked) {
      selectedDocumentId.value = null;
    }
    try {
      await store.updateMemoryGraphPreferences({ [field]: checked });
    } catch (err: any) {
      localError.value =
        err?.message || "Failed to update graph display setting";
    }
  }

  async function handleToggleGlobalLearning(ev: Event) {
    localError.value = null;
    const checked = (ev.target as HTMLInputElement).checked;
    try {
      await store.updateGlobalMemoryPolicy({ globalLearningEnabled: checked });
      showNotice(
        checked
          ? "Autonomous memory learning enabled."
          : "Autonomous memory learning paused globally.",
      );
    } catch (err: any) {
      localError.value =
        err?.message || "Failed to update global learning policy";
    }
  }

  async function handleToggleGlobalUsage(ev: Event) {
    localError.value = null;
    const checked = (ev.target as HTMLInputElement).checked;
    try {
      await store.updateGlobalMemoryPolicy({
        globalMemoryUsageEnabled: checked,
      });
      showNotice(
        checked
          ? "Memory recall enabled in companion context."
          : "Memory recall paused across all agents.",
      );
    } catch (err: any) {
      localError.value = err?.message || "Failed to update memory usage policy";
    }
  }

  async function handleSensitivePolicyChange(ev: Event) {
    localError.value = null;
    const policy = (ev.target as HTMLSelectElement)
      .value as SensitiveMemoryPolicy;
    try {
      await store.updateGlobalMemoryPolicy({ sensitiveMemoryPolicy: policy });
      showNotice(`Sensitive memory policy set to "${policy}".`);
    } catch (err: any) {
      localError.value = err?.message || "Failed to update sensitive policy";
    }
  }

  async function handleToggleAgentPolicy(
    agentId: string,
    field: "memoryContextEnabled" | "memoryLearningEnabled",
    ev: Event,
  ) {
    localError.value = null;
    const checked = (ev.target as HTMLInputElement).checked;
    try {
      await store.updateAgentMemoryPolicy(agentId, { [field]: checked });
      showNotice(`Updated policy for ${projections.agentLabel(agentId)}.`);
    } catch (err: any) {
      localError.value = err?.message || "Failed to update agent policy";
    }
  }

  async function handleFeedback(
    claimId: string,
    action: "corroborate" | "contest",
  ) {
    localError.value = null;
    try {
      await store.submitClaimFeedback(claimId, action);
      showNotice(
        action === "corroborate"
          ? "Claim corroborated by user."
          : "Claim marked contested for verification.",
      );
    } catch (err: any) {
      localError.value = err?.message || "Failed to submit claim feedback";
    }
  }

  async function handleToggleVisibility(claim: MemoryClaimDTO) {
    localError.value = null;
    const nextScope: VisibilityScope =
      claim.visibilityScope === "user_private" ? "user_global" : "user_private";
    try {
      await store.updateClaimVisibility(claim.id, nextScope);
      showNotice(
        nextScope === "user_private"
          ? "Claim hidden from agent recall (user_private)."
          : "Claim restored to active user_global recall.",
      );
    } catch (err: any) {
      localError.value = err?.message || "Failed to update claim visibility";
    }
  }

  async function handleSoftForget(claimId: string) {
    localError.value = null;
    try {
      await store.forgetClaim(claimId, "soft", false);
      confirmingHardForgetId.value = null;
      if (projections.selectedDetail.value?.claim.id === claimId) {
        flyoutMode.value = null;
      }
      showNotice("Moved claim to Trash (30-day recovery window).");
    } catch (err: any) {
      localError.value = err?.message || "Failed to soft-forget claim";
    }
  }

  async function handleHardForget(claimId: string) {
    localError.value = null;
    try {
      await store.forgetClaim(claimId, "hard", true);
      confirmingHardForgetId.value = null;
      if (projections.selectedDetail.value?.claim.id === claimId) {
        flyoutMode.value = null;
      }
      showNotice("Claim permanently purged with tombstone.");
    } catch (err: any) {
      localError.value = err?.message || "Failed to permanently purge claim";
    }
  }

  async function handleRestoreFromTrash(claimId: string) {
    localError.value = null;
    try {
      await store.restoreSoftForgottenClaim(claimId);
      showNotice("Claim restored from Trash and queued for re-indexing.");
    } catch (err: any) {
      localError.value = err?.message || "Failed to restore claim from Trash";
    }
  }

  async function handleForgetAll() {
    localError.value = null;
    try {
      await store.forgetAllClaims(true);
      confirmingForgetAll.value = false;
      flyoutMode.value = null;
      showNotice("All local memories purged with tombstones.");
    } catch (err: any) {
      localError.value = err?.message || "Failed to purge all memories";
    }
  }

  async function handleExportBackup() {
    localError.value = null;
    try {
      const bundle = await store.exportVerifiedMemory();
      exportedChecksum.value =
        typeof bundle.checksumSha256 === "string"
          ? bundle.checksumSha256
          : null;
      exportedBundleJson.value = JSON.stringify(bundle, null, 2);
      showNotice("Verified SHA-256 memory backup exported.");
    } catch (err: any) {
      localError.value = err?.message || "Failed to export verified backup";
    }
  }

  async function handleRestoreBackup() {
    localError.value = null;
    const raw = restoreInputJson.value.trim();
    if (!raw) {
      localError.value = "Paste a verified backup JSON payload first.";
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      const res = await store.restoreVerifiedMemory(parsed);
      restoreInputJson.value = "";
      showNotice(
        `Restore complete: ${res.restoredClaims} claim(s) restored, ${res.tombstonedSkipped} blocked by tombstone.`,
      );
    } catch (err: any) {
      localError.value =
        err?.message || "Backup checksum validation failed or invalid JSON.";
    }
  }

  async function handleToggleIncludeForgottenSources(ev: Event) {
    includeForgottenSources.value = (ev.target as HTMLInputElement).checked;
    await store.loadIngestedSources(includeForgottenSources.value);
  }

  async function handleForgetSource(
    documentId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean,
  ) {
    localError.value = null;
    try {
      const res = await store.forgetIngestedSource(
        documentId,
        mode,
        confirmIrreversible,
      );
      confirmingHardForgetSourceId.value = null;
      await store.loadIngestedSources(includeForgottenSources.value);
      if (res) {
        showNotice(
          mode === "hard"
            ? `Hard-forgot source document (${res.purgedClaimsCount} purged, ${res.preservedClaimsCount} preserved).`
            : `Soft-forgot source document (${res.preservedClaimsCount} independent claims preserved).`,
        );
      }
    } catch (err: any) {
      localError.value = err?.message || "Failed to forget source document";
    }
  }

  function handleGlobalKeydown(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    if (store.state.selectedClaimDetail || flyoutMode.value === "claim") {
      exitFocusMode();
    } else if (flyoutMode.value !== null) {
      closeFlyout();
    }
  }

  onMounted(() => {
    window.addEventListener("keydown", handleGlobalKeydown);
    if (store.state.isAuthenticated) {
      store.initIngestProgressSync();
      void store.loadObservatoryData();
      void store.loadIngestedSources(includeForgottenSources.value);
      void store.loadIngestBatches();
    }
  });

  onBeforeUnmount(() => {
    window.removeEventListener("keydown", handleGlobalKeydown);
  });

  return {
    store,
    ...projections,
    flyoutMode,
    activeSettingsTab,
    filterDrawerOpen,
    collapsedRegions,
    selectedDocumentId,
    noticeMessage,
    localError,
    confirmingHardForgetId,
    confirmingHardForgetSourceId,
    includeForgottenSources,
    confirmingForgetAll,
    exportedBundleJson,
    exportedChecksum,
    restoreInputJson,
    showNotice,
    toggleRegionCollapse,
    selectClaimAndSync,
    openSettingsFlyout,
    selectSettingsTab,
    openIngestFlyout,
    exitFocusMode,
    closeFlyout,
    handleSelectDocument,
    handleToggleDocumentRoots,
    handleSelectSynapse,
    handleToggleSynapseType,
    handleMaxVisibleNodesChange,
    handlePartitionChange,
    handleLabelDensityChange,
    handleToggleGraphFlag,
    handleToggleGlobalLearning,
    handleToggleGlobalUsage,
    handleSensitivePolicyChange,
    handleToggleAgentPolicy,
    handleFeedback,
    handleToggleVisibility,
    handleSoftForget,
    handleHardForget,
    handleRestoreFromTrash,
    handleForgetAll,
    handleExportBackup,
    handleRestoreBackup,
    handleToggleIncludeForgottenSources,
    handleForgetSource,
  };
}
