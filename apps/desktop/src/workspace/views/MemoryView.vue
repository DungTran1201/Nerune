<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  ClaimSynapseRelType,
  GraphSourceDocumentNodeDTO,
  MemoryClaimDTO,
  MemoryGraphLabelDensity,
  MemoryGraphPartitionMode,
  MemorySynapseDTO,
  SensitiveMemoryPolicy,
  TopicDomainKind,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import MemoryIngestDrawer from "../components/MemoryIngestDrawer.vue";
import NeuralGraphCanvas from "../components/NeuralGraphCanvas.vue";
import {
  buildClientPartitionRegions,
  summarizeClaimLabel,
} from "../utils/spatial-graph-layout";

const store = useAppStore();

type FlyoutMode = "claim" | "settings" | "ingest" | null;
type SettingsTab = "layout" | "policy" | "sources" | "activity" | "trash";

const flyoutMode = ref<FlyoutMode>(null);
const activeSettingsTab = ref<SettingsTab>("layout");
const filterDrawerOpen = ref(false);
const collapsedRegions = ref<Record<string, boolean>>({});
const selectedDocumentId = ref<string | null>(null);

const searchQuery = ref("");
const trustFilter = ref<TrustState | "all">("all");
const visibilityFilter = ref<VisibilityScope | "all">("all");
const domainFilter = ref<TopicDomainKind | "all">("all");

const noticeMessage = ref<string | null>(null);
const localError = ref<string | null>(null);
const confirmingHardForgetId = ref<string | null>(null);
const confirmingHardForgetSourceId = ref<string | null>(null);
const includeForgottenSources = ref(false);
const confirmingForgetAll = ref(false);

const exportedBundleJson = ref<string | null>(null);
const exportedChecksum = ref<string | null>(null);
const restoreInputJson = ref("");

const listContainerRef = ref<HTMLElement | null>(null);

const overview = computed(() => store.state.memoryOverview);
const selectedDetail = computed(() => store.state.selectedClaimDetail);
const learningLog = computed(() => store.state.memoryLearningLog);
const graphView = computed(() => store.state.memoryObservatoryGraph);
const trashItems = computed(() => store.state.memoryTrash);
const graphPrefs = computed(() => store.state.memoryGraphPreferences);
const ingestedSources = computed(() => store.state.ingestedSources);

const agentNameMap = computed(() => {
  const map: Record<string, string> = {};
  for (const a of store.state.agents) {
    map[a.id] = a.name;
  }
  return map;
});

