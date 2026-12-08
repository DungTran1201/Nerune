<script setup lang="ts">
import { ref, reactive, computed, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  ResourceSaverConfig,
  ResourceSaverMetrics,
  ResourceSaverProfile,
} from "@vrm/platform-contracts";
import {
  DEFAULT_RESOURCE_SAVER_CONFIG,
  RESOURCE_SAVER_PRESETS,
} from "@vrm/shared";
import AppIcon from "../../components/AppIcon.vue";

const props = defineProps<{
  metrics?: ResourceSaverMetrics;
}>();

const store = useAppStore();

const showAdvanced = ref(false);
const saving = ref(false);
const unloadingLocal = ref(false);
const statusNotice = ref<string | null>(null);

const currentConfig = computed<ResourceSaverConfig>(
  () =>
    store.state.modelPreferences?.resourceSaver || {
      ...DEFAULT_RESOURCE_SAVER_CONFIG,
    },
);

const draft = reactive<ResourceSaverConfig>({
  ...currentConfig.value,
});

watch(
  currentConfig,
  (next) => {
    Object.assign(draft, next);
  },
  { deep: true },
);

const metricsSummary = computed<ResourceSaverMetrics>(() => {
  if (props.metrics) return props.metrics;
  return {
    enabled: currentConfig.value.enabled,
    profile: currentConfig.value.profile,
    totalTokensSaved: 0,
    turnsTrimmedCount: 0,
    requestsOptimized: 0,
    localModelsUnloaded: 0,
    estimatedRamSavedMb: 0,
  };
});

const PROFILE_OPTIONS: Array<{
  id: ResourceSaverProfile;
  label: string;
  desc: string;
}> = [
  {
    id: "off",
    label: "Full Performance",
    desc: "Unbounded history & context; keeps local models resident.",
  },
  {
    id: "balanced",
    label: "Balanced Saver",
    desc: "10 history turns, 4K context cap, 120s local idle unload.",
  },
  {
    id: "aggressive",
    label: "Max Savings",
    desc: "6 history turns, 2K context cap, 45s local idle unload.",
  },
];

function flashNotice(message: string) {
  statusNotice.value = message;
  setTimeout(() => {
    if (statusNotice.value === message) {
      statusNotice.value = null;
    }
  }, 3000);
}

async function handleToggleEnabled(event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  const targetProfile: ResourceSaverProfile = checked
    ? draft.profile === "off"
      ? "balanced"
      : draft.profile
    : "off";
  await applyProfile(targetProfile);
}

async function applyProfile(profile: ResourceSaverProfile) {
  saving.value = true;
  try {
    const preset = RESOURCE_SAVER_PRESETS[profile];
    await store.updateResourceSaverConfig({ ...preset });
    flashNotice(
      profile === "off"
        ? "Resource Saver disabled (Full Performance)"
        : `Resource Saver set to ${profile === "aggressive" ? "Max Savings" : "Balanced"}`,
    );
  } finally {
    saving.value = false;
  }
}

async function handleSaveCustomBounds() {
  saving.value = true;
  try {
    await store.updateResourceSaverConfig({
      enabled: draft.enabled,
      profile: draft.enabled
        ? draft.profile === "off"
          ? "balanced"
          : draft.profile
        : "off",
      maxHistoryTurns: draft.maxHistoryTurns,
      maxOutputTokensCap: draft.maxOutputTokensCap,
      maxContextLengthCap: draft.maxContextLengthCap,
      maxMemoryItems: draft.maxMemoryItems,
      localIdleUnloadSeconds: draft.localIdleUnloadSeconds,
      maxLocalThreads: draft.maxLocalThreads,
      compactAttachments: draft.compactAttachments,
    });
    flashNotice("Saved custom Resource Saver bounds");
  } finally {
    saving.value = false;
  }
}

async function handleUnloadLocalNow() {
  unloadingLocal.value = true;
  try {
    const res = await store.unloadLocalModelsNow();
    flashNotice(
      res.unloadedCount > 0
        ? `Released ${res.unloadedCount} resident local model(s) from RAM`
        : "No resident local models currently loaded in RAM",
    );
  } finally {
    unloadingLocal.value = false;
  }
}
</script>

