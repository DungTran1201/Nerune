<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  AIProviderId,
  ContextCompressionStrategy,
  ContextManagementConfig,
  ContextManagementScope,
} from "@vrm/platform-contracts";
import { DEFAULT_CONTEXT_MANAGEMENT_CONFIG } from "@vrm/shared";

const store = useAppStore();

const activeScope = ref<ContextManagementScope>("global");
const selectedModelKey = ref<string>("");
const selectedConversationId = ref<string>("");
const saving = ref(false);
const saveNotice = ref<string | null>(null);

const draft = reactive<ContextManagementConfig>({
  ...DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
});

const modelOptions = computed(() => {
  const opts: Array<{
    key: string;
    label: string;
    provider: AIProviderId;
    modelId: string;
  }> = [];
  for (const conn of store.state.modelConnections) {
    if (conn.selectedModel) {
      opts.push({
        key: `${conn.provider}:${conn.selectedModel}`,
        label: `${conn.displayName} — ${conn.selectedModel}`,
        provider: conn.provider,
        modelId: conn.selectedModel,
      });
    }
    for (const m of conn.availableModels || []) {
      if (m !== conn.selectedModel) {
        opts.push({
          key: `${conn.provider}:${m}`,
          label: `${conn.displayName} — ${m}`,
          provider: conn.provider,
          modelId: m,
        });
      }
    }
  }
  for (const lm of store.state.localModels) {
    opts.push({
      key: `local:${lm.id}`,
      label: `Local — ${lm.displayName}`,
      provider: "local",
      modelId: lm.id,
    });
  }
  return opts;
});

const selectedModelParts = computed(() => {
  const opt = modelOptions.value.find((o) => o.key === selectedModelKey.value);
  return opt ? { provider: opt.provider, modelId: opt.modelId } : undefined;
});

const resolvedEffective = computed(
  () =>
    store.state.contextManagement?.resolved.effective ||
    DEFAULT_CONTEXT_MANAGEMENT_CONFIG,
);

const activeSourceLabel = computed(() => {
  const src = store.state.contextManagement?.resolved.activeSource || "global";
  if (src === "conversation") return "Conversation Override";
  if (src === "model") return "Model Configuration";
  return "Global Default";
});

const hasActiveOverride = computed(() => {
  const ctx = store.state.contextManagement;
  if (!ctx) return false;
  if (activeScope.value === "model") return Boolean(ctx.modelOverride);
  if (activeScope.value === "conversation")
    return Boolean(ctx.conversationOverride);
  return false;
});

const isPipelineDisabled = computed(() => !draft.enabled);
const isStructuredDisabled = computed(
  () => !draft.enabled || draft.compressionStrategy === "raw",
);

function syncDraftFromStore() {
  const ctx = store.state.contextManagement;
  const base = ctx?.global || DEFAULT_CONTEXT_MANAGEMENT_CONFIG;
  if (activeScope.value === "global") {
    Object.assign(draft, base);
    return;
  }
  if (activeScope.value === "model") {
    Object.assign(draft, { ...base, ...(ctx?.modelOverride || {}) });
    return;
  }
  Object.assign(draft, {
    ...base,
    ...(ctx?.modelOverride || {}),
    ...(ctx?.conversationOverride || {}),
  });
}

async function refreshConfig() {
  await store.fetchContextManagementConfig({
    provider: selectedModelParts.value?.provider,
    modelId: selectedModelParts.value?.modelId,
    conversationId: selectedConversationId.value || undefined,
  });
  syncDraftFromStore();
}

onMounted(async () => {
  if (!selectedModelKey.value && modelOptions.value.length > 0) {
    selectedModelKey.value = modelOptions.value[0]!.key;
  }
  if (!selectedConversationId.value && store.state.conversations.length > 0) {
    selectedConversationId.value = store.state.conversations[0]!.id;
  }
  await refreshConfig();
});

watch([activeScope, selectedModelKey, selectedConversationId], () => {
  void refreshConfig();
});

