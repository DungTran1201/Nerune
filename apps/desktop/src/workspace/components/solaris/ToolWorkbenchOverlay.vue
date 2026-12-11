<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import type {
  SolarisCategoryDefinition,
  SolarisDirectoryGrantDTO,
  SolarisToolConfiguration,
  SolarisToolDefinition,
  SolarisToolPreset,
  SolarisToolTestResult,
  SolarisToolTestRun,
} from "@vrm/platform-contracts";
import AppIcon from "../../../components/AppIcon.vue";
import SchemaFormField from "./SchemaFormField.vue";
import ToolResultView from "./ToolResultView.vue";

export type WorkbenchTab = "overview" | "configuration" | "playground";

const props = defineProps<{
  tool: SolarisToolDefinition;
  category: SolarisCategoryDefinition | null;
  configuration: SolarisToolConfiguration | null;
  grants: readonly SolarisDirectoryGrantDTO[];
  recentRuns: readonly SolarisToolTestRun[];
  testResult: SolarisToolTestResult | null;
  loadingDetail: boolean;
  savingConfig: boolean;
  runningTest: boolean;
  configMessage: string | null;
  configError: string | null;
}>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "save-config", values: Record<string, unknown>): void;
  (e: "reset-config"): void;
  (e: "run-test", args: Record<string, unknown>): void;
  (e: "pick-directory"): void;
  (e: "pick-file"): void;
  (e: "revoke-grant", grantId: string): void;
}>();

const activeTab = ref<WorkbenchTab>("overview");
const closeBtnRef = ref<HTMLButtonElement | null>(null);
const configDraft = reactive<Record<string, unknown>>({});
const testArgs = reactive<Record<string, unknown>>({});

const availabilityLabel = computed(() => {
  if (props.tool.availability === "available") return "Operational";
  if (props.tool.availability === "limited") return "Limited";
  return "Unavailable";
});

function syncConfigDraft() {
  for (const key of Object.keys(configDraft)) {
    delete configDraft[key];
  }
  const source = props.configuration?.values ?? props.tool.defaultConfig;
  for (const field of props.tool.configSchema) {
    const val = source[field.key] ?? field.defaultValue;
    configDraft[field.key] = Array.isArray(val) ? [...val] : val;
  }
}

function initTestArgs() {
  for (const key of Object.keys(testArgs)) {
    delete testArgs[key];
  }
  for (const field of props.tool.inputSchema) {
    if (field.defaultValue !== undefined) {
      testArgs[field.key] = Array.isArray(field.defaultValue)
        ? [...field.defaultValue]
        : field.defaultValue;
    } else if (
      (field.type === "directory_path" || field.type === "file_path") &&
      props.grants.length > 0
    ) {
      testArgs[field.key] = props.grants[0]!.grantId;
    } else if (field.type === "boolean") {
      testArgs[field.key] = false;
    } else if (field.type === "array") {
      testArgs[field.key] = [];
    } else {
      testArgs[field.key] = "";
    }
  }
}

watch(
  () => props.tool.id,
  async () => {
    syncConfigDraft();
    initTestArgs();
    await nextTick();
    closeBtnRef.value?.focus();
  },
  { immediate: true },
);

watch(
  () => props.configuration,
  () => {
    syncConfigDraft();
  },
  { deep: true },
);

watch(
  () => props.grants,
  (newGrants) => {
    for (const field of props.tool.inputSchema) {
      if (
        (field.type === "directory_path" || field.type === "file_path") &&
        !testArgs[field.key] &&
        newGrants.length > 0
      ) {
        testArgs[field.key] = newGrants[0]!.grantId;
      }
    }
  },
  { deep: true },
);

function applyPreset(preset: SolarisToolPreset) {
  for (const [k, v] of Object.entries(preset.args)) {
    testArgs[k] = Array.isArray(v) ? [...v] : v;
  }
}

function handleOverlayKeydown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    emit("close");
  }
}
</script>