const allActiveTopics = computed(() => {
  if (graphView.value?.topics && graphView.value.topics.length > 0) {
    return graphView.value.topics;
  }
  return store.state.memoryTopics.map((t) => ({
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
  return store.state.memoryTopics.flatMap((t) => t.claims);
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

const topicLookup = computed(() => {
  return new Map(allActiveTopics.value.map((t) => [t.id, t]));
});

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

const PARTITION_OPTIONS: Array<{
  mode: MemoryGraphPartitionMode;
  label: string;
  desc: string;
  icon: string;
}> = [
  {
    mode: "tree",
    label: "Memory Tree",
    desc: "Hierarchical L1/L2 routing branches",
    icon: "layers",
  },
  {
    mode: "topic",
    label: "Topic (Default)",
    desc: "Group by inferred memory topics",
    icon: "tag",
  },
  {
    mode: "content",
    label: "Content Similarity",
    desc: "Cluster semantically related statements",
    icon: "brain",
  },
  {
    mode: "type",
    label: "Knowledge Type",
    desc: "Fact, Preference, Constraint, Goal, Habit",
    icon: "layers",
  },
  {
    mode: "trust",
    label: "Trust State",
    desc: "Corroborated, Unverified, Contested",
    icon: "shield",
  },
  {
    mode: "visibility",
    label: "Visibility Scope",
    desc: "Global Recall, Agent Scoped, Hidden",
    icon: "eye",
  },
  {
    mode: "agent",
    label: "Learned Agent",
    desc: "Group by companion persona",
    icon: "agents",
  },
];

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

function showNotice(msg: string) {
  noticeMessage.value = msg;
  setTimeout(() => {
    if (noticeMessage.value === msg) noticeMessage.value = null;
  }, 3000);
}

function agentLabel(agentId: string | null): string {
  if (!agentId) return "Global Scope";
  return agentNameMap.value[agentId] || agentId;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function claimShortLabel(claim: MemoryClaimDTO): string {
  return (
    graphView.value?.shortLabels?.[claim.id] || summarizeClaimLabel(claim, 24)
  );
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

  // Ensure the group holding this claim is expanded in the Right Liquid Glass list
  for (const reg of partitionRegions.value) {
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
  const container = listContainerRef.value;
  if (container) {
    const escaped = claimId.replace(/"/g, '\\"');
    const cardEl = container.querySelector<HTMLElement>(
      `[data-claim-id="${escaped}"]`,
    );
    cardEl?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }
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

function openIngestFlyout() {
  flyoutMode.value = flyoutMode.value === "ingest" ? null : "ingest";
}

function exitFocusMode() {
  store.state.selectedClaimDetail = null;
  selectedDocumentId.value = null;
  confirmingHardForgetId.value = null;
  if (flyoutMode.value === "claim") {
    flyoutMode.value = null;
  }
}

function closeFlyout() {
  if (flyoutMode.value === "claim") {
    exitFocusMode();
    return;
  }
  flyoutMode.value = null;
}

function handleSelectDocument(docId: string) {
  selectedDocumentId.value = selectedDocumentId.value === docId ? null : docId;
  store.state.selectedClaimDetail = null;
  confirmingHardForgetId.value = null;
  if (selectedDocumentId.value) {
    activeSettingsTab.value = "sources";
    flyoutMode.value = "settings";
    void store.loadIngestedSources(includeForgottenSources.value);
  }
}

async function handleToggleDocumentRoots() {
  const next = !(graphPrefs.value.showDocumentRoots ?? false);
  if (!next) {
    selectedDocumentId.value = null;
  }
  try {
    await store.updateMemoryGraphPreferences({ showDocumentRoots: next });
    showNotice(
      next
        ? "Source document nodes shown in 3D Graph."
        : "Source document nodes hidden from 3D Graph.",
    );
  } catch (err: any) {
    localError.value = err?.message || "Failed to toggle source document nodes";
  }
}

function handleSelectSynapse(syn: MemorySynapseDTO) {
  const currentId = selectedDetail.value?.claim.id;
  const targetId =
    syn.sourceClaimId === currentId ? syn.targetClaimId : syn.sourceClaimId;
  if (targetId) {
    void selectClaimAndSync(targetId);
  }
}

async function handleToggleSynapseType(relType: ClaimSynapseRelType) {
  const current = new Set(graphPrefs.value.hiddenSynapseTypes ?? []);
  if (current.has(relType)) {
    current.delete(relType);
  } else {
    current.add(relType);
  }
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
    localError.value = err?.message || "Failed to update graph display setting";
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
    await store.updateGlobalMemoryPolicy({ globalMemoryUsageEnabled: checked });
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
    showNotice(`Updated policy for ${agentLabel(agentId)}.`);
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
    if (selectedDetail.value?.claim.id === claimId) {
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
    if (selectedDetail.value?.claim.id === claimId) {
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
      typeof bundle.checksumSha256 === "string" ? bundle.checksumSha256 : null;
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
</script>

<template>
  <div id="memory-spatial-stage" class="memory-spatial-viewport">
    <!-- Layer 0: Full-Bleed Interactive 3D Neural Graph Space -->
    <div class="spatial-canvas-backdrop">
      <NeuralGraphCanvas
        :topics="allActiveTopics"
        :claims="filteredClaims"
        :synapses="allSynapses"
        :documents="allDocuments"
        :regions="graphView?.regions"
        :short-labels="graphView?.shortLabels"
        :claim-evidence-counts="claimEvidenceCounts"
        :partition-by="graphPrefs.partitionBy"
        :label-density="graphPrefs.labelDensity"
        :show-synapses="graphPrefs.showSynapses"
        :show-region-halos="graphPrefs.showRegionHalos"
        :show-document-roots="graphPrefs.showDocumentRoots ?? false"
        :hidden-synapse-types="graphPrefs.hiddenSynapseTypes ?? []"
        :max-visible-nodes="graphPrefs.maxVisibleNodes ?? 600"
        :selected-claim-id="selectedDetail?.claim.id || null"
        :selected-document-id="selectedDocumentId"
        @select-claim="selectClaimAndSync"
        @select-document="handleSelectDocument"
        @select-synapse="handleSelectSynapse"
        @toggle-synapse-type="handleToggleSynapseType"
        @toggle-document-roots="handleToggleDocumentRoots"
        @exit-focus="exitFocusMode"
      />
    </div>

    <!-- Top-Left Floating Status & Read-Only Pill (Beneath Camera Toolbar) -->
    <div class="spatial-floating-badges">
      <div id="readonly-observatory-notice" class="floating-badge">
        <AppIcon name="shield" size="13" />
        <span>Read-Only Observatory</span>
      </div>
      <div class="floating-badge stats-chip">
        <span
          >{{ overview?.counts.topics ?? allActiveTopics.length }} Topics</span
        >
        <span>·</span>
        <span>
          {{
            totalActiveClaims > filteredClaims.length
              ? `${filteredClaims.length} / ${totalActiveClaims} Claims`
              : `${totalActiveClaims} Claims`
          }}
        </span>
        <span>·</span>
        <span>Partition: {{ graphPrefs.partitionBy }}</span>
      </div>
      <div v-if="noticeMessage" class="notice-banner">{{ noticeMessage }}</div>
      <div
        v-if="localError || store.state.memoryObservatoryError"
        id="observatory-error"
        class="error-banner"
      >
        <span>{{ localError || store.state.memoryObservatoryError }}</span>
        <button
          type="button"
          class="ctrl-btn btn-surface"
          @click="store.loadObservatoryData()"
        >
          <AppIcon name="refresh" size="13" />
          <span>Retry</span>
        </button>
      </div>
    </div>

    <!-- Layer 2: Left-Expanding Liquid Glass Flyout Drawer (Claim Detail OR Settings) -->
    <aside
      v-if="flyoutMode !== null"
      id="left-flyout-drawer"
      class="left-flyout-glass"
      aria-label="Expanded Memory Drawer"
    >
      <!-- 2A. Selected Neural Detail & Safe Governance Actions -->
      <section
        v-if="flyoutMode === 'claim' && selectedDetail"
        id="claim-inspector-panel"
        class="flyout-body"
      >
        <header class="flyout-header">
          <div class="flyout-title-stack">
            <span class="domain-pill">
              {{ selectedDetail.topic?.label || "Memory Claim" }}
            </span>
            <h3>Neural Node Details</h3>
          </div>
          <button
            id="close-claim-inspector-btn"
            type="button"
            class="ctrl-btn btn-icon-only"
            title="Close Detail Window"
            aria-label="Close Neural Detail Window"
            @click="closeFlyout"
          >
            <AppIcon name="close" size="15" />
          </button>
        </header>

        <div class="flyout-scroll">
          <p class="inspector-statement">
            {{ selectedDetail.claim.statement }}
          </p>

          <div class="inspector-meta-grid">
            <div>
              <strong>Trust:</strong>
              <span :class="['trust-pill', selectedDetail.claim.trustState]">
                {{ selectedDetail.claim.trustState }}
              </span>
            </div>
            <div>
              <strong>Scope:</strong>
              <span>{{ selectedDetail.claim.visibilityScope }}</span>
            </div>
            <div>
              <strong>Provenance:</strong>
              <span>{{ selectedDetail.claim.provenanceSource }}</span>
            </div>
            <div>
              <strong>Confidence:</strong>
              <span
                >{{ Math.round(selectedDetail.claim.confidence * 100) }}%</span
              >
            </div>
            <div>
              <strong>Agent:</strong>
              <span>{{
                agentLabel(selectedDetail.claim.learnedByAgentId)
              }}</span>
            </div>
            <div>
              <strong>Updated:</strong>
              <span>{{ formatDate(selectedDetail.claim.updatedAt) }}</span>
            </div>
          </div>

          <!-- Prominent Functional Action Buttons with Basic Icons -->
          <div class="flyout-actions-panel">
            <h4>Neural Governance Actions</h4>
            <div class="action-buttons-grid">
              <button
                type="button"
                class="ctrl-btn btn-confirm corroborate-btn"
                aria-label="Corroborate Claim"
                @click="handleFeedback(selectedDetail.claim.id, 'corroborate')"
              >
                <AppIcon name="check-circle" size="14" />
                <span>Corroborate</span>
              </button>
              <button
                type="button"
                class="ctrl-btn btn-contest"
                aria-label="Contest Claim"
                @click="handleFeedback(selectedDetail.claim.id, 'contest')"
              >
                <AppIcon name="alert" size="14" />
                <span>Contest</span>
              </button>
              <button
                type="button"
                class="ctrl-btn btn-visibility toggle-visibility-btn"
                aria-label="Toggle Visibility Scope"
                @click="handleToggleVisibility(selectedDetail.claim)"
              >
                <AppIcon
                  :name="
                    selectedDetail.claim.visibilityScope === 'user_private'
                      ? 'eye'
                      : 'eye-off'
                  "
                  size="14"
                />
                <span>
                  {{
                    selectedDetail.claim.visibilityScope === "user_private"
                      ? "Unhide"
                      : "Hide"
                  }}
                </span>
              </button>
              <button
                type="button"
                class="ctrl-btn btn-soft-forget soft-forget-btn"
                aria-label="Move Claim to Trash"
                @click="handleSoftForget(selectedDetail.claim.id)"
              >
                <AppIcon name="archive" size="14" />
                <span>Soft Forget</span>
              </button>
            </div>

            <div
              v-if="confirmingHardForgetId === selectedDetail.claim.id"
              class="inline-confirm-bar"
            >
              <span class="confirm-prompt">
                Irreversible purge + tombstone?
              </span>
              <div class="inline-confirm-btns">
                <button
                  type="button"
                  class="ctrl-btn btn-danger btn-confirm-forget"
                  aria-label="Confirm Permanent Purge"
                  @click="handleHardForget(selectedDetail.claim.id)"
                >
                  <AppIcon name="flame" size="14" />
                  <span>Confirm Purge</span>
                </button>
                <button
                  type="button"
                  class="ctrl-btn btn-surface btn-cancel-delete"
                  aria-label="Cancel Permanent Purge"
                  @click="confirmingHardForgetId = null"
                >
                  <AppIcon name="close" size="14" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>
            <button
              v-else
              type="button"
              class="ctrl-btn btn-danger hard-forget-btn full-width-action"
              aria-label="Hard Forget Claim Permanently"
              @click="confirmingHardForgetId = selectedDetail.claim.id"
            >
              <AppIcon name="flame" size="14" />
              <span>Hard Forget Permanently</span>
            </button>
          </div>

          <div class="inspector-section">
            <h4>Evidence Excerpts ({{ selectedDetail.evidence.length }})</h4>
            <div
              v-for="ev in selectedDetail.evidence"
              :key="ev.id"
              class="sub-card"
            >
              <div class="sub-card-meta">
                <span>
                  {{ ev.actor }} · {{ ev.stance }} ·
                  {{ ev.provenanceSource }}
                </span>
                <span>{{ formatDate(ev.capturedAt) }}</span>
              </div>
              <p v-if="ev.sourceLocator" class="text-xs mono">
                Source: {{ ev.sourceLocator }}
              </p>
              <p class="sub-card-body">{{ ev.excerpt }}</p>
            </div>
          </div>

          <div class="inspector-section">
            <h4>Version History ({{ selectedDetail.versions.length }})</h4>
            <div
              v-for="ver in selectedDetail.versions"
              :key="ver.id"
              class="sub-card"
            >
              <span class="mono">
                v{{ ver.versionNumber }} · {{ ver.trustStateSnapshot }} ·
                {{ ver.changeReason }}
              </span>
              <p class="sub-card-body">{{ ver.statementSnapshot }}</p>
            </div>
          </div>

          <div class="inspector-section">
            <h4>Connected Synapses ({{ selectedDetail.synapses.length }})</h4>
            <div v-if="selectedDetail.synapses.length === 0" class="empty-mini">
              No linked synapses on this node.
            </div>
            <button
              v-for="syn in selectedDetail.synapses"
              :key="syn.id"
              type="button"
              class="synapse-jump-btn"
              @click="handleSelectSynapse(syn)"
            >
              <span class="mono">
                {{ syn.relType }} ({{ Math.round(syn.weight * 100) }}%)
              </span>
              <AppIcon name="chevron-right" size="14" />
            </button>
          </div>
        </div>
      </section>

      <!-- 2B. Left-Expanding Document & Folder Ingestion Drawer -->
      <MemoryIngestDrawer
        v-else-if="flyoutMode === 'ingest'"
        @close="closeFlyout"
        @notice="showNotice"
      />

      <!-- 2C. Left-Expanding Settings & Console Flyout -->
      <section
        v-else-if="flyoutMode === 'settings'"
        id="settings-flyout-panel"
        class="flyout-body"
      >
        <header class="flyout-header">
          <div class="flyout-title-stack">
            <span class="storage-pill mono">
              {{ overview?.storageMode || "local_sqlite_wal" }}
            </span>
            <h3>Neural Graph &amp; Memory Settings</h3>
          </div>
          <button
            id="close-settings-flyout-btn"
            type="button"
            class="ctrl-btn btn-icon-only"
            title="Close Settings"
            aria-label="Close Settings Window"
            @click="closeFlyout"
          >
            <AppIcon name="close" size="15" />
          </button>
        </header>

        <div class="settings-subtabs" role="tablist">
          <button
            id="settings-tab-layout"
            type="button"
            :class="[
              'ctrl-btn',
              activeSettingsTab === 'layout' ? 'btn-active-tab' : 'btn-surface',
            ]"
            @click="activeSettingsTab = 'layout'"
          >
            <AppIcon name="layers" size="13" />
            <span>3D Space</span>
          </button>
          <button
            id="settings-tab-policy"
            type="button"
            :class="[
              'ctrl-btn',
              activeSettingsTab === 'policy' ? 'btn-active-tab' : 'btn-surface',
            ]"
            @click="activeSettingsTab = 'policy'"
          >
            <AppIcon name="shield" size="13" />
            <span>Policies</span>
          </button>
          <button
            id="settings-tab-sources"
            type="button"
            :class="[
              'ctrl-btn',
              activeSettingsTab === 'sources'
                ? 'btn-active-tab'
                : 'btn-surface',
            ]"
            @click="openSettingsFlyout('sources')"
          >
            <AppIcon name="file-text" size="13" />
            <span>Sources ({{ ingestedSources.length }})</span>
          </button>
          <button
            id="settings-tab-activity"
            type="button"
            :class="[
              'ctrl-btn',
              activeSettingsTab === 'activity'
                ? 'btn-active-tab'
                : 'btn-surface',
            ]"
            @click="activeSettingsTab = 'activity'"
          >
            <AppIcon name="activity" size="13" />
            <span>Activity</span>
          </button>
          <button
            id="settings-tab-trash"
            type="button"
            :class="[
              'ctrl-btn',
              activeSettingsTab === 'trash' ? 'btn-active-tab' : 'btn-surface',
            ]"
            @click="activeSettingsTab = 'trash'"
          >
            <AppIcon name="trash" size="13" />
            <span>Trash ({{ trashItems.length }})</span>
          </button>
        </div>

        <div class="flyout-scroll">
          <!-- Sub-tab 1: 3D Space Partitioning & Display -->
          <div v-if="activeSettingsTab === 'layout'" class="settings-stack">
            <div class="inspector-section no-top-border">
              <h4>Spatial Partitioning (Cluster Regions By)</h4>
              <div id="partition-mode-grid" class="partition-grid">
                <button
                  v-for="opt in PARTITION_OPTIONS"
                  :key="opt.mode"
                  :id="`partition-opt-${opt.mode}`"
                  type="button"
                  :class="[
                    'partition-option-btn',
                    { active: graphPrefs.partitionBy === opt.mode },
                  ]"
                  @click="handlePartitionChange(opt.mode)"
                >
                  <div class="part-opt-top">
                    <AppIcon :name="opt.icon" size="14" />
                    <span>{{ opt.label }}</span>
                  </div>
                  <span class="part-opt-desc">{{ opt.desc }}</span>
                </button>
              </div>
            </div>

            <div class="inspector-section">
              <h4>3D Readability &amp; Visuals</h4>
              <label class="policy-select-wrap">
                <span>Concise Node Labels:</span>
                <select
                  id="select-label-density"
                  class="filter-select"
                  :value="graphPrefs.labelDensity"
                  @change="handleLabelDensityChange"
                >
                  <option value="focused">Focused Hubs + Selection</option>
                  <option value="balanced">Balanced (Top 18)</option>
                  <option value="all">Show All Concise Labels</option>
                </select>
              </label>
              <label class="policy-select-wrap">
                <span>Visible Node Budget:</span>
                <select
                  id="select-max-visible-nodes"
                  class="filter-select"
                  :value="graphPrefs.maxVisibleNodes ?? 600"
                  @change="handleMaxVisibleNodesChange"
                >
                  <option :value="250">250 nodes (Compact)</option>
                  <option :value="600">600 nodes (Balanced)</option>
                  <option :value="1000">1,000 nodes (Dense)</option>
                  <option :value="1500">1,500 nodes (Full Space)</option>
                </select>
              </label>
              <label class="policy-toggle">
                <input
                  id="toggle-show-synapses"
                  type="checkbox"
                  :checked="graphPrefs.showSynapses"
                  @change="handleToggleGraphFlag('showSynapses', $event)"
                />
                <span>Render Synapse Connections</span>
              </label>
              <label class="policy-toggle">
                <input
                  id="toggle-show-halos"
                  type="checkbox"
                  :checked="graphPrefs.showRegionHalos"
                  @change="handleToggleGraphFlag('showRegionHalos', $event)"
                />
                <span>Render Partition Zone Halos</span>
              </label>
              <label class="policy-toggle">
                <input
                  id="toggle-show-doc-roots"
                  type="checkbox"
                  :checked="graphPrefs.showDocumentRoots ?? false"
                  @change="handleToggleGraphFlag('showDocumentRoots', $event)"
                />
                <span>Render Source Document Nodes</span>
              </label>
            </div>
          </div>

          <!-- Sub-tab 2: 5-Setting Privacy Matrix -->
          <div
            v-else-if="activeSettingsTab === 'policy'"
            id="area-overview"
            class="settings-stack"
          >
            <div v-if="overview?.profile" class="policy-matrix-card">
              <h4>Global Privacy &amp; Learning Controls</h4>
              <label class="policy-toggle">
                <input
                  id="toggle-global-learning"
                  type="checkbox"
                  :checked="overview.profile.globalLearningEnabled"
                  @change="handleToggleGlobalLearning"
                />
                <span>Global Autonomous Learning</span>
              </label>
              <label class="policy-toggle">
                <input
                  id="toggle-global-usage"
                  type="checkbox"
                  :checked="overview.profile.globalMemoryUsageEnabled"
                  @change="handleToggleGlobalUsage"
                />
                <span>Global Context Usage (Recall)</span>
              </label>
              <label class="policy-select-wrap">
                <span>Sensitive Memory Policy:</span>
                <select
                  id="select-sensitive-policy"
                  class="filter-select"
                  :value="overview.profile.sensitiveMemoryPolicy"
                  @change="handleSensitivePolicyChange"
                >
                  <option value="redact">Redact PII</option>
                  <option value="block">Block Sensitive</option>
                  <option value="allow_with_consent">Allow With Consent</option>
                </select>
              </label>
            </div>

            <div
              v-if="
                overview?.agentPolicies && overview.agentPolicies.length > 0
              "
              class="inspector-section"
            >
              <h4>Per-Agent Overrides</h4>
              <div class="agent-policies-grid">
                <div
                  v-for="ap in overview.agentPolicies"
                  :key="ap.agentId"
                  class="agent-policy-item"
                >
                  <span class="agent-policy-name">
                    {{ agentLabel(ap.agentId) }}
                  </span>
                  <div class="agent-policy-toggles">
                    <label class="policy-toggle small">
                      <input
                        type="checkbox"
                        :checked="ap.memoryContextEnabled"
                        @change="
                          handleToggleAgentPolicy(
                            ap.agentId,
                            'memoryContextEnabled',
                            $event,
                          )
                        "
                      />
                      <span>Recall</span>
                    </label>
                    <label class="policy-toggle small">
                      <input
                        type="checkbox"
                        :checked="ap.memoryLearningEnabled"
                        @change="
                          handleToggleAgentPolicy(
                            ap.agentId,
                            'memoryLearningEnabled',
                            $event,
                          )
                        "
                      />
                      <span>Learn</span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub-tab: Ingested Source Documents Governance -->
          <div
            v-else-if="activeSettingsTab === 'sources'"
            id="area-ingested-sources"
            class="settings-stack"
          >
            <div class="inspector-section no-top-border">
              <div class="source-header-row">
                <h4>Ingested Sources ({{ ingestedSources.length }})</h4>
                <button
                  type="button"
                  class="ctrl-btn btn-surface"
                  aria-label="Open Upload Documents Drawer"
                  @click="openIngestFlyout()"
                >
                  <AppIcon name="upload" size="13" />
                  <span>Upload</span>
                </button>
              </div>
              <label class="policy-toggle">
                <input
                  type="checkbox"
                  :checked="includeForgottenSources"
                  @change="handleToggleIncludeForgottenSources"
                />
                <span>Include soft-forgotten sources</span>
              </label>

              <div v-if="ingestedSources.length === 0" class="empty-mini">
                No ingested document sources yet.
              </div>
              <div v-else class="log-list">
                <div
                  v-for="src in ingestedSources"
                  :key="src.id"
                  class="sub-card"
                >
                  <div class="sub-card-meta">
                    <span class="mono">{{ src.displayName }}</span>
                    <span class="event-pill">{{ src.status }}</span>
                  </div>
                  <span class="text-xs mono">{{ src.relativePath }}</span>
                  <p v-if="src.extractedSummary" class="sub-card-body">
                    {{ src.extractedSummary }}
                  </p>
                  <span class="date-tag">
                    {{ formatDate(src.lastIngestedAt || src.createdAt) }}
                  </span>
                  <div v-if="src.status !== 'purged'" class="trash-actions-row">
                    <button
                      v-if="src.status !== 'soft_forgotten'"
                      type="button"
                      class="ctrl-btn btn-surface"
                      @click="handleForgetSource(src.id, 'soft', false)"
                    >
                      <AppIcon name="archive" size="13" />
                      <span>Soft Forget Source</span>
                    </button>
                    <div
                      v-if="confirmingHardForgetSourceId === src.id"
                      class="inline-confirm-btns"
                    >
                      <button
                        type="button"
                        class="ctrl-btn btn-danger"
                        @click="handleForgetSource(src.id, 'hard', true)"
                      >
                        <AppIcon name="flame" size="13" />
                        <span>Confirm Hard Purge</span>
                      </button>
                      <button
                        type="button"
                        class="ctrl-btn btn-surface"
                        @click="confirmingHardForgetSourceId = null"
                      >
                        <span>Cancel</span>
                      </button>
                    </div>
                    <button
                      v-else
                      type="button"
                      class="ctrl-btn btn-danger"
                      @click="confirmingHardForgetSourceId = src.id"
                    >
                      <AppIcon name="flame" size="13" />
                      <span>Hard Forget Source</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub-tab 3: Learning Log & Working Memory -->
          <div
            v-else-if="activeSettingsTab === 'activity'"
            id="area-learning-log"
            class="settings-stack"
          >
            <div class="inspector-section no-top-border">
              <h4>Working Memory (Session &amp; 24h TTL)</h4>
              <div
                v-if="!learningLog || learningLog.workingMemory.length === 0"
                class="empty-mini"
              >
                No active working memory notes right now.
              </div>
              <div v-else class="log-list">
                <div
                  v-for="wm in learningLog.workingMemory"
                  :key="wm.id"
                  class="sub-card"
                >
                  <span class="domain-pill">{{ wm.scopeKind }}</span>
                  <p class="sub-card-body">{{ wm.content }}</p>
                  <span class="date-tag">
                    Expires: {{ formatDate(wm.ttlExpiresAt) }}
                  </span>
                </div>
              </div>
            </div>

            <div class="inspector-section">
              <h4>
                Learning Events
                <span v-if="learningLog" class="mono text-xs">
                  (Pending {{ learningLog.jobStats.pending }} · Done
                  {{ learningLog.jobStats.completed }})
                </span>
              </h4>
              <div
                v-if="!learningLog || learningLog.events.length === 0"
                class="empty-mini"
              >
                No autonomous learning events recorded yet.
              </div>
              <div v-else class="log-list">
                <div
                  v-for="ev in learningLog.events"
                  :key="ev.id"
                  class="sub-card"
                >
                  <span class="event-pill">{{ ev.eventType }}</span>
                  <p class="sub-card-body">{{ ev.summary }}</p>
                  <span class="date-tag">{{ formatDate(ev.createdAt) }}</span>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub-tab 4: Trash & Verified SHA-256 Backup -->
          <div
            v-else-if="activeSettingsTab === 'trash'"
            id="area-trash"
            class="settings-stack"
          >
            <div class="inspector-section no-top-border">
              <h4>Trash Center (Soft-Forgotten Claims)</h4>
              <div v-if="trashItems.length === 0" class="empty-mini">
                Trash is empty.
              </div>
              <div v-else class="log-list">
                <div v-for="item in trashItems" :key="item.id" class="sub-card">
                  <p class="sub-card-body">{{ item.statement }}</p>
                  <div class="trash-actions-row">
                    <button
                      type="button"
                      class="ctrl-btn btn-confirm restore-trash-btn"
                      @click="handleRestoreFromTrash(item.id)"
                    >
                      <AppIcon name="rotate-ccw" size="13" />
                      <span>Restore</span>
                    </button>
                    <button
                      type="button"
                      class="ctrl-btn btn-danger"
                      @click="handleHardForget(item.id)"
                    >
                      <AppIcon name="flame" size="13" />
                      <span>Purge Forever</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="inspector-section">
              <h4>Verified Backup &amp; Global Purge</h4>
              <div class="backup-btn-row">
                <button
                  id="export-backup-btn"
                  type="button"
                  class="ctrl-btn btn-surface"
                  @click="handleExportBackup"
                >
                  <AppIcon name="download" size="14" />
                  <span>Export SHA-256 JSON</span>
                </button>

                <div v-if="confirmingForgetAll" class="inline-confirm-btns">
                  <button
                    id="confirm-forget-all-btn"
                    type="button"
                    class="ctrl-btn btn-danger"
                    @click="handleForgetAll"
                  >
                    <AppIcon name="flame" size="14" />
                    <span>Confirm Purge All</span>
                  </button>
                  <button
                    type="button"
                    class="ctrl-btn btn-surface"
                    @click="confirmingForgetAll = false"
                  >
                    <span>Cancel</span>
                  </button>
                </div>
                <button
                  v-else
                  id="forget-all-btn"
                  type="button"
                  class="ctrl-btn btn-danger"
                  @click="confirmingForgetAll = true"
                >
                  <AppIcon name="trash" size="14" />
                  <span>Forget All Memories</span>
                </button>
              </div>

              <div v-if="exportedBundleJson" class="backup-preview">
                <p v-if="exportedChecksum" class="mono text-xs">
                  SHA-256: {{ exportedChecksum }}
                </p>
                <textarea
                  id="exported-backup-textarea"
                  readonly
                  rows="4"
                  class="backup-textarea mono"
                  :value="exportedBundleJson"
                />
              </div>

              <div class="restore-box">
                <label for="restore-backup-textarea">
                  Restore Verified Backup JSON (Blocked by Hard-Forget
                  Tombstones):
                </label>
                <textarea
                  id="restore-backup-textarea"
                  v-model="restoreInputJson"
                  rows="3"
                  class="backup-textarea mono"
                  placeholder="Paste verified SHA-256 bundle JSON here..."
                />
                <button
                  id="restore-backup-btn"
                  type="button"
                  class="ctrl-btn btn-info"
                  @click="handleRestoreBackup"
                >
                  <AppIcon name="upload" size="14" />
                  <span>Verify Checksum &amp; Restore</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </aside>

    <!-- Layer 1: Right-Docked Liquid Glass Navigator Panel -->
    <aside
      id="right-liquid-glass-rail"
      class="right-liquid-glass"
      aria-label="Neural Memory Navigator"
    >
      <header class="rail-header">
        <div class="rail-title-wrap">
          <AppIcon name="memory" size="18" />
          <div>
            <h2>Memory Neural Space</h2>
            <p class="rail-subtitle">
              {{ filteredClaims.length }} nodes ·
              {{ partitionRegions.length }} zones
            </p>
          </div>
        </div>
        <div class="rail-header-actions">
          <button
            id="open-ingest-drawer-btn"
            type="button"
            :class="[
              'ctrl-btn',
              flyoutMode === 'ingest' ? 'btn-active-tab' : 'btn-surface',
            ]"
            title="Upload .md/.txt Files or Folder into Memory Graph"
            aria-label="Upload Documents or Folder"
            @click="openIngestFlyout"
          >
            <AppIcon name="upload" size="14" />
            <span>Upload</span>
          </button>
          <button
            id="refresh-observatory-btn"
            type="button"
            class="ctrl-btn btn-icon-only"
            :disabled="store.state.memoryObservatoryLoading"
            title="Refresh Neural Space"
            aria-label="Refresh Neural Memory Space"
            @click="store.loadObservatoryData()"
          >
            <AppIcon name="refresh" size="14" />
          </button>
        </div>
      </header>

      <!-- Search + Filter Controls -->
      <div class="rail-search-block">
        <div class="search-input-wrap">
          <AppIcon name="search" size="14" class="search-leading-icon" />
          <input
            id="memory-search-input"
            v-model="searchQuery"
            type="text"
            class="search-input"
            placeholder="Search claims, topics..."
            aria-label="Search memory claims and topics"
          />
        </div>
        <button
          id="toggle-filter-btn"
          type="button"
          :class="[
            'ctrl-btn',
            filterDrawerOpen ? 'btn-active-tab' : 'btn-surface',
          ]"
          title="Filter Neural Nodes"
          aria-label="Toggle Neural Filters"
          @click="filterDrawerOpen = !filterDrawerOpen"
        >
          <AppIcon name="filter" size="14" />
          <span>Filter</span>
        </button>
      </div>

      <div
        v-if="filterDrawerOpen"
        id="neural-filter-controls"
        class="filter-panel"
      >
        <select
          id="trust-filter-select"
          v-model="trustFilter"
          class="filter-select"
          aria-label="Filter by trust state"
        >
          <option value="all">Trust: All</option>
          <option value="corroborated">Corroborated</option>
          <option value="unverified">Unverified</option>
          <option value="contested">Contested</option>
        </select>
        <select
          id="visibility-filter-select"
          v-model="visibilityFilter"
          class="filter-select"
          aria-label="Filter by visibility scope"
        >
          <option value="all">Visibility: All</option>
          <option value="user_global">Global</option>
          <option value="agent_scoped">Agent Scoped</option>
          <option value="user_private">Hidden</option>
        </select>
        <select
          id="domain-filter-select"
          v-model="domainFilter"
          class="filter-select"
          aria-label="Filter by knowledge type"
        >
          <option value="all">Type: All</option>
          <option value="identity">Identity</option>
          <option value="preference">Preference</option>
          <option value="fact">Fact</option>
          <option value="habit">Habit</option>
          <option value="goal">Goal</option>
          <option value="constraint">Constraint</option>
          <option value="relationship">Relationship</option>
          <option value="skill_context">Skill Context</option>
        </select>
      </div>

      <!-- Partitioned Scrollable Neural Component List -->
      <div
        id="right-neural-list"
        ref="listContainerRef"
        class="rail-list-scroll"
      >
        <div v-if="partitionRegions.length === 0" class="empty-mini padded">
          No active claims match your current search/filter criteria.
        </div>

        <section
          v-for="region in partitionRegions"
          :key="region.key"
          class="region-component-group"
        >
          <button
            type="button"
            class="region-group-header"
            @click="toggleRegionCollapse(region.key)"
          >
            <span
              class="region-color-dot"
              :style="{ backgroundColor: region.colorHex }"
            />
            <span class="region-group-title">{{ region.label }}</span>
            <span class="region-count-badge">{{ region.claims.length }}</span>
            <AppIcon
              :name="
                collapsedRegions[region.key] ? 'chevron-right' : 'chevron-down'
              "
              size="13"
            />
          </button>

          <div v-if="!collapsedRegions[region.key]" class="region-cards-stack">
            <button
              v-for="claim in region.claims"
              :key="claim.id"
              type="button"
              :data-claim-id="claim.id"
              :class="[
                'neural-list-card',
                {
                  selected: selectedDetail?.claim.id === claim.id,
                  hiddenClaim: claim.visibilityScope === 'user_private',
                },
              ]"
              @click="selectClaimAndSync(claim.id)"
            >
              <div class="card-top-row">
                <span class="card-short-title">{{
                  claimShortLabel(claim)
                }}</span>
                <span :class="['trust-pill', claim.trustState]">
                  {{ claim.trustState }}
                </span>
              </div>
              <p class="card-stmt-preview">{{ claim.statement }}</p>
              <div class="card-bottom-row">
                <span>{{ Math.round(claim.confidence * 100) }}% conf</span>
                <span
                  v-if="claim.visibilityScope === 'user_private'"
                  class="mono"
                >
                  <AppIcon name="eye-off" size="11" /> Private
                </span>
              </div>
            </button>
          </div>
        </section>
      </div>

      <!-- Pinned Bottom Settings Trigger -->
      <footer class="rail-bottom-footer">
        <button
          id="open-graph-settings-btn"
          type="button"
          :class="[
            'ctrl-btn',
            'settings-footer-btn',
            flyoutMode === 'settings' ? 'btn-active-tab' : 'btn-surface',
          ]"
          aria-label="Open Neural Graph and Memory Settings"
          @click="openSettingsFlyout('layout')"
        >
          <AppIcon name="sliders" size="15" />
          <span>Neural Graph Settings</span>
          <AppIcon name="chevron-left" size="14" class="push-right" />
        </button>
      </footer>
    </aside>
  </div>
</template>

<style scoped>
.memory-spatial-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 540px;
  overflow: hidden;
  display: flex;
}

.spatial-canvas-backdrop {
  position: absolute;
  inset: 0;
  z-index: 1;
}

.spatial-floating-badges {
  position: absolute;
  top: 60px;
  left: 14px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  max-width: 340px;
  pointer-events: none;
}

.spatial-floating-badges .error-banner,
.spatial-floating-badges .notice-banner {
  pointer-events: auto;
}

.floating-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-primary);
  box-shadow: var(--glass-shadow-sm);
}

