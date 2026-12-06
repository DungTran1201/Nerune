<script setup lang="ts">
import type {
  LearningLogResponseDTO,
  MemoryClaimDTO,
  MemoryGraphPartitionMode,
  MemoryGraphPreferencesDTO,
  MemoryOverviewResponseDTO,
  SourceDocumentDTO,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import {
  formatMemoryDate,
  PARTITION_OPTIONS,
  type SettingsTab,
} from "../memory/memory-view-constants.js";
import MemoryTrashBackupTab from "./MemoryTrashBackupTab.vue";

defineProps<{
  activeSettingsTab: SettingsTab;
  overview: MemoryOverviewResponseDTO | null;
  graphPrefs: MemoryGraphPreferencesDTO;
  learningLog: LearningLogResponseDTO | null;
  trashItems: MemoryClaimDTO[];
  ingestedSources: SourceDocumentDTO[];
  includeForgottenSources: boolean;
  confirmingHardForgetSourceId: string | null;
  confirmingForgetAll: boolean;
  exportedBundleJson: string | null;
  exportedChecksum: string | null;
  restoreInputJson: string;
  agentLabel: (agentId: string | null) => string;
}>();

const emit = defineEmits<{
  close: [];
  selectTab: [tab: SettingsTab];
  openIngest: [];
  partitionChange: [mode: MemoryGraphPartitionMode];
  labelDensityChange: [event: Event];
  maxVisibleNodesChange: [event: Event];
  toggleGraphFlag: [
    field: "showSynapses" | "showRegionHalos" | "showDocumentRoots",
    event: Event,
  ];
  toggleGlobalLearning: [event: Event];
  toggleGlobalUsage: [event: Event];
  sensitivePolicyChange: [event: Event];
  toggleAgentPolicy: [
    agentId: string,
    field: "memoryContextEnabled" | "memoryLearningEnabled",
    event: Event,
  ];
  toggleIncludeForgottenSources: [event: Event];
  forgetSource: [
    documentId: string,
    mode: "soft" | "hard",
    confirmIrreversible: boolean,
  ];
  setConfirmHardForgetSource: [id: string | null];
  restoreTrash: [claimId: string];
  hardForgetClaim: [claimId: string];
  exportBackup: [];
  forgetAll: [];
  setConfirmingForgetAll: [confirming: boolean];
  "update:restoreInputJson": [value: string];
  restoreBackup: [];
}>();
</script>

<template>
  <section id="settings-flyout-panel" class="flyout-body">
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
        @click="emit('close')"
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
        @click="emit('selectTab', 'layout')"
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
        @click="emit('selectTab', 'policy')"
      >
        <AppIcon name="shield" size="13" />
        <span>Policies</span>
      </button>
      <button
        id="settings-tab-sources"
        type="button"
        :class="[
          'ctrl-btn',
          activeSettingsTab === 'sources' ? 'btn-active-tab' : 'btn-surface',
        ]"
        @click="emit('selectTab', 'sources')"
      >
        <AppIcon name="file-text" size="13" />
        <span>Sources ({{ ingestedSources.length }})</span>
      </button>
      <button
        id="settings-tab-activity"
        type="button"
        :class="[
          'ctrl-btn',
          activeSettingsTab === 'activity' ? 'btn-active-tab' : 'btn-surface',
        ]"
        @click="emit('selectTab', 'activity')"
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
        @click="emit('selectTab', 'trash')"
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
              @click="emit('partitionChange', opt.mode)"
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
              @change="emit('labelDensityChange', $event)"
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
              @change="emit('maxVisibleNodesChange', $event)"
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
              @change="emit('toggleGraphFlag', 'showSynapses', $event)"
            />
            <span>Render Synapse Connections</span>
          </label>
          <label class="policy-toggle">
            <input
              id="toggle-show-halos"
              type="checkbox"
              :checked="graphPrefs.showRegionHalos"
              @change="emit('toggleGraphFlag', 'showRegionHalos', $event)"
            />
            <span>Render Partition Zone Halos</span>
          </label>
          <label class="policy-toggle">
            <input
              id="toggle-show-doc-roots"
              type="checkbox"
              :checked="graphPrefs.showDocumentRoots ?? false"
              @change="emit('toggleGraphFlag', 'showDocumentRoots', $event)"
            />
            <span>Render Source Document Nodes</span>
          </label>
        </div>
      </div>

      <!-- Sub-tab 2: Privacy Matrix -->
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
              @change="emit('toggleGlobalLearning', $event)"
            />
            <span>Global Autonomous Learning</span>
          </label>
          <label class="policy-toggle">
            <input
              id="toggle-global-usage"
              type="checkbox"
              :checked="overview.profile.globalMemoryUsageEnabled"
              @change="emit('toggleGlobalUsage', $event)"
            />
            <span>Global Context Usage (Recall)</span>
          </label>
          <label class="policy-select-wrap">
            <span>Sensitive Memory Policy:</span>
            <select
              id="select-sensitive-policy"
              class="filter-select"
              :value="overview.profile.sensitiveMemoryPolicy"
              @change="emit('sensitivePolicyChange', $event)"
            >
              <option value="redact">Redact PII</option>
              <option value="block">Block Sensitive</option>
              <option value="allow_with_consent">Allow With Consent</option>
            </select>
          </label>
        </div>

        <div
          v-if="overview?.agentPolicies && overview.agentPolicies.length > 0"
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
                      emit(
                        'toggleAgentPolicy',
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
                      emit(
                        'toggleAgentPolicy',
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

      <!-- Sub-tab 3: Ingested Source Documents -->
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
              @click="emit('openIngest')"
            >
              <AppIcon name="upload" size="13" />
              <span>Upload</span>
            </button>
          </div>
          <label class="policy-toggle">
            <input
              type="checkbox"
              :checked="includeForgottenSources"
              @change="emit('toggleIncludeForgottenSources', $event)"
            />
            <span>Include soft-forgotten sources</span>
          </label>

          <div v-if="ingestedSources.length === 0" class="empty-mini">
            No ingested document sources yet.
          </div>
          <div v-else class="log-list">
            <div v-for="src in ingestedSources" :key="src.id" class="sub-card">
              <div class="sub-card-meta">
                <span class="mono">{{ src.displayName }}</span>
                <span class="event-pill">{{ src.status }}</span>
              </div>
              <span class="text-xs mono">{{ src.relativePath }}</span>
              <p v-if="src.extractedSummary" class="sub-card-body">
                {{ src.extractedSummary }}
              </p>
              <span class="date-tag">
                {{ formatMemoryDate(src.lastIngestedAt || src.createdAt) }}
              </span>
              <div v-if="src.status !== 'purged'" class="trash-actions-row">
                <button
                  v-if="src.status !== 'soft_forgotten'"
                  type="button"
                  class="ctrl-btn btn-surface"
                  @click="emit('forgetSource', src.id, 'soft', false)"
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
                    @click="emit('forgetSource', src.id, 'hard', true)"
                  >
                    <AppIcon name="flame" size="13" />
                    <span>Confirm Hard Purge</span>
                  </button>
                  <button
                    type="button"
                    class="ctrl-btn btn-surface"
                    @click="emit('setConfirmHardForgetSource', null)"
                  >
                    <span>Cancel</span>
                  </button>
                </div>
                <button
                  v-else
                  type="button"
                  class="ctrl-btn btn-danger"
                  @click="emit('setConfirmHardForgetSource', src.id)"
                >
                  <AppIcon name="flame" size="13" />
                  <span>Hard Forget Source</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Sub-tab 4: Learning Log & Working Memory -->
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
                Expires: {{ formatMemoryDate(wm.ttlExpiresAt) }}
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
            <div v-for="ev in learningLog.events" :key="ev.id" class="sub-card">
              <span class="event-pill">{{ ev.eventType }}</span>
              <p class="sub-card-body">{{ ev.summary }}</p>
              <span class="date-tag">{{ formatMemoryDate(ev.createdAt) }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Sub-tab 5: Trash & Verified SHA-256 Backup -->
      <MemoryTrashBackupTab
        v-else-if="activeSettingsTab === 'trash'"
        :trash-items="trashItems"
        :confirming-forget-all="confirmingForgetAll"
        :exported-bundle-json="exportedBundleJson"
        :exported-checksum="exportedChecksum"
        :restore-input-json="restoreInputJson"
        @restore-trash="emit('restoreTrash', $event)"
        @hard-forget="emit('hardForgetClaim', $event)"
        @export-backup="emit('exportBackup')"
        @forget-all="emit('forgetAll')"
        @set-confirming-forget-all="emit('setConfirmingForgetAll', $event)"
        @update:restore-input-json="emit('update:restoreInputJson', $event)"
        @restore-backup="emit('restoreBackup')"
      />
    </div>
  </section>
</template>
