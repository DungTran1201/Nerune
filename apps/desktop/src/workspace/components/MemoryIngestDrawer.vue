<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { SensitiveMemoryPolicy } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const emit = defineEmits<{
  (e: "close"): void;
  (e: "notice", msg: string): void;
}>();

const store = useAppStore();

const visibilityScope = ref<"user_global" | "agent_scoped">("user_global");
const selectedAgentId = ref<string>(store.state.activeAgentId || "");
const overrideSourceTombstone = ref(false);
const externalProviderConsentConfirmed = ref(false);

const preview = computed(() => store.state.ingestPreview);
const activeBatch = computed(() => store.state.activeIngestBatch);
const activeDocuments = computed(() => store.state.activeIngestDocuments);
const ingestLoading = computed(() => store.state.ingestLoading);
const ingestError = computed(() => store.state.ingestError);
const sensitivePolicy = computed<SensitiveMemoryPolicy>(
  () => store.state.memoryOverview?.profile?.sensitiveMemoryPolicy ?? "redact",
);

const needsExplicitConsent = computed(() => {
  if (!preview.value) return false;
  return (
    sensitivePolicy.value === "allow_with_consent" ||
    preview.value.requiresExternalConsent
  );
});

const canStartBatch = computed(() => {
  if (!preview.value || ingestLoading.value) return false;
  const actionable =
    preview.value.readyCount +
    preview.value.updatedCount +
    (overrideSourceTombstone.value ? preview.value.tombstonedCount : 0);
  if (actionable === 0) return false;
  if (
    sensitivePolicy.value === "allow_with_consent" &&
    !externalProviderConsentConfirmed.value
  ) {
    return false;
  }
  return true;
});

const batchProgressPercent = computed(() => {
  const b = activeBatch.value;
  if (!b || b.totalFiles <= 0) return b ? 100 : 0;
  const done = b.processedFiles + b.skippedFiles + b.failedFiles;
  return Math.max(0, Math.min(100, Math.round((done / b.totalFiles) * 100)));
});

const isBatchRunning = computed(() => {
  const s = activeBatch.value?.status;
  return s === "queued" || s === "running";
});

const isBatchPaused = computed(() => activeBatch.value?.status === "paused");

const canCancelBatch = computed(
  () => isBatchRunning.value || isBatchPaused.value,
);

watch(preview, (next) => {
  overrideSourceTombstone.value = false;
  externalProviderConsentConfirmed.value =
    sensitivePolicy.value !== "allow_with_consent";
  if (next && !selectedAgentId.value && store.state.agents[0]) {
    selectedAgentId.value = store.state.agents[0].id;
  }
});

async function handlePick(mode: "files" | "directory") {
  await store.pickAndPreviewIngest(mode);
}

async function handleStart() {
  const started = await store.startIngestBatch({
    agentId:
      visibilityScope.value === "agent_scoped"
        ? selectedAgentId.value || null
        : null,
    visibilityScope: visibilityScope.value,
    overrideSourceTombstone: overrideSourceTombstone.value,
    externalProviderConsentConfirmed: externalProviderConsentConfirmed.value,
  });
  if (started?.batch) {
    emit(
      "notice",
      `Started document ingestion batch "${started.batch.rootLabel}".`,
    );
  }
}

async function handlePause() {
  if (!activeBatch.value) return;
  await store.pauseIngestBatch(activeBatch.value.id);
  emit("notice", "Paused document ingestion batch.");
}

async function handleResume() {
  if (!activeBatch.value) return;
  await store.resumeIngestBatch(activeBatch.value.id);
  emit("notice", "Resumed document ingestion batch.");
}

async function handleCancel() {
  if (!activeBatch.value) return;
  await store.cancelIngestBatch(activeBatch.value.id);
  emit("notice", "Cancelled document ingestion batch.");
}
</script>