.floating-badge.stats-chip {
  color: var(--text-secondary);
  font-weight: 500;
}

.notice-banner {
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
  border: 1px solid var(--btn-success-border);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  font-weight: 600;
}

.error-banner {
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  border: 1px solid var(--btn-danger-border);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  display: flex;
  align-items: center;
  gap: 10px;
}

/* Right-Docked Liquid Glass Navigator */
.right-liquid-glass {
  position: absolute;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: 348px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-card);
  background: var(--glass-surface-strong);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--liquid-glass-border);
  box-shadow: var(--liquid-glass-highlight), var(--glass-shadow);
  overflow: hidden;
}

/* Left-Expanding Flyout Window Attached Left of Right Rail */
.left-flyout-glass {
  position: absolute;
  top: 12px;
  right: 370px;
  bottom: 12px;
  width: min(410px, calc(100% - 392px));
  min-width: 290px;
  z-index: 15;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-card);
  background: var(--glass-surface-strong);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--liquid-glass-border);
  box-shadow: var(--liquid-glass-highlight), var(--glass-shadow);
  overflow: hidden;
}

.rail-header,
.flyout-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.rail-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-primary);
}

.rail-title-wrap h2,
.flyout-title-stack h3 {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--text-primary);
}

.rail-subtitle {
  margin: 2px 0 0;
  font-size: 0.74rem;
  color: var(--text-muted);
}