<template>
  <aside
    id="solaris-workbench-overlay"
    class="workbench-overlay"
    role="dialog"
    aria-modal="false"
    :aria-label="`${tool.name} Tool Workbench`"
    @keydown="handleOverlayKeydown"
  >
    <!-- Header -->
    <header class="wb-header">
      <div class="wb-title-block">
        <div class="wb-badges-row">
          <span
            class="wb-cat-pill"
            :style="{ '--cat-accent': category?.accentColor || '#38bdf8' }"
          >
            {{ category?.displayName || tool.categoryId }}
          </span>
          <span class="wb-avail-pill" :class="tool.availability">
            <AppIcon
              :name="
                tool.availability === 'available' ? 'check-circle' : 'alert'
              "
              size="12"
            />
            <span>{{ availabilityLabel }}</span>
          </span>
          <span class="wb-scope-pill">{{ tool.permissionScope }}</span>
        </div>
        <h2 class="wb-tool-name">{{ tool.name }}</h2>
        <p class="wb-tool-desc">{{ tool.shortDescription }}</p>
      </div>

      <button
        ref="closeBtnRef"
        id="solaris-workbench-close-btn"
        type="button"
        class="wb-close-btn"
        title="Close Workbench (Esc)"
        aria-label="Close Tool Workbench"
        @click="emit('close')"
      >
        <AppIcon name="close" size="16" />
      </button>
    </header>

    <!-- Tabs -->
    <div class="wb-tabs" role="tablist" aria-label="Tool Workbench Sections">
      <button
        id="wb-tab-overview"
        type="button"
        role="tab"
        class="wb-tab-btn"
        :class="{ active: activeTab === 'overview' }"
        :aria-selected="activeTab === 'overview'"
        @click="activeTab = 'overview'"
      >
        Overview
      </button>
      <button
        id="wb-tab-configuration"
        type="button"
        role="tab"
        class="wb-tab-btn"
        :class="{ active: activeTab === 'configuration' }"
        :aria-selected="activeTab === 'configuration'"
        @click="activeTab = 'configuration'"
      >
        Configuration
      </button>
      <button
        id="wb-tab-playground"
        type="button"
        role="tab"
        class="wb-tab-btn"
        :class="{ active: activeTab === 'playground' }"
        :aria-selected="activeTab === 'playground'"
        @click="activeTab = 'playground'"
      >
        Test Playground
      </button>
    </div>

    <!-- Body -->
    <div class="wb-scroll-body">
      <!-- 1. Overview Tab -->
      <section
        v-if="activeTab === 'overview'"
        id="wb-panel-overview"
        role="tabpanel"
        class="wb-section"
      >
        <div class="wb-card">
          <h3>Purpose</h3>
          <p class="wb-prose">{{ tool.purpose }}</p>
          <p v-if="tool.availabilityNote" class="wb-note">
            {{ tool.availabilityNote }}
          </p>
        </div>

        <div class="wb-card">
          <h3>Capabilities</h3>
          <div class="chip-wrap">
            <span v-for="cap in tool.capabilities" :key="cap" class="cap-chip">
              {{ cap }}
            </span>
          </div>
        </div>

        <div class="wb-card">
          <h3>Input & Output Contracts</h3>
          <div class="contract-subhead">
            Inputs ({{ tool.inputSchema.length }})
          </div>
          <ul class="contract-list">
            <li v-for="inp in tool.inputSchema" :key="inp.key">
              <span class="mono-key">{{ inp.label }}</span>
              <span class="type-pill">{{ inp.type }}</span>
              <span class="contract-desc">{{ inp.description }}</span>
            </li>
          </ul>

          <div class="contract-subhead">
            Outputs ({{ tool.outputSchema.length }})
          </div>
          <ul class="contract-list">
            <li v-for="out in tool.outputSchema" :key="out.key">
              <span class="mono-key">{{ out.label }}</span>
              <span class="type-pill">{{ out.type }}</span>
              <span class="contract-desc">{{ out.description }}</span>
            </li>
          </ul>
        </div>

        <div class="wb-card">
          <h3>Security Constraints & Provenance</h3>
          <ul class="constraints-list">
            <li v-for="c in tool.constraints" :key="c">{{ c }}</li>
          </ul>
          <div class="meta-footer-row">
            <span>Version {{ tool.version }}</span>
            <span>·</span>
            <span>Source: {{ tool.sourceType }}</span>
          </div>
        </div>
      </section>

      <!-- 2. Configuration Tab -->
      <section
        v-else-if="activeTab === 'configuration'"
        id="wb-panel-configuration"
        role="tabpanel"
        class="wb-section"
      >
        <div v-if="tool.categoryId === 'filesystem'" class="wb-card">
          <div class="card-row-head">
            <h3>Authorized Folder & File Grants</h3>
            <div class="grant-btn-pair">
              <button
                id="wb-config-pick-dir-btn"
                type="button"
                class="btn-secondary-sm"
                @click="emit('pick-directory')"
              >
                <AppIcon name="folder" size="13" />
                <span>Authorize Folder</span>
              </button>
              <button
                id="wb-config-pick-file-btn"
                type="button"
                class="btn-secondary-sm"
                @click="emit('pick-file')"
              >
                <AppIcon name="file-text" size="13" />
                <span>Authorize File</span>
              </button>
            </div>
          </div>

          <ul v-if="grants.length > 0" class="grants-list">
            <li v-for="g in grants" :key="g.grantId" class="grant-row">
              <span class="grant-label">
                <AppIcon
                  :name="g.kind === 'file' ? 'file-text' : 'folder'"
                  size="13"
                />
                <span>{{ g.label }}</span>
              </span>
              <button
                type="button"
                class="revoke-btn"
                @click="emit('revoke-grant', g.grantId)"
              >
                Revoke
              </button>
            </li>
          </ul>
          <p v-else class="wb-note">
            No folders or files are authorized in this session yet.
          </p>
        </div>

        <div class="wb-card">
          <h3>Tool Configuration</h3>
          <div v-if="tool.configSchema.length > 0" class="form-stack">
            <SchemaFormField
              v-for="field in tool.configSchema"
              :key="field.key"
              :field="field"
              :grants="grants"
              id-prefix="wb-config"
              :model-value="configDraft[field.key]"
              @update:model-value="configDraft[field.key] = $event"
              @pick-directory="emit('pick-directory')"
              @pick-file="emit('pick-file')"
            />
          </div>
          <p v-else class="wb-note">
            This tool uses fixed system defaults and requires no configuration.
          </p>

          <div v-if="configMessage" class="feedback-ok">
            {{ configMessage }}
          </div>
          <div v-if="configError" class="feedback-err">{{ configError }}</div>

          <div v-if="tool.configSchema.length > 0" class="wb-actions-row">
            <button
              id="wb-save-config-btn"
              type="button"
              class="btn-primary-sm"
              :disabled="savingConfig"
              @click="emit('save-config', { ...configDraft })"
            >
              {{ savingConfig ? "Saving..." : "Save Configuration" }}
            </button>
            <button
              id="wb-reset-config-btn"
              type="button"
              class="btn-secondary-sm"
              :disabled="savingConfig"
              @click="emit('reset-config')"
            >
              Reset Defaults
            </button>
          </div>
        </div>
      </section>

      <!-- 3. Test Playground Tab -->
      <section
        v-else
        id="wb-panel-playground"
        role="tabpanel"
        class="wb-section"
      >
        <div v-if="tool.presets.length > 0" class="wb-card">
          <h3>Test Presets</h3>
          <div class="presets-row">
            <button
              v-for="preset in tool.presets"
              :key="preset.id"
              :id="'wb-preset-' + preset.id"
              type="button"
              class="preset-chip"
              :title="preset.description"
              @click="applyPreset(preset)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <div class="wb-card">
          <h3>Input Parameters</h3>
          <div v-if="tool.inputSchema.length > 0" class="form-stack">
            <SchemaFormField
              v-for="field in tool.inputSchema"
              :key="field.key"
              :field="field"
              :grants="grants"
              id-prefix="wb-test"
              :model-value="testArgs[field.key]"
              @update:model-value="testArgs[field.key] = $event"
              @pick-directory="emit('pick-directory')"
              @pick-file="emit('pick-file')"
            />
          </div>
          <p v-else class="wb-note">No input parameters required.</p>

          <div class="wb-actions-row">
            <button
              id="wb-run-test-btn"
              type="button"
              class="btn-primary-sm"
              :disabled="runningTest"
              @click="emit('run-test', { ...testArgs })"
            >
              <AppIcon name="zap" size="14" />
              <span>{{ runningTest ? "Running Test..." : "Run Test" }}</span>
            </button>
          </div>
        </div>

        <ToolResultView v-if="testResult" :result="testResult" />

        <div class="wb-card">
          <h3>Recent Test History</h3>
          <div v-if="loadingDetail" class="wb-note">Loading history...</div>
          <ul v-else-if="recentRuns.length > 0" class="history-list">
            <li v-for="run in recentRuns" :key="run.id" class="history-row">
              <span
                class="hist-status"
                :class="run.status === 'success' ? 'ok' : 'err'"
              >
                {{ run.status }}
              </span>
              <span class="hist-duration">{{ run.durationMs }} ms</span>
              <span class="hist-time">{{
                new Date(run.executedAt).toLocaleTimeString()
              }}</span>
            </li>
          </ul>
          <p v-else class="wb-note">No test runs recorded yet.</p>
        </div>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.workbench-overlay {
  position: absolute;
  top: 16px;
  right: 16px;
  bottom: 16px;
  width: clamp(360px, 39%, 520px);
  max-width: calc(100% - 32px);
  z-index: 30;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  background: var(--glass-surface-strong);
  border: 1px solid var(--liquid-glass-border);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-shadow);
  color: var(--text-primary);
  overflow: hidden;
}