<template>
  <section
    id="resource-saver-panel"
    :class="['saver-panel', { 'saver-active': currentConfig.enabled }]"
    aria-label="Model Resource Saver"
  >
    <div class="saver-header">
      <div class="saver-title-group">
        <AppIcon name="cpu" size="16" />
        <div>
          <h3>
            Resource Saver
            <span
              :class="[
                'saver-pill',
                currentConfig.enabled ? 'pill-on' : 'pill-off',
              ]"
            >
              {{
                currentConfig.enabled
                  ? currentConfig.profile === "aggressive"
                    ? "MAX SAVINGS"
                    : "BALANCED"
                  : "OFF"
              }}
            </span>
          </h3>
          <p class="saver-sub">
            Optimize Cloud token usage (history window, context &amp; attachment
            compaction) and automatically free Local GGUF RAM/CPU when idle.
          </p>
        </div>
      </div>

      <div class="saver-header-actions">
        <label class="saver-toggle">
          <input
            id="resource-saver-toggle"
            type="checkbox"
            :checked="currentConfig.enabled"
            :disabled="saving"
            @change="handleToggleEnabled"
          />
          <span>{{ currentConfig.enabled ? "Enabled" : "Disabled" }}</span>
        </label>

        <button
          id="toggle-saver-advanced-btn"
          type="button"
          class="btn-secondary btn-sm"
          @click="showAdvanced = !showAdvanced"
        >
          <AppIcon name="settings" size="13" />
          <span>{{ showAdvanced ? "Hide Tuning" : "Tune Policy" }}</span>
        </button>
      </div>
    </div>

    <div v-if="statusNotice" class="saver-notice" role="status">
      {{ statusNotice }}
    </div>

    <!-- Profile Selector Pills -->
    <div class="profile-grid" role="group" aria-label="Resource Saver Presets">
      <button
        v-for="opt in PROFILE_OPTIONS"
        :key="opt.id"
        :id="`saver-profile-${opt.id}`"
        type="button"
        :class="['profile-card', { active: currentConfig.profile === opt.id }]"
        :disabled="saving"
        @click="applyProfile(opt.id)"
      >
        <span class="profile-name">{{ opt.label }}</span>
        <span class="profile-desc">{{ opt.desc }}</span>
      </button>
    </div>

    <!-- Live Savings Telemetry Strip -->
    <div class="saver-metrics-strip">
      <div class="saver-metric">
        <span class="sm-label">Tokens Saved (Est.)</span>
        <span id="saver-tokens-saved" class="sm-val font-mono">
          {{ metricsSummary.totalTokensSaved.toLocaleString() }}
        </span>
      </div>
      <div class="saver-metric">
        <span class="sm-label">Turns Trimmed</span>
        <span id="saver-turns-trimmed" class="sm-val font-mono">
          {{ metricsSummary.turnsTrimmedCount.toLocaleString() }}
        </span>
      </div>
      <div class="saver-metric">
        <span class="sm-label">Optimized Requests</span>
        <span id="saver-requests-opt" class="sm-val font-mono">
          {{ metricsSummary.requestsOptimized.toLocaleString() }}
        </span>
      </div>
      <div class="saver-metric">
        <span class="sm-label">Local RAM Freed</span>
        <span id="saver-ram-freed" class="sm-val font-mono">
          {{ metricsSummary.estimatedRamSavedMb.toLocaleString() }} MB
        </span>
      </div>
      <button
        id="unload-local-ram-btn"
        type="button"
        class="btn-secondary btn-xs unload-btn"
        :disabled="unloadingLocal"
        @click="handleUnloadLocalNow"
      >
        {{ unloadingLocal ? "Releasing..." : "Release Local RAM" }}
      </button>
    </div>

    <!-- Fine-Grained Policy Tuning Drawer -->
    <div v-if="showAdvanced" id="resource-saver-drawer" class="saver-drawer">
      <div class="saver-form-grid">
        <div class="s-field">
          <label for="saver-history-turns">Max History Turns</label>
          <input
            id="saver-history-turns"
            v-model.number="draft.maxHistoryTurns"
            type="number"
            min="2"
            max="40"
            class="s-input"
          />
        </div>
        <div class="s-field">
          <label for="saver-output-cap">Max Output Tokens Cap</label>
          <input
            id="saver-output-cap"
            v-model.number="draft.maxOutputTokensCap"
            type="number"
            min="128"
            max="16384"
            step="128"
            class="s-input"
          />
        </div>
        <div class="s-field">
          <label for="saver-context-cap">Max Context Cap</label>
          <input
            id="saver-context-cap"
            v-model.number="draft.maxContextLengthCap"
            type="number"
            min="512"
            max="32768"
            step="512"
            class="s-input"
          />
        </div>
        <div class="s-field">
          <label for="saver-memory-items">Max Memory Items</label>
          <input
            id="saver-memory-items"
            v-model.number="draft.maxMemoryItems"
            type="number"
            min="0"
            max="20"
            class="s-input"
          />
        </div>
        <div class="s-field">
          <label for="saver-idle-ttl">Local Idle Unload (sec)</label>
          <input
            id="saver-idle-ttl"
            v-model.number="draft.localIdleUnloadSeconds"
            type="number"
            min="0"
            max="3600"
            step="15"
            class="s-input"
          />
        </div>
        <div class="s-field">
          <label for="saver-local-threads">Max Local CPU Threads</label>
          <input
            id="saver-local-threads"
            v-model.number="draft.maxLocalThreads"
            type="number"
            min="1"
            max="16"
            class="s-input"
          />
        </div>
      </div>

      <div class="saver-drawer-footer">
        <label class="compact-check">
          <input
            id="saver-compact-attachments"
            v-model="draft.compactAttachments"
            type="checkbox"
          />
          <span>Compact large text attachments &amp; URL excerpts</span>
        </label>

        <button
          id="save-resource-saver-btn"
          type="button"
          class="btn-primary btn-sm"
          :disabled="saving"
          @click="handleSaveCustomBounds"
        >
          {{ saving ? "Saving..." : "Save Policy" }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.saver-panel {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.saver-panel.saver-active {
  box-shadow: inset 3px 0 0 var(--accent-primary, #10b981);
}

.saver-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.saver-title-group {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--text-primary);
  flex: 1;
  min-width: 240px;
}

.saver-title-group h3 {
  font-size: 0.98rem;
  font-weight: 600;
  margin: 0 0 3px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.saver-sub {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin: 0;
}

.saver-pill {
  font-size: 0.68rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
  letter-spacing: 0.04em;
}

.pill-on {
  background: rgba(16, 185, 129, 0.2);
  color: #34d399;
}

.pill-off {
  background: rgba(148, 163, 184, 0.16);
  color: var(--text-secondary);
}

.saver-header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.saver-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.82rem;
  color: var(--text-primary);
  cursor: pointer;
}

.saver-notice {
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--alert-success-bg, rgba(16, 185, 129, 0.14));
  color: var(--alert-success-text, #6ee7b7);
  font-size: 0.8rem;
}

.profile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 8px;
}

.profile-card {
  text-align: left;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: var(--bg-surface);
  color: var(--text-primary);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.profile-card.active {
  border-color: rgba(16, 185, 129, 0.65);
  background: rgba(16, 185, 129, 0.1);
}

.profile-name {
  font-size: 0.83rem;
  font-weight: 600;
}

.profile-desc {
  font-size: 0.74rem;
  color: var(--text-secondary);
  line-height: 1.3;
}

.saver-metrics-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
}

.saver-metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sm-label {
  font-size: 0.72rem;
  color: var(--text-secondary);
}

.sm-val {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--text-primary);
}

.saver-drawer {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.saver-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px;
}

.s-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.s-field label {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.s-input {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: 0.82rem;
  font-family: var(--font-family-mono);
}

.saver-drawer-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.compact-check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.8rem;
  color: var(--text-secondary);
  cursor: pointer;
}
</style>