.flyout-title-stack {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.flyout-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.flyout-scroll,
.rail-list-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Search & Filter */
.rail-search-block {
  display: flex;
  gap: 8px;
  padding: 10px 14px 8px;
}

.search-input-wrap {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  align-items: center;
}

.search-leading-icon {
  position: absolute;
  left: 10px;
  color: var(--text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  padding: 7px 10px 7px 30px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--glass-input);
  color: var(--text-primary);
  font-size: 0.82rem;
}

.search-input:focus {
  background: var(--glass-input-focus);
  border-color: var(--border-focus);
  outline: none;
}

.filter-panel {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 14px 10px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.filter-select {
  width: 100%;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--glass-input);
  color: var(--text-primary);
  font-size: 0.8rem;
}

/* Partitioned Component Cards inside Right Liquid Glass */
.region-component-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.region-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
}

.region-group-header:hover {
  background: var(--btn-surface-hover-bg);
  border-color: var(--btn-surface-hover-border);
}

.region-color-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.region-group-title {
  flex: 1 1 auto;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.region-count-badge {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--accent-muted);
  color: var(--text-secondary);
  font-size: 0.72rem;
}

.region-cards-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-left: 6px;
}

.neural-list-card {
  width: 100%;
  text-align: left;
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--btn-surface-border);
  color: var(--text-primary);
  display: flex;
  flex-direction: column;
  gap: 5px;
  cursor: pointer;
  transition:
    background-color var(--transition-fast),
    border-color var(--transition-fast),
    box-shadow var(--transition-fast);
}

