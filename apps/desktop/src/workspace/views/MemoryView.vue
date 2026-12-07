<script setup lang="ts">
import { ref } from "vue";
import AppIcon from "../../components/AppIcon.vue";
import MemoryClaimInspector from "../components/MemoryClaimInspector.vue";
import MemoryIngestDrawer from "../components/MemoryIngestDrawer.vue";
import MemoryNavigatorRail from "../components/MemoryNavigatorRail.vue";
import MemorySettingsFlyout from "../components/MemorySettingsFlyout.vue";
import NeuralGraphCanvas from "../components/NeuralGraphCanvas.vue";
import { useMemoryObservatoryState } from "../memory/useMemoryObservatoryState.js";

const railRef = ref<InstanceType<typeof MemoryNavigatorRail> | null>(null);

const {
  store,
  flyoutMode,
  activeSettingsTab,
  filterDrawerOpen,
  collapsedRegions,
  selectedDocumentId,
  searchQuery,
  trustFilter,
  visibilityFilter,
  domainFilter,
  noticeMessage,
  localError,
  confirmingHardForgetId,
  confirmingHardForgetSourceId,
  includeForgottenSources,
  confirmingForgetAll,
  exportedBundleJson,
  exportedChecksum,
  restoreInputJson,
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
  showNotice,
  agentLabel,
  claimShortLabel,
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
} = useMemoryObservatoryState((claimId) =>
  railRef.value?.scrollToClaim(claimId),
);
</script>

<template>
  <div id="memory-spatial-stage" class="memory-spatial-viewport">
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

    <aside
      v-if="flyoutMode !== null"
      id="left-flyout-drawer"
      class="left-flyout-glass"
      aria-label="Expanded Memory Drawer"
    >
      <MemoryClaimInspector
        v-if="flyoutMode === 'claim' && selectedDetail"
        :detail="selectedDetail"
        :confirming-hard-forget-id="confirmingHardForgetId"
        :agent-label="agentLabel"
        @close="closeFlyout"
        @feedback="handleFeedback"
        @toggle-visibility="handleToggleVisibility"
        @soft-forget="handleSoftForget"
        @hard-forget="handleHardForget"
        @set-confirm-hard-forget="confirmingHardForgetId = $event"
        @select-synapse="handleSelectSynapse"
      />

      <MemoryIngestDrawer
        v-else-if="flyoutMode === 'ingest'"
        @close="closeFlyout"
        @notice="showNotice"
      />

      <MemorySettingsFlyout
        v-else-if="flyoutMode === 'settings'"
        :active-settings-tab="activeSettingsTab"
        :overview="overview"
        :graph-prefs="graphPrefs"
        :learning-log="learningLog"
        :trash-items="trashItems"
        :ingested-sources="ingestedSources"
        :include-forgotten-sources="includeForgottenSources"
        :confirming-hard-forget-source-id="confirmingHardForgetSourceId"
        :confirming-forget-all="confirmingForgetAll"
        :exported-bundle-json="exportedBundleJson"
        :exported-checksum="exportedChecksum"
        :restore-input-json="restoreInputJson"
        :agent-label="agentLabel"
        @close="closeFlyout"
        @select-tab="selectSettingsTab($event)"
        @open-ingest="openIngestFlyout"
        @partition-change="handlePartitionChange"
        @label-density-change="handleLabelDensityChange"
        @max-visible-nodes-change="handleMaxVisibleNodesChange"
        @toggle-graph-flag="handleToggleGraphFlag"
        @toggle-global-learning="handleToggleGlobalLearning"
        @toggle-global-usage="handleToggleGlobalUsage"
        @sensitive-policy-change="handleSensitivePolicyChange"
        @toggle-agent-policy="handleToggleAgentPolicy"
        @toggle-include-forgotten-sources="handleToggleIncludeForgottenSources"
        @forget-source="handleForgetSource"
        @set-confirm-hard-forget-source="confirmingHardForgetSourceId = $event"
        @restore-trash="handleRestoreFromTrash"
        @hard-forget-claim="handleHardForget"
        @export-backup="handleExportBackup"
        @forget-all="handleForgetAll"
        @set-confirming-forget-all="confirmingForgetAll = $event"
        @update:restore-input-json="restoreInputJson = $event"
        @restore-backup="handleRestoreBackup"
      />
    </aside>

    <MemoryNavigatorRail
      ref="railRef"
      :filtered-claims-count="filteredClaims.length"
      :partition-regions="partitionRegions"
      :collapsed-regions="collapsedRegions"
      :selected-claim-id="selectedDetail?.claim.id || null"
      :flyout-mode="flyoutMode"
      :loading="store.state.memoryObservatoryLoading"
      :filter-drawer-open="filterDrawerOpen"
      :search-query="searchQuery"
      :trust-filter="trustFilter"
      :visibility-filter="visibilityFilter"
      :domain-filter="domainFilter"
      :claim-short-label="claimShortLabel"
      @open-ingest="openIngestFlyout"
      @refresh="store.loadObservatoryData()"
      @toggle-filter-drawer="filterDrawerOpen = !filterDrawerOpen"
      @update:search-query="searchQuery = $event"
      @update:trust-filter="trustFilter = $event"
      @update:visibility-filter="visibilityFilter = $event"
      @update:domain-filter="domainFilter = $event"
      @toggle-region="toggleRegionCollapse"
      @select-claim="selectClaimAndSync"
      @open-settings="openSettingsFlyout('layout')"
    />
  </div>
</template>

<style src="../memory/memory-view.css"></style>