.wb-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.wb-title-block {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.wb-badges-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.wb-cat-pill,
.wb-avail-pill,
.wb-scope-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.68rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
}

.wb-cat-pill {
  background: var(--btn-info-bg);
  color: var(--btn-info-fg);
}

.wb-avail-pill.available {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.wb-avail-pill.limited {
  background: var(--status-warning-bg);
  color: var(--status-warning-fg);
}

.wb-avail-pill.unavailable {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.wb-scope-pill {
  background: var(--accent-muted);
  color: var(--text-muted);
  font-family: var(--font-family-mono);
}

.wb-tool-name {
  font-size: 1.08rem;
  font-weight: 700;
  color: var(--text-primary);
}

.wb-tool-desc {
  font-size: 0.78rem;
  color: var(--text-secondary);
  line-height: 1.4;
}

.wb-close-btn {
  padding: 6px;
  border-radius: 8px;
  color: var(--text-secondary);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  flex-shrink: 0;
}

.wb-close-btn:hover {
  color: var(--text-primary);
  background: var(--btn-surface-hover-bg);
}

.wb-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--liquid-glass-border);
}

.wb-tab-btn {
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--text-secondary);
  transition:
    background-color 140ms ease,
    color 140ms ease;
}

.wb-tab-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.wb-tab-btn.active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.wb-scroll-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wb-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.wb-card {
  padding: 12px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.wb-card h3 {
  font-size: 0.76rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.wb-prose {
  font-size: 0.82rem;
  color: var(--text-primary);
  line-height: 1.48;
}

.wb-note {
  font-size: 0.75rem;
  color: var(--text-muted);
  line-height: 1.4;
}

.chip-wrap,
.presets-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cap-chip {
  font-size: 0.72rem;
  font-family: var(--font-family-mono);
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--liquid-glass-border);
  color: var(--text-secondary);
}

.preset-chip {
  font-size: 0.74rem;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 999px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
}

.preset-chip:hover {
  border-color: var(--accent-cyan);
}

.contract-subhead {
  font-size: 0.74rem;
  font-weight: 700;
  color: var(--text-secondary);
  margin-top: 2px;
}

.contract-list,
.constraints-list,
.grants-list,
.history-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.contract-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 0.76rem;
}