.neural-list-card:hover {
  background: var(--bg-card-hover);
  border-color: var(--btn-surface-hover-border);
}

.neural-list-card.selected {
  background: var(--bg-selected);
  border-color: var(--accent-cyan);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.neural-list-card.hiddenClaim {
  opacity: 0.72;
}

.card-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}

.card-short-title {
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-stmt-preview {
  margin: 0;
  font-size: 0.76rem;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.35;
}

.card-bottom-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.71rem;
  color: var(--text-muted);
}

/* Bottom Pinned Footer */
.rail-bottom-footer {
  padding: 10px 14px 12px;
  border-top: 1px solid var(--liquid-glass-border);
  background: var(--glass-surface);
}

.settings-footer-btn {
  width: 100%;
  justify-content: flex-start;
  min-height: 38px;
}

.push-right {
  margin-left: auto;
}

/* Prominent High-Contrast Semantic Action Buttons (No Plain-Text Links!) */
.ctrl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--btn-surface-bg);
  color: var(--btn-surface-text);
  font-size: 0.8rem;
  font-weight: 600;
  line-height: 1.1;
  cursor: pointer;
  box-shadow: var(--shadow-sm);
  transition:
    background-color var(--transition-fast),
    border-color var(--transition-fast),
    transform var(--transition-fast);
}