async function handleSave() {
  saving.value = true;
  saveNotice.value = null;
  try {
    const payload = {
      scope: activeScope.value,
      provider: selectedModelParts.value?.provider,
      modelId: selectedModelParts.value?.modelId,
      conversationId:
        activeScope.value === "conversation"
          ? selectedConversationId.value
          : undefined,
      config: {
        enabled: draft.enabled,
        conversationSteps: draft.conversationSteps,
        tokenBudget: draft.tokenBudget,
        compressionStrategy: draft.compressionStrategy,
        incrementalCompression:
          draft.compressionStrategy === "raw"
            ? false
            : draft.incrementalCompression,
        preserveGoals: draft.preserveGoals,
        preserveDecisions: draft.preserveDecisions,
        preserveConstraints: draft.preserveConstraints,
        preserveFacts: draft.preserveFacts,
      },
    };
    await store.saveContextManagementConfig(payload);
    syncDraftFromStore();
    saveNotice.value = "Context configuration saved";
    setTimeout(() => {
      saveNotice.value = null;
    }, 2500);
  } finally {
    saving.value = false;
  }
}

async function handleClearOverride() {
  if (activeScope.value === "global") return;
  const targetKey =
    activeScope.value === "model"
      ? selectedModelKey.value
      : selectedConversationId.value;
  if (!targetKey) return;
  saving.value = true;
  try {
    await store.deleteContextManagementOverride(activeScope.value, targetKey, {
      provider: selectedModelParts.value?.provider,
      modelId: selectedModelParts.value?.modelId,
      conversationId: selectedConversationId.value || undefined,
    });
    syncDraftFromStore();
    saveNotice.value = "Override cleared; inheriting parent settings";
    setTimeout(() => {
      saveNotice.value = null;
    }, 2500);
  } finally {
    saving.value = false;
  }
}

const strategies: Array<{
  value: ContextCompressionStrategy;
  label: string;
  desc: string;
}> = [
  {
    value: "raw",
    label: "Raw",
    desc: "Keep recent conversation steps verbatim within token budget.",
  },
  {
    value: "structured",
    label: "Structured",
    desc: "Compress history into categorized Goals, Decisions, Constraints & Facts.",
  },
  {
    value: "adaptive",
    label: "Adaptive",
    desc: "Combine recent raw turns with structured compressed history.",
  },
];
</script>