<template>
  <section id="document-ingest-panel" class="flyout-body ingest-drawer-root">
    <header class="flyout-header">
      <div class="flyout-title-stack">
        <span class="domain-pill">Knowledge Pipeline</span>
        <h3>Ingest Docs &amp; Folders</h3>
      </div>
      <button
        id="close-ingest-drawer-btn"
        type="button"
        class="ctrl-btn btn-icon-only"
        title="Close Ingestion Drawer"
        aria-label="Close Document Ingestion Drawer"
        @click="emit('close')"
      >
        <AppIcon name="close" size="15" />
      </button>
    </header>

    <div class="flyout-scroll">
      <p class="ingest-intro">
        Select <code>.md</code> or <code>.txt</code> files or a folder.
        Extracted facts enter Memory Governance as
        <code>tool_or_document</code> (never raw credentials or
        <code>.env</code>).
      </p>

      <div class="ingest-picker-row">
        <button
          id="pick-ingest-files-btn"
          type="button"
          class="ctrl-btn btn-surface"
          :disabled="ingestLoading"
          aria-label="Select Files to Ingest"
          @click="handlePick('files')"
        >
          <AppIcon name="file-text" size="14" />
          <span>Select Files (.md, .txt)</span>
        </button>
        <button
          id="pick-ingest-dir-btn"
          type="button"
          class="ctrl-btn btn-surface"
          :disabled="ingestLoading"
          aria-label="Select Folder to Ingest"
          @click="handlePick('directory')"
        >
          <AppIcon name="folder" size="14" />
          <span>Select Folder</span>
        </button>
      </div>

      <div
        v-if="ingestError"
        id="ingest-drawer-error"
        class="ingest-error-box"
        role="alert"
      >
        <AppIcon name="alert" size="14" />
        <span>{{ ingestError }}</span>
      </div>

      <!-- Step 2: Pre-Flight Scan Preview -->
      <div
        v-if="preview"
        id="ingest-preview-card"
        class="inspector-section ingest-section"
      >
        <div class="ingest-section-head">
          <h4>Preview: {{ preview.rootLabel }}</h4>
          <button
            type="button"
            class="ctrl-btn btn-surface"
            aria-label="Clear File Selection"
            @click="store.clearIngestPreview()"
          >
            <span>Clear</span>
          </button>
        </div>

        <div class="preview-stat-grid">
          <span class="stat-pill stat-new">{{ preview.readyCount }} New</span>
          <span class="stat-pill stat-upd"
            >{{ preview.updatedCount }} Updated</span
          >
          <span class="stat-pill">{{ preview.duplicateCount }} Duplicate</span>
          <span v-if="preview.tombstonedCount > 0" class="stat-pill stat-warn">
            {{ preview.tombstonedCount }} Tombstoned
          </span>
          <span v-if="preview.skippedCount > 0" class="stat-pill">
            {{ preview.skippedCount }} Skipped
          </span>
          <span class="stat-pill">{{ preview.estimatedJobs }} Chunks</span>
        </div>

        <label class="policy-select-wrap">
          <span>Target Memory Visibility Scope:</span>
          <select
            id="ingest-visibility-select"
            v-model="visibilityScope"
            class="filter-select"
          >
            <option value="user_global">
              Global User Recall (user_global)
            </option>
            <option value="agent_scoped">
              Current Agent Only (agent_scoped)
            </option>
          </select>
        </label>

        <label
          v-if="visibilityScope === 'agent_scoped' && store.state.agents.length"
          class="policy-select-wrap"
        >
          <span>Target Companion Agent:</span>
          <select
            id="ingest-agent-select"
            v-model="selectedAgentId"
            class="filter-select"
          >
            <option v-for="a in store.state.agents" :key="a.id" :value="a.id">
              {{ a.name }}
            </option>
          </select>
        </label>

        <label
          v-if="preview.tombstonedCount > 0"
          class="policy-toggle ingest-check"
        >
          <input
            id="ingest-override-tombstone"
            v-model="overrideSourceTombstone"
            type="checkbox"
          />
          <span>
            Override Source Tombstones (re-ingest previously forgotten files)
          </span>
        </label>

        <label v-if="needsExplicitConsent" class="policy-toggle ingest-check">
          <input
            id="ingest-external-consent"
            v-model="externalProviderConsentConfirmed"
            type="checkbox"
          />
          <span>
            Allow sending redacted text chunks to configured AI provider for
            extraction
          </span>
        </label>

        <div class="ingest-file-list">
          <div
            v-for="item in preview.items.slice(0, 60)"
            :key="item.relativePath"
            class="sub-card ingest-file-row"
          >
            <div class="sub-card-meta">
              <span class="ingest-file-name" :title="item.relativePath">{{
                item.displayName
              }}</span>
              <span :class="['disp-pill', `disp-${item.disposition}`]">
                {{ item.disposition }}
              </span>
            </div>
            <span class="text-xs mono">{{ item.relativePath }}</span>
            <span v-if="item.reason" class="text-xs">{{ item.reason }}</span>
          </div>
          <p v-if="preview.items.length > 60" class="text-xs">
            +{{ preview.items.length - 60 }} more files in batch...
          </p>
        </div>

        <button
          id="start-ingest-batch-btn"
          type="button"
          class="ctrl-btn btn-info full-width-btn"
          :disabled="!canStartBatch"
          @click="handleStart"
        >
          <AppIcon name="upload" size="14" />
          <span>Start Document Ingestion</span>
        </button>
      </div>

      <!-- Step 3: Live Batch Progress & Status -->
      <div
        v-if="activeBatch"
        id="ingest-batch-status-card"
        class="inspector-section ingest-section"
      >
        <div class="ingest-section-head">
          <h4>Batch: {{ activeBatch.rootLabel }}</h4>
          <span :class="['disp-pill', `status-${activeBatch.status}`]">
            {{ activeBatch.status }}
          </span>
        </div>

        <div
          class="ingest-progress-track"
          role="progressbar"
          :aria-valuenow="batchProgressPercent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="Document ingestion progress"
        >
          <div
            class="ingest-progress-fill"
            :style="{ width: `${batchProgressPercent}%` }"
          />
        </div>

        <div class="preview-stat-grid">
          <span class="stat-pill">
            {{ activeBatch.processedFiles }}/{{ activeBatch.totalFiles }}
            Indexed
          </span>
          <span class="stat-pill stat-new">
            +{{ activeBatch.claimsCreated }} Claims
          </span>
          <span class="stat-pill">
            ~{{ activeBatch.claimsReinforced }} Reinforced
          </span>
          <span v-if="activeBatch.failedFiles > 0" class="stat-pill stat-warn">
            {{ activeBatch.failedFiles }} Failed
          </span>
        </div>

        <div v-if="canCancelBatch" class="ingest-picker-row">
          <button
            v-if="isBatchRunning"
            id="pause-ingest-batch-btn"
            type="button"
            class="ctrl-btn btn-surface"
            aria-label="Pause Running Batch"
            @click="handlePause"
          >
            <AppIcon name="pause" size="14" />
            <span>Pause</span>
          </button>
          <button
            v-else-if="isBatchPaused"
            id="resume-ingest-batch-btn"
            type="button"
            class="ctrl-btn btn-info"
            aria-label="Resume Paused Batch"
            @click="handleResume"
          >
            <AppIcon name="play" size="14" />
            <span>Resume</span>
          </button>
          <button
            id="cancel-ingest-batch-btn"
            type="button"
            class="ctrl-btn btn-danger"
            aria-label="Cancel Ingestion Batch"
            @click="handleCancel"
          >
            <AppIcon name="close" size="14" />
            <span>Cancel Batch</span>
          </button>
        </div>

        <div v-if="activeDocuments.length > 0" class="ingest-file-list">
          <div
            v-for="doc in activeDocuments.slice(0, 40)"
            :key="doc.id"
            class="sub-card ingest-file-row"
          >
            <div class="sub-card-meta">
              <span class="ingest-file-name">{{ doc.displayName }}</span>
              <span class="disp-pill">{{ doc.status }}</span>
            </div>
            <p v-if="doc.errorMessage" class="text-xs ingest-err-text">
              {{ doc.errorMessage }}
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.flyout-body {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.flyout-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.flyout-title-stack {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.flyout-title-stack h3 {
  margin: 0;
  font-size: 0.96rem;
  font-weight: 700;
  color: var(--text-primary);
}

.flyout-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.domain-pill {
  display: inline-block;
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.71rem;
  font-weight: 600;
  background: var(--accent-muted);
  color: var(--text-secondary);
}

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

.ctrl-btn.btn-info {
  background: var(--btn-info-bg);
  border-color: var(--btn-info-border);
  color: var(--btn-info-fg);
}

.ctrl-btn.btn-danger {
  background: var(--btn-danger-bg);
  border-color: var(--btn-danger-border);
  color: var(--btn-danger-fg);
}

.inspector-section {
  padding-top: 10px;
  border-top: 1px solid var(--liquid-glass-border);
}

.sub-card {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  border: 1px solid var(--btn-surface-border);
  font-size: 0.78rem;
}

.sub-card-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.72rem;
  color: var(--text-muted);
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

.policy-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  color: var(--text-primary);
  cursor: pointer;
}

.policy-select-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.text-xs {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.mono {
  font-family: var(--font-family-mono);
}

.ingest-intro {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.4;
  color: var(--text-secondary);
}

.ingest-picker-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.ingest-error-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-danger-bg);
  color: var(--btn-danger-fg);
  font-size: 0.78rem;
}

.ingest-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ingest-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ingest-section-head h4 {
  margin: 0;
  font-size: 0.82rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-stat-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.stat-pill,
.disp-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 600;
  background: var(--accent-muted);
  color: var(--text-secondary);
}

.stat-new,
.disp-new,
.disp-updated {
  background: var(--btn-success-bg);
  color: var(--btn-success-fg);
}

.stat-warn,
.disp-tombstoned {
  background: var(--btn-warning-bg);
  color: var(--btn-warning-fg);
}

.ingest-file-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}

.ingest-file-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ingest-file-name {
  font-weight: 600;
  font-size: 0.78rem;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ingest-progress-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: var(--accent-muted);
  overflow: hidden;
}

.ingest-progress-fill {
  height: 100%;
  background: var(--accent-cyan);
  transition: width 0.2s ease;
}

.full-width-btn {
  width: 100%;
  justify-content: center;
}

.ingest-check {
  font-size: 0.77rem;
  line-height: 1.3;
}

.ingest-err-text {
  margin: 0;
  color: var(--btn-danger-fg);
}
</style>