.ctrl-btn:hover:not(:disabled) {
  background: var(--btn-surface-hover-bg);
  border-color: var(--btn-surface-hover-border);
  transform: translateY(-1px);
}

.ctrl-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ctrl-btn.btn-icon-only {
  padding: 6px 8px;
  min-width: 32px;
}

.ctrl-btn.btn-active-tab {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-color: var(--btn-primary-bg);
}

.ctrl-btn.btn-confirm {
  background: var(--btn-success-bg);
  border-color: var(--btn-success-border);
  color: var(--btn-success-fg);
}

.ctrl-btn.btn-contest {
  background: var(--btn-warning-bg);
  border-color: var(--btn-warning-border);
  color: var(--btn-warning-fg);
}

.ctrl-btn.btn-visibility,
.ctrl-btn.btn-info {
  background: var(--btn-info-bg);
  border-color: var(--btn-info-border);
  color: var(--btn-info-fg);
}

.ctrl-btn.btn-soft-forget,
.ctrl-btn.btn-danger {
  background: var(--btn-danger-bg);
  border-color: var(--btn-danger-border);
  color: var(--btn-danger-fg);
}

.full-width-action {
  width: 100%;
  margin-top: 8px;
}

/* Flyout Details & Actions */
.flyout-actions-panel {
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
}