<template>
  <section
    id="context-management-panel"
    class="ctx-mgmt-card"
    aria-label="Context Management"
  >
    <div class="ctx-mgmt-header">
      <div>
        <h3 class="ctx-mgmt-title">Context Management</h3>
        <p class="ctx-mgmt-subtitle">
          Extract, compress, and budget conversation history before sending to
          the AI Runtime. Active precedence:
          <strong>{{ activeSourceLabel }}</strong>
        </p>
      </div>
      <label class="ctx-master-toggle">
        <span class="ctx-switch">
          <input
            id="ctx-master-toggle"
            v-model="draft.enabled"
            type="checkbox"
            class="ctx-switch-input"
          />
          <span class="ctx-switch-track"
            ><span class="ctx-switch-thumb"
          /></span>
        </span>
        <span>{{ draft.enabled ? "Enabled" : "Disabled (Raw Window)" }}</span>
      </label>
    </div>

    <div class="ctx-scope-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="activeScope === 'global'"
        :class="['ctx-scope-btn', { active: activeScope === 'global' }]"
        @click="activeScope = 'global'"
      >
        Global Default
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeScope === 'model'"
        :class="['ctx-scope-btn', { active: activeScope === 'model' }]"
        @click="activeScope = 'model'"
      >
        Model Override
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="activeScope === 'conversation'"
        :class="['ctx-scope-btn', { active: activeScope === 'conversation' }]"
        @click="activeScope = 'conversation'"
      >
        Conversation Override
      </button>
    </div>

    <div v-if="activeScope === 'model'" class="ctx-target-row">
      <label class="ctx-field-label" for="ctx-model-select">Target Model</label>
      <select
        id="ctx-model-select"
        v-model="selectedModelKey"
        class="ctx-select"
      >
        <option v-for="opt in modelOptions" :key="opt.key" :value="opt.key">
          {{ opt.label }}
        </option>
      </select>
    </div>

    <div v-if="activeScope === 'conversation'" class="ctx-target-row">
      <label class="ctx-field-label" for="ctx-conv-select">
        Target Conversation
      </label>
      <select
        id="ctx-conv-select"
        v-model="selectedConversationId"
        class="ctx-select"
      >
        <option
          v-for="conv in store.state.conversations"
          :key="conv.id"
          :value="conv.id"
        >
          {{ conv.title || conv.id }}
        </option>
      </select>
    </div>

    <div :class="['ctx-controls-grid', { 'is-disabled': isPipelineDisabled }]">
      <div class="ctx-field">
        <label class="ctx-field-label" for="ctx-steps-input">
          Conversation Steps
        </label>
        <div class="ctx-slider-row">
          <input
            v-model.number="draft.conversationSteps"
            type="range"
            min="1"
            max="200"
            step="1"
            :disabled="isPipelineDisabled"
            class="ctx-slider"
            aria-label="Conversation Steps slider"
          />
          <input
            id="ctx-steps-input"
            v-model.number="draft.conversationSteps"
            type="number"
            min="1"
            max="200"
            :disabled="isPipelineDisabled"
            class="ctx-input ctx-input-compact font-mono"
          />
        </div>
      </div>

      <div class="ctx-field">
        <label class="ctx-field-label" for="ctx-budget-input">
          Token Budget
        </label>
        <div class="ctx-slider-row">
          <input
            v-model.number="draft.tokenBudget"
            type="range"
            min="256"
            max="128000"
            step="128"
            :disabled="isPipelineDisabled"
            class="ctx-slider"
            aria-label="Token Budget slider"
          />
          <input
            id="ctx-budget-input"
            v-model.number="draft.tokenBudget"
            type="number"
            min="256"
            max="128000"
            step="128"
            :disabled="isPipelineDisabled"
            class="ctx-input ctx-input-compact font-mono"
          />
        </div>
      </div>

      <div class="ctx-field ctx-field-wide">
        <span class="ctx-field-label">Compression Strategy</span>
        <div class="ctx-strategy-group">
          <button
            v-for="s in strategies"
            :key="s.value"
            type="button"
            :data-strategy="s.value"
            :disabled="isPipelineDisabled"
            :class="[
              'ctx-strategy-btn',
              { active: draft.compressionStrategy === s.value },
            ]"
            :title="s.desc"
            @click="draft.compressionStrategy = s.value"
          >
            {{ s.label }}
          </button>
        </div>
      </div>

      <div class="ctx-field ctx-field-wide">
        <label class="ctx-switch-row">
          <span class="ctx-switch">
            <input
              id="ctx-incremental-toggle"
              v-model="draft.incrementalCompression"
              type="checkbox"
              class="ctx-switch-input"
              :disabled="isStructuredDisabled"
            />
            <span class="ctx-switch-track"
              ><span class="ctx-switch-thumb"
            /></span>
          </span>
          <span>
            Incremental Compression
            <small v-if="draft.compressionStrategy === 'raw'">
              (unavailable in Raw mode)
            </small>
          </span>
        </label>
      </div>

      <div class="ctx-field ctx-field-wide">
        <span class="ctx-field-label">Preservation Rules</span>
        <div class="ctx-preserve-grid">
          <label class="ctx-switch-row">
            <span class="ctx-switch">
              <input
                id="ctx-preserve-goals"
                v-model="draft.preserveGoals"
                type="checkbox"
                class="ctx-switch-input"
                :disabled="isStructuredDisabled"
              />
              <span class="ctx-switch-track"
                ><span class="ctx-switch-thumb"
              /></span>
            </span>
            <span>Goals</span>
          </label>
          <label class="ctx-switch-row">
            <span class="ctx-switch">
              <input
                id="ctx-preserve-decisions"
                v-model="draft.preserveDecisions"
                type="checkbox"
                class="ctx-switch-input"
                :disabled="isStructuredDisabled"
              />
              <span class="ctx-switch-track"
                ><span class="ctx-switch-thumb"
              /></span>
            </span>
            <span>Decisions</span>
          </label>
          <label class="ctx-switch-row">
            <span class="ctx-switch">
              <input
                id="ctx-preserve-constraints"
                v-model="draft.preserveConstraints"
                type="checkbox"
                class="ctx-switch-input"
                :disabled="isStructuredDisabled"
              />
              <span class="ctx-switch-track"
                ><span class="ctx-switch-thumb"
              /></span>
            </span>
            <span>Constraints</span>
          </label>
          <label class="ctx-switch-row">
            <span class="ctx-switch">
              <input
                id="ctx-preserve-facts"
                v-model="draft.preserveFacts"
                type="checkbox"
                class="ctx-switch-input"
                :disabled="isStructuredDisabled"
              />
              <span class="ctx-switch-track"
                ><span class="ctx-switch-thumb"
              /></span>
            </span>
            <span>Facts</span>
          </label>
        </div>
      </div>
    </div>

    <div class="ctx-mgmt-footer">
      <div class="ctx-effective-summary">
        Effective:
        <code>{{
          resolvedEffective.enabled
            ? resolvedEffective.compressionStrategy
            : "off"
        }}</code>
        · {{ resolvedEffective.conversationSteps }} steps ·
        {{ resolvedEffective.tokenBudget }} tokens
      </div>
      <div class="ctx-actions">
        <span v-if="saveNotice" class="ctx-save-notice">{{ saveNotice }}</span>
        <button
          v-if="hasActiveOverride"
          id="ctx-clear-override-btn"
          type="button"
          class="ctx-btn-secondary"
          :disabled="saving"
          @click="handleClearOverride"
        >
          Reset Override
        </button>
        <button
          id="ctx-save-btn"
          type="button"
          class="ctx-btn-primary"
          :disabled="saving"
          @click="handleSave"
        >
          {{ saving ? "Saving..." : "Save Context Settings" }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ctx-mgmt-card {
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
  border-radius: 12px;
  padding: 16px;
  background: var(--surface-card, rgba(255, 255, 255, 0.03));
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 16px;
}
.ctx-mgmt-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}
.ctx-mgmt-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.ctx-mgmt-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-muted, #9aa4b2);
}
.ctx-master-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.ctx-scope-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.ctx-scope-btn {
  padding: 6px 10px;
  font-size: 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.ctx-scope-btn.active {
  background: var(--accent-soft, rgba(99, 102, 241, 0.18));
  border-color: var(--accent, #6366f1);
  font-weight: 600;
}
.ctx-target-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ctx-select,
.ctx-input {
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.16));
  background: var(--surface-input, rgba(0, 0, 0, 0.2));
  color: inherit;
  font-size: 13px;
}
.ctx-controls-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ctx-controls-grid.is-disabled {
  opacity: 0.6;
}
.ctx-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ctx-field-wide {
  grid-column: span 2;
}
.ctx-field-label {
  font-size: 12px;
  color: var(--text-muted, #9aa4b2);
}
.ctx-strategy-group {
  display: flex;
  gap: 6px;
}
.ctx-strategy-btn {
  flex: 1;
  padding: 6px 10px;
  font-size: 12px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.ctx-strategy-btn.active {
  background: var(--accent-soft, rgba(99, 102, 241, 0.18));
  border-color: var(--accent, #6366f1);
  font-weight: 600;
}
.ctx-preserve-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.ctx-slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ctx-slider {
  flex: 1;
  accent-color: var(--accent, #6366f1);
  cursor: pointer;
}
.ctx-input-compact {
  width: 92px;
  text-align: right;
}
.ctx-switch-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  cursor: pointer;
}
.ctx-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  flex-shrink: 0;
}
.ctx-switch-input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
}
.ctx-switch-track {
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  border: 1px solid rgba(255, 255, 255, 0.2);
  transition:
    background 0.18s ease,
    border-color 0.18s ease;
  display: flex;
  align-items: center;
  padding: 2px;
}
.ctx-switch-thumb {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: #e5e7eb;
  transition: transform 0.18s ease;
}
.ctx-switch-input:checked + .ctx-switch-track {
  background: var(--accent, #6366f1);
  border-color: var(--accent, #6366f1);
}
.ctx-switch-input:checked + .ctx-switch-track .ctx-switch-thumb {
  transform: translateX(16px);
  background: #ffffff;
}
.ctx-switch-input:disabled + .ctx-switch-track {
  opacity: 0.45;
  cursor: not-allowed;
}
.ctx-mgmt-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 8px;
  border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.1));
}
.ctx-effective-summary {
  font-size: 12px;
  color: var(--text-muted, #9aa4b2);
}
.ctx-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ctx-save-notice {
  font-size: 12px;
  color: var(--success, #34d399);
}
.ctx-btn-primary,
.ctx-btn-secondary {
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
}
.ctx-btn-primary {
  background: var(--accent, #6366f1);
  color: #fff;
}
.ctx-btn-secondary {
  background: transparent;
  border-color: var(--border-subtle, rgba(255, 255, 255, 0.2));
  color: inherit;
}
</style>