.mono-key {
  font-weight: 600;
  color: var(--text-primary);
}

.type-pill {
  font-size: 0.68rem;
  font-family: var(--font-family-mono);
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--accent-muted);
  color: var(--text-muted);
}

.contract-desc {
  color: var(--text-secondary);
  flex-basis: 100%;
  font-size: 0.73rem;
}

.constraints-list li {
  font-size: 0.76rem;
  color: var(--text-secondary);
  padding-left: 12px;
  position: relative;
}

.constraints-list li::before {
  content: "•";
  position: absolute;
  left: 0;
  color: var(--accent-cyan);
}

.meta-footer-row {
  display: flex;
  gap: 8px;
  font-size: 0.72rem;
  color: var(--text-muted);
  padding-top: 4px;
}

.form-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.card-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.grant-btn-pair,
.wb-actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.grant-row,
.history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  font-size: 0.76rem;
}

.grant-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-primary);
  font-weight: 600;
}

.revoke-btn {
  font-size: 0.71rem;
  font-weight: 600;
  color: var(--btn-danger-fg);
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--btn-danger-bg);
}

.btn-primary-sm {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: var(--radius-sm);
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  font-size: 0.79rem;
  font-weight: 700;
}

.btn-primary-sm:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-secondary-sm {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 11px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.76rem;
  font-weight: 600;
}

.feedback-ok {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
  font-size: 0.76rem;
  font-weight: 600;
}

.feedback-err {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  font-size: 0.76rem;
  font-weight: 600;
}

.hist-status {
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: 999px;
}

.hist-status.ok {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.hist-status.err {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.hist-duration,
.hist-time {
  font-family: var(--font-family-mono);
  font-size: 0.72rem;
  color: var(--text-muted);
}

@media (max-width: 960px) {
  .workbench-overlay {
    width: calc(100% - 24px);
    top: auto;
    height: min(74%, 580px);
    left: 12px;
    right: 12px;
    bottom: 12px;
  }
}
</style>