.flyout-actions-panel h4,
.inspector-section h4,
.policy-matrix-card h4 {
  margin: 0 0 8px;
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--text-primary);
}

.action-buttons-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.inline-confirm-bar {
  margin-top: 10px;
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--alert-error-bg);
  border: 1px solid var(--btn-danger-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.confirm-prompt {
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--alert-error-text);
}

.inline-confirm-btns,
.trash-actions-row,
.backup-btn-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.inspector-statement {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 500;
  color: var(--text-primary);
  line-height: 1.45;
}

.inspector-meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  font-size: 0.77rem;
  color: var(--text-secondary);
}

.inspector-section {
  padding-top: 10px;
  border-top: 1px solid var(--liquid-glass-border);
}

.inspector-section.no-top-border {
  padding-top: 0;
  border-top: none;
}

.sub-card {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--btn-surface-border);
  margin-bottom: 6px;
  font-size: 0.78rem;
}

.sub-card-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.72rem;
  color: var(--text-muted);
  margin-bottom: 4px;
}

.sub-card-body {
  margin: 4px 0 0;
  color: var(--text-primary);
}

.synapse-jump-btn {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 10px;
  margin-bottom: 6px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.78rem;
  cursor: pointer;
}

.synapse-jump-btn:hover {
  border-color: var(--accent-cyan);
}

/* Settings Flyout Subtabs & Partitioning Grid */
.settings-subtabs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(84px, 1fr));
  gap: 6px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.settings-subtabs .ctrl-btn {
  padding: 6px 8px;
  font-size: 0.74rem;
}

.settings-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.partition-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.partition-option-btn {
  text-align: left;
  padding: 9px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
}

.partition-option-btn.active {
  border-color: var(--accent-cyan);
  background: var(--btn-info-bg);
  box-shadow: 0 0 0 2px var(--accent-cyan-glow);
}

.part-opt-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.79rem;
  font-weight: 700;
}

.part-opt-desc {
  font-size: 0.71rem;
  color: var(--text-muted);
  line-height: 1.25;
}

.policy-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 0.81rem;
  color: var(--text-primary);
  cursor: pointer;
}

.policy-select-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 8px;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.agent-policies-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.agent-policy-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--btn-surface-border);
}

.agent-policy-name {
  font-weight: 700;
  font-size: 0.8rem;
  color: var(--text-primary);
}

.agent-policy-toggles {
  display: flex;
  gap: 10px;
}

.domain-pill,
.trust-pill,
.event-pill,
.storage-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.71rem;
  font-weight: 600;
  background: var(--accent-muted);
  color: var(--text-secondary);
}

.trust-pill.corroborated {
  background: var(--btn-success-bg);
  color: var(--btn-success-fg);
}

.trust-pill.unverified {
  background: var(--btn-warning-bg);
  color: var(--btn-warning-fg);
}

.trust-pill.contested {
  background: var(--btn-danger-bg);
  color: var(--btn-danger-fg);
}

.backup-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: var(--radius-sm);
  border: 1px solid var(--btn-surface-border);
  background: var(--glass-input);
  color: var(--text-primary);
  padding: 8px;
  font-size: 0.76rem;
}

.restore-box {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.date-tag,
.text-xs {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.empty-mini {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.empty-mini.padded {
  padding: 16px 8px;
  text-align: center;
}

.rail-header-actions,
.source-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mono {
  font-family: var(--font-family-mono);
}

@media (max-width: 920px) {
  .right-liquid-glass {
    width: 300px;
  }

  .left-flyout-glass {
    left: 12px;
    right: 322px;
    width: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ctrl-btn,
  .neural-list-card {
    transition: none;
  }
}
</style>
