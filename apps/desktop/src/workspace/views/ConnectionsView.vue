<script setup lang="ts">
import { ref, reactive, computed, onMounted } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  AIProviderId,
  LocalModelId,
  LocalModelItem,
  ModelParameters,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import ModelUsageDashboard from "../components/ModelUsageDashboard.vue";

const store = useAppStore();

const vaultProvider = ref<"gemini" | "openai" | "anthropic">("gemini");
const vaultApiKey = ref("");
const showVaultKey = ref(false);
const savingVaultKey = ref(false);

const activeInputProvider = ref<string | null>(null);
const newApiKey = ref("");
const showInlineKey = ref(false);
const testingProvider = ref<string | null>(null);
const evaluatingHardware = ref(false);
const confirmRemoveProvider = ref<string | null>(null);

const editingParamKey = ref<string | null>(null);
const paramSaveNotice = ref<string | null>(null);
const paramDraft = reactive<ModelParameters>({
  temperature: 0.7,
  maxTokens: 2048,
  topP: 0.9,
  topK: 40,
  presencePenalty: 0,
  frequencyPenalty: 0,
  repeatPenalty: 1.1,
  contextLength: 8192,
});

const expandedChecks = reactive<Record<string, boolean>>({});

onMounted(() => {
  store.fetchSecrets();
  store.fetchModelManagerState(false);
});

const readyLocalModels = computed(() =>
  store.state.localModels.filter((m) => m.status === "ready"),
);

const activeAgent = computed(
  () =>
    store.state.agents.find((a) => a.id === store.state.activeAgentId) ||
    store.state.agents[0] ||
    null,
);

function getSecretRecord(provider: string) {
  return store.state.secrets.find((s) => s.provider === provider) || null;
}

function getSecretHint(provider: string): string | null {
  return getSecretRecord(provider)?.keyHint || null;
}

function isProviderInCooldown(provider: AIProviderId): boolean {
  const alerts = store.state.modelUsageDashboard?.alerts || [];
  return alerts.some(
    (a) => a.provider === provider && a.severity === "cooldown",
  );
}

async function handleSaveVaultKey() {
  const trimmed = vaultApiKey.value.trim();
  if (trimmed.length < 8) return;
  savingVaultKey.value = true;
  try {
    await store.saveSecret(vaultProvider.value, trimmed);
    vaultApiKey.value = "";
    showVaultKey.value = false;
    await store.testConnection(vaultProvider.value);
    paramSaveNotice.value = `Saved & verified ${vaultProvider.value.toUpperCase()} API key`;
    setTimeout(() => {
      paramSaveNotice.value = null;
    }, 3000);
  } finally {
    savingVaultKey.value = false;
  }
}

function openRotateKeyFor(provider: AIProviderId) {
  if (provider === "local") return;
  vaultProvider.value = provider;
  activeInputProvider.value = provider;
  newApiKey.value = "";
  showInlineKey.value = false;
}

async function handleSwitchToLocalFallback() {
  const ready = readyLocalModels.value[0];
  if (!ready) return;
  await handleUseModelInChat("local", ready.id);
}

async function handleSaveKey(provider: AIProviderId) {
  if (provider === "local" || newApiKey.value.trim().length < 8) return;
  await store.saveSecret(provider, newApiKey.value.trim());
  newApiKey.value = "";
  showInlineKey.value = false;
  activeInputProvider.value = null;
  await store.testConnection(provider);
}

async function handleRemoveKey(provider: string) {
  confirmRemoveProvider.value = null;
  await store.deleteSecret(provider);
  const conn = store.state.modelConnections.find(
    (c) => c.provider === provider,
  );
  if (conn) {
    conn.status = "not_configured";
    conn.errorMessage = undefined;
  }
}

async function handleTest(provider: AIProviderId) {
  if (provider === "local") return;
  testingProvider.value = provider;
  try {
    await store.testConnection(provider);
  } finally {
    testingProvider.value = null;
  }
}

async function handleRefreshHardware() {
  evaluatingHardware.value = true;
  try {
    await store.evaluateHardware();
  } finally {
    evaluatingHardware.value = false;
  }
}

function toggleParamEditor(provider: AIProviderId, modelId: string) {
  if (!modelId) return;
  const key = `${provider}:${modelId}`;
  if (editingParamKey.value === key) {
    editingParamKey.value = null;
    return;
  }
  const current = store.getModelParameters(provider, modelId);
  Object.assign(paramDraft, {
    temperature: current.temperature,
    maxTokens: current.maxTokens,
    topP: current.topP,
    topK: current.topK ?? 40,
    presencePenalty: current.presencePenalty ?? 0,
    frequencyPenalty: current.frequencyPenalty ?? 0,
    repeatPenalty: current.repeatPenalty ?? 1.1,
    contextLength: current.contextLength ?? 8192,
  });
  paramSaveNotice.value = null;
  editingParamKey.value = key;
}

async function handleSaveParameters(
  provider: AIProviderId,
  modelId: string,
  displayName?: string,
) {
  try {
    await store.saveModelConfig(
      provider,
      modelId,
      { ...paramDraft },
      displayName,
    );
    paramSaveNotice.value = `Saved parameters for ${modelId}`;
    setTimeout(() => {
      paramSaveNotice.value = null;
    }, 2500);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleResetParameters(provider: AIProviderId, modelId: string) {
  try {
    await store.resetModelConfig(provider, modelId);
    const defaults = store.getModelParameters(provider, modelId);
    Object.assign(paramDraft, {
      temperature: defaults.temperature,
      maxTokens: defaults.maxTokens,
      topP: defaults.topP,
      topK: defaults.topK ?? 40,
      presencePenalty: defaults.presencePenalty ?? 0,
      frequencyPenalty: defaults.frequencyPenalty ?? 0,
      repeatPenalty: defaults.repeatPenalty ?? 1.1,
      contextLength: defaults.contextLength ?? 8192,
    });
    paramSaveNotice.value = `Reset ${modelId} to defaults`;
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleUseModelInChat(provider: AIProviderId, modelId: string) {
  if (!modelId) return;
  try {
    await store.setChatModel(modelId, provider);
    paramSaveNotice.value = `Active chat model set to ${modelId}`;
    setTimeout(() => {
      paramSaveNotice.value = null;
    }, 2500);
  } catch {
    // ignore
  }
}

async function handleToggleAutoFallback(event: Event) {
  const checked = (event.target as HTMLInputElement).checked;
  try {
    await store.updateModelManagerPreferences({ autoFallbackToLocal: checked });
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handlePreferredFallbackChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value || null;
  try {
    await store.updateModelManagerPreferences({
      preferredFallbackModelId: value,
    });
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleDownloadLocal(model: LocalModelItem) {
  if (!model.eligibility.eligible) return;
  try {
    await store.downloadLocalModel(model.id);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleCancelLocal(modelId: LocalModelId) {
  try {
    await store.cancelLocalModelDownload(modelId);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleDeleteLocal(modelId: LocalModelId) {
  try {
    await store.deleteLocalModel(modelId);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function overallTierLabel(tier?: string): string {
  if (tier === "high") return "High Capability (0.6B & 1.7B Recommended)";
  if (tier === "standard") return "Standard (0.6B & 1.7B Supported)";
  if (tier === "entry") return "Entry Tier (0.6B Supported)";
  return "Below Minimum Requirements";
}

function eligibilityLabel(tier: LocalModelItem["eligibility"]["tier"]): string {
  if (tier === "recommended") return "Recommended";
  if (tier === "compatible") return "Compatible";
  return "Hardware Incompatible";
}
</script>

<template>
  <div class="view-container">
    <div class="section-header">
      <div>
        <h2>Model Manager</h2>
        <p>
          Manage encrypted API keys, monitor real-time token usage &amp; quota
          alerts, tune per-model parameters, evaluate host hardware, and run
          offline Qwen3 models.
        </p>
      </div>
    </div>

    <div
      v-if="store.state.modelManagerError || store.state.authError"
      class="error-strip banner-spacing"
      role="alert"
    >
      {{ store.state.modelManagerError || store.state.authError }}
    </div>

    <div
      v-if="paramSaveNotice || store.state.authNotice"
      class="success-strip banner-spacing"
      role="status"
    >
      {{ paramSaveNotice || store.state.authNotice }}
    </div>

    <!-- Top Horizontal Desktop Workspace: Left (Vault + Fallback + Hardware) | Right (Usage Analytics & Quota) -->
    <div class="mm-top-grid">
      <div class="mm-left-col">
        <!-- Integrated API Key Vault (KMS / AES-256-GCM) -->
        <section
          id="api-key-vault-section"
          class="vault-card"
          aria-label="Unified API Key Vault"
        >
          <div class="vault-header-row">
            <div class="vault-title-block">
              <AppIcon name="secrets" size="16" />
              <div>
                <h3 class="card-subtitle">API Key Vault (AES-256-GCM)</h3>
                <p class="provider-desc">
                  Keys are envelope-encrypted at rest, never logged, and never
                  returned in full to the renderer.
                </p>
              </div>
            </div>
            <span class="vault-count-pill font-mono">
              {{ store.state.secrets.length }} / 3 Providers Linked
            </span>
          </div>

          <form class="vault-quick-form" @submit.prevent="handleSaveVaultKey">
            <select
              id="vault-provider-select"
              v-model="vaultProvider"
              class="model-select"
              aria-label="Select AI Provider for API Key"
              :disabled="savingVaultKey"
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI GPT</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>

            <div class="vault-input-wrap">
              <input
                id="vault-key-input"
                v-model="vaultApiKey"
                :type="showVaultKey ? 'text' : 'password'"
                class="secret-input"
                placeholder="Add or rotate API key (min 8 chars)..."
                autocomplete="off"
                aria-label="API Key Input"
                :disabled="savingVaultKey"
              />
              <button
                id="vault-toggle-visibility-btn"
                type="button"
                class="eye-toggle-btn"
                :title="showVaultKey ? 'Hide input' : 'Show input while typing'"
                :aria-label="
                  showVaultKey ? 'Hide API key input' : 'Show API key input'
                "
                @click="showVaultKey = !showVaultKey"
              >
                <AppIcon :name="showVaultKey ? 'eye-off' : 'eye'" size="14" />
              </button>
            </div>

            <button
              id="vault-save-key-btn"
              type="submit"
              class="btn-primary"
              :disabled="savingVaultKey || vaultApiKey.trim().length < 8"
            >
              {{
                savingVaultKey
                  ? "Encrypting..."
                  : getSecretHint(vaultProvider)
                    ? "Rotate & Verify"
                    : "Save & Verify"
              }}
            </button>
          </form>

          <div v-if="store.state.secrets.length > 0" class="vault-chips-row">
            <div
              v-for="sec in store.state.secrets"
              :key="sec.provider"
              :id="`vault-item-${sec.provider}`"
              class="vault-chip"
            >
              <span class="vault-prov-tag">{{
                sec.provider.toUpperCase()
              }}</span>
              <code class="vault-hint">{{ sec.keyHint }}</code>
              <span class="vault-date">
                {{ new Date(sec.updatedAt).toLocaleDateString() }}
              </span>
              <button
                type="button"
                class="chip-action-btn"
                title="Rotate key"
                @click="openRotateKeyFor(sec.provider)"
              >
                Rotate
              </button>
              <button
                type="button"
                class="chip-action-btn danger"
                title="Delete key"
                @click="confirmRemoveProvider = sec.provider"
              >
                Remove
              </button>
            </div>
          </div>

          <div
            v-if="confirmRemoveProvider"
            class="confirm-delete-strip"
            role="alertdialog"
            aria-label="Confirm API key removal"
          >
            <span>
              Remove stored API key for
              <strong>{{ confirmRemoveProvider.toUpperCase() }}</strong
              >?
            </span>
            <div class="confirm-actions">
              <button
                :id="`confirm-remove-key-${confirmRemoveProvider}`"
                type="button"
                class="btn-danger btn-sm"
                @click="handleRemoveKey(confirmRemoveProvider)"
              >
                Confirm Remove
              </button>
              <button
                type="button"
                class="btn-secondary btn-sm"
                @click="confirmRemoveProvider = null"
              >
                Cancel
              </button>
            </div>
          </div>
        </section>

        <section
          class="fallback-card"
          aria-label="Quota and Key Fallback Policy"
        >
          <div class="fallback-main">
            <div>
              <h3 class="card-subtitle">Automatic Local Fallback</h3>
              <p class="provider-desc">
                Automatically route chat turns to a downloaded Qwen3 model when
                no cloud API key is configured or provider quota (HTTP 429) is
                exceeded.
              </p>
            </div>
            <label class="toggle-label">
              <input
                id="auto-fallback-toggle"
                type="checkbox"
                :checked="store.state.modelPreferences.autoFallbackToLocal"
                @change="handleToggleAutoFallback"
              />
              <span>{{
                store.state.modelPreferences.autoFallbackToLocal
                  ? "Enabled"
                  : "Disabled"
              }}</span>
            </label>
          </div>

          <div
            v-if="store.state.modelPreferences.autoFallbackToLocal"
            class="fallback-target-row"
          >
            <label for="fallback-model-select" class="model-label"
              >Preferred Fallback Model:</label
            >
            <select
              id="fallback-model-select"
              class="model-select"
              :value="
                store.state.modelPreferences.preferredFallbackModelId || ''
              "
              @change="handlePreferredFallbackChange"
            >
              <option value="">Auto (First Ready Qwen3 Model)</option>
              <option
                v-for="lm in readyLocalModels"
                :key="lm.id"
                :value="lm.id"
              >
                {{ lm.displayName }}
              </option>
            </select>
            <span v-if="readyLocalModels.length === 0" class="hint-muted">
              Download Qwen3-0.6B or Qwen3-1.7B below to activate offline
              fallback.
            </span>
          </div>
        </section>

        <!-- Host Hardware Evaluation Card -->
        <section
          v-if="store.state.hardwareReport"
          id="hardware-eval-card"
          class="hardware-card"
          aria-label="Host Hardware Compatibility Report"
        >
          <div class="provider-header-row hw-header-between">
            <h3 class="card-subtitle">Host Hardware Readiness</h3>
            <div class="hw-header-actions">
              <span
                :class="[
                  'status-badge',
                  store.state.hardwareReport.overallTier === 'insufficient'
                    ? 'status-incompatible'
                    : 'status-ready',
                ]"
              >
                {{ overallTierLabel(store.state.hardwareReport.overallTier) }}
              </span>
              <button
                id="refresh-hardware-btn"
                type="button"
                class="btn-secondary btn-sm"
                :disabled="evaluatingHardware"
                @click="handleRefreshHardware"
              >
                <AppIcon name="refresh" size="12" />
                <span>{{
                  evaluatingHardware ? "Evaluating..." : "Re-evaluate"
                }}</span>
              </button>
            </div>
          </div>

          <div class="hw-metrics-grid">
            <div class="hw-metric">
              <span class="hw-k">CPU</span>
              <span class="hw-v"
                >{{ store.state.hardwareReport.cpu.logicalCores }} cores ({{
                  store.state.hardwareReport.cpu.arch
                }})</span
              >
            </div>
            <div class="hw-metric">
              <span class="hw-k">System RAM</span>
              <span class="hw-v"
                >{{ store.state.hardwareReport.memory.availableGb }} GB free /
                {{ store.state.hardwareReport.memory.totalGb }} GB</span
              >
            </div>
            <div class="hw-metric">
              <span class="hw-k">Disk Space</span>
              <span class="hw-v"
                >{{ store.state.hardwareReport.storage.freeGb }} GB free</span
              >
            </div>
            <div class="hw-metric">
              <span class="hw-k">Accelerator</span>
              <span class="hw-v"
                >{{ store.state.hardwareReport.gpu.name }} ({{
                  store.state.hardwareReport.accelerator.toUpperCase()
                }})</span
              >
            </div>
          </div>
        </section>
      </div>

      <div class="mm-right-col">
        <!-- Real-Time Usage Dashboard, Charts & Quota Limit Alerts -->
        <ModelUsageDashboard
          @rotate-key="openRotateKeyFor"
          @switch-local="handleSwitchToLocalFallback"
        />
      </div>
    </div>

    <!-- Section 1: Cloud AI Providers -->
    <h3 class="group-heading">Cloud AI Providers &amp; Parameters</h3>
    <div class="providers-list">
      <div
        v-for="conn in store.state.modelConnections"
        :key="conn.provider"
        class="provider-card"
      >
        <div class="provider-main">
          <div class="provider-info">
            <div class="provider-header-row">
              <h3 class="provider-name">{{ conn.displayName }}</h3>
              <span
                :class="[
                  'status-badge',
                  isProviderInCooldown(conn.provider)
                    ? 'status-incompatible'
                    : getSecretHint(conn.provider)
                      ? 'status-ready'
                      : 'status-not-configured',
                ]"
              >
                {{
                  isProviderInCooldown(conn.provider)
                    ? "Quota Cooldown"
                    : getSecretHint(conn.provider)
                      ? conn.status === "ready"
                        ? "Ready"
                        : conn.status === "error"
                          ? "Error"
                          : "Configured"
                      : "Not Configured"
                }}
              </span>
            </div>

            <p class="provider-desc">
              <span v-if="getSecretHint(conn.provider)">
                Key active: <code>{{ getSecretHint(conn.provider) }}</code>
                <template v-if="getSecretRecord(conn.provider)?.updatedAt">
                  &middot; Updated
                  {{
                    new Date(
                      getSecretRecord(conn.provider)!.updatedAt,
                    ).toLocaleDateString()
                  }}
                </template>
              </span>
              <span v-else>
                No API key installed. Add a key or rely on local Qwen3 offline
                models.
              </span>
            </p>
          </div>

          <div class="provider-actions">
            <template v-if="getSecretHint(conn.provider)">
              <button
                :id="`test-conn-${conn.provider}`"
                class="btn-secondary"
                :disabled="testingProvider === conn.provider"
                @click="handleTest(conn.provider)"
              >
                {{
                  testingProvider === conn.provider
                    ? "Testing..."
                    : "Test Connection"
                }}
              </button>
              <button
                :id="`rotate-key-${conn.provider}`"
                type="button"
                class="btn-secondary"
                @click="
                  activeInputProvider =
                    activeInputProvider === conn.provider ? null : conn.provider
                "
              >
                {{
                  activeInputProvider === conn.provider
                    ? "Cancel"
                    : "Rotate Key"
                }}
              </button>
              <button
                :id="`remove-conn-${conn.provider}`"
                class="btn-danger"
                @click="handleRemoveKey(conn.provider)"
              >
                Remove
              </button>
            </template>
            <template v-else>
              <button
                :id="`add-key-${conn.provider}`"
                class="btn-primary"
                @click="
                  activeInputProvider =
                    activeInputProvider === conn.provider ? null : conn.provider
                "
              >
                {{
                  activeInputProvider === conn.provider
                    ? "Cancel"
                    : "Configure Key"
                }}
              </button>
            </template>
          </div>
        </div>

        <!-- Input drawer if configuring or rotating key -->
        <div
          v-if="activeInputProvider === conn.provider"
          class="key-input-drawer"
        >
          <label class="input-label">
            {{
              getSecretHint(conn.provider)
                ? `Rotate ${conn.displayName} API Key`
                : `Enter ${conn.displayName} API Key`
            }}
          </label>
          <div class="input-row">
            <div class="vault-input-wrap">
              <input
                v-model="newApiKey"
                :type="showInlineKey ? 'text' : 'password'"
                class="secret-input"
                placeholder="Paste secret API key (min 8 chars)..."
                autocomplete="off"
              />
              <button
                type="button"
                class="eye-toggle-btn"
                :aria-label="showInlineKey ? 'Hide key' : 'Show key'"
                @click="showInlineKey = !showInlineKey"
              >
                <AppIcon :name="showInlineKey ? 'eye-off' : 'eye'" size="14" />
              </button>
            </div>
            <button
              class="btn-primary"
              :disabled="newApiKey.trim().length < 8"
              @click="handleSaveKey(conn.provider)"
            >
              {{ getSecretHint(conn.provider) ? "Update Key" : "Save Key" }}
            </button>
          </div>
        </div>

        <!-- Model selector & per-model parameter tuning -->
        <div
          v-if="conn.availableModels.length > 0 || conn.selectedModel"
          class="model-select-row"
        >
          <label class="model-label">Model:</label>
          <select v-model="conn.selectedModel" class="model-select">
            <option v-for="m in conn.availableModels" :key="m" :value="m">
              {{ m }}
            </option>
          </select>
          <button
            v-if="conn.selectedModel"
            :id="`tune-params-${conn.provider}`"
            type="button"
            class="btn-secondary btn-sm"
            @click="toggleParamEditor(conn.provider, conn.selectedModel)"
          >
            {{
              editingParamKey === `${conn.provider}:${conn.selectedModel}`
                ? "Close Parameters"
                : "Tune Parameters"
            }}
          </button>
          <button
            v-if="conn.selectedModel"
            type="button"
            class="btn-secondary btn-sm"
            @click="handleUseModelInChat(conn.provider, conn.selectedModel)"
          >
            {{
              activeAgent?.preferredModel === conn.selectedModel &&
              activeAgent?.preferredProvider === conn.provider
                ? "Active in Chat"
                : "Set Active"
            }}
          </button>
        </div>

        <!-- Per-Model Parameter Customization Drawer -->
        <div
          v-if="
            conn.selectedModel &&
            editingParamKey === `${conn.provider}:${conn.selectedModel}`
          "
          :id="`params-drawer-${conn.provider}`"
          class="params-drawer"
        >
          <div class="params-grid">
            <div class="param-field">
              <label class="param-label"
                >Temperature ({{ paramDraft.temperature }})</label
              >
              <input
                v-model.number="paramDraft.temperature"
                type="range"
                min="0"
                max="2"
                step="0.05"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Max Tokens</label>
              <input
                v-model.number="paramDraft.maxTokens"
                type="number"
                min="64"
                max="131072"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Top-P ({{ paramDraft.topP }})</label>
              <input
                v-model.number="paramDraft.topP"
                type="range"
                min="0.05"
                max="1"
                step="0.05"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Top-K</label>
              <input
                v-model.number="paramDraft.topK"
                type="number"
                min="1"
                max="200"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Presence Penalty</label>
              <input
                v-model.number="paramDraft.presencePenalty"
                type="number"
                min="-2"
                max="2"
                step="0.1"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Frequency Penalty</label>
              <input
                v-model.number="paramDraft.frequencyPenalty"
                type="number"
                min="-2"
                max="2"
                step="0.1"
                class="param-input"
              />
            </div>
          </div>
          <div class="params-actions">
            <button
              :id="`save-params-${conn.provider}`"
              type="button"
              class="btn-primary btn-sm"
              @click="handleSaveParameters(conn.provider, conn.selectedModel)"
            >
              Save Parameters
            </button>
            <button
              type="button"
              class="btn-secondary btn-sm"
              @click="handleResetParameters(conn.provider, conn.selectedModel)"
            >
              Reset Defaults
            </button>
          </div>
        </div>

        <!-- Error notification if any -->
        <div v-if="conn.errorMessage" class="error-strip">
          {{ conn.errorMessage }}
        </div>
      </div>
    </div>

    <!-- Section 2: Hardware Evaluation & Local Qwen3 Models -->
    <div class="section-subheader">
      <div>
        <h3 class="group-heading">
          Local Offline Models (Qwen3) &amp; Hardware Gate
        </h3>
        <p class="provider-desc">
          Hardware compatibility is verified before downloading local GGUF
          weights.
        </p>
      </div>
    </div>

    <!-- Local Qwen3 Model Cards -->
    <div class="local-models-grid">
      <div
        v-for="model in store.state.localModels"
        :key="model.id"
        :id="`local-model-card-${model.id}`"
        class="provider-card"
      >
        <div class="provider-main">
          <div class="provider-info">
            <div class="provider-header-row">
              <h3 class="provider-name">{{ model.displayName }}</h3>
              <span
                :class="[
                  'status-badge',
                  model.eligibility.tier === 'incompatible'
                    ? 'status-incompatible'
                    : model.status === 'ready'
                      ? 'status-ready'
                      : 'status-not-configured',
                ]"
              >
                {{
                  model.status === "ready"
                    ? "Installed & Ready"
                    : eligibilityLabel(model.eligibility.tier)
                }}
              </span>
            </div>

            <p class="provider-desc">
              Quantization: <code>{{ model.quantization }}</code> &middot; Size:
              <code>{{ formatBytes(model.sizeBytes) }}</code> &middot; Min RAM:
              <code>{{ model.requirements.minRamGb }} GB</code> &middot; Min
              Disk: <code>{{ model.requirements.minDiskGb }} GB</code>
              <template v-if="model.eligibility.eligible">
                &middot; Est. ~{{ model.eligibility.estimatedTokensPerSec }}
                tok/s
              </template>
            </p>
          </div>

          <div class="provider-actions">
            <template
              v-if="
                model.status === 'downloading' || model.status === 'verifying'
              "
            >
              <button
                :id="`cancel-local-${model.id}`"
                type="button"
                class="btn-danger"
                @click="handleCancelLocal(model.id)"
              >
                Cancel Download
              </button>
            </template>
            <template v-else-if="model.status === 'ready'">
              <button
                :id="`activate-local-${model.id}`"
                type="button"
                class="btn-primary"
                @click="handleUseModelInChat('local', model.id)"
              >
                {{
                  activeAgent?.preferredProvider === "local" &&
                  activeAgent?.preferredModel === model.id
                    ? "Active in Chat"
                    : "Use in Chat"
                }}
              </button>
              <button
                :id="`tune-params-local-${model.id}`"
                type="button"
                class="btn-secondary"
                @click="toggleParamEditor('local', model.id)"
              >
                Parameters
              </button>
              <button
                :id="`delete-local-${model.id}`"
                type="button"
                class="btn-danger"
                @click="handleDeleteLocal(model.id)"
              >
                Delete
              </button>
            </template>
            <template v-else>
              <button
                :id="`download-local-${model.id}`"
                type="button"
                class="btn-primary"
                :disabled="!model.eligibility.eligible"
                @click="handleDownloadLocal(model)"
              >
                {{
                  model.eligibility.eligible
                    ? "Download Model"
                    : "Hardware Not Eligible"
                }}
              </button>
            </template>
          </div>
        </div>

        <!-- Download Progress Bar -->
        <div
          v-if="model.status === 'downloading' || model.status === 'verifying'"
          class="download-progress-box"
        >
          <div class="progress-meta">
            <span>
              {{
                model.status === "verifying"
                  ? "Verifying GGUF integrity..."
                  : `Downloading ${formatBytes(model.downloadedBytes)} / ${formatBytes(model.sizeBytes)}`
              }}
            </span>
            <span>{{ model.percent }}%</span>
          </div>
          <div
            class="progress-track"
            role="progressbar"
            :aria-valuenow="model.percent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="progress-fill"
              :style="{ width: `${model.percent}%` }"
            ></div>
          </div>
        </div>

        <!-- Hardware Blocking Reasons or Warnings -->
        <div
          v-if="
            !model.eligibility.eligible &&
            model.eligibility.blockingReasons.length > 0
          "
          class="error-strip"
        >
          <strong>Cannot download:</strong>
          {{ model.eligibility.blockingReasons.join(" • ") }}
        </div>
        <div
          v-else-if="model.eligibility.warnings.length > 0"
          class="warning-strip"
        >
          {{ model.eligibility.warnings.join(" ") }}
        </div>

        <div v-if="model.errorMessage" class="error-strip">
          {{ model.errorMessage }}
        </div>

        <!-- Toggleable Hardware Check Details -->
        <div
          v-if="model.eligibility.checks.length > 0"
          class="checks-toggle-row"
        >
          <button
            type="button"
            class="link-btn"
            @click="expandedChecks[model.id] = !expandedChecks[model.id]"
          >
            {{
              expandedChecks[model.id]
                ? "Hide Hardware Checks"
                : "Inspect Hardware Checks"
            }}
          </button>
        </div>
        <div v-if="expandedChecks[model.id]" class="checks-grid">
          <div
            v-for="chk in model.eligibility.checks"
            :key="chk.metric"
            :class="['check-pill', chk.passed ? 'check-pass' : 'check-fail']"
          >
            <span class="check-title">{{ chk.label }}</span>
            <span class="check-detail"
              >{{ chk.actual }} (req {{ chk.required }})</span
            >
          </div>
        </div>

        <!-- Local Model Parameters Editor -->
        <div
          v-if="editingParamKey === `local:${model.id}`"
          :id="`params-drawer-local-${model.id}`"
          class="params-drawer"
        >
          <div class="params-grid">
            <div class="param-field">
              <label class="param-label"
                >Temperature ({{ paramDraft.temperature }})</label
              >
              <input
                v-model.number="paramDraft.temperature"
                type="range"
                min="0"
                max="2"
                step="0.05"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Max Tokens</label>
              <input
                v-model.number="paramDraft.maxTokens"
                type="number"
                min="64"
                max="32768"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Top-P ({{ paramDraft.topP }})</label>
              <input
                v-model.number="paramDraft.topP"
                type="range"
                min="0.05"
                max="1"
                step="0.05"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Top-K</label>
              <input
                v-model.number="paramDraft.topK"
                type="number"
                min="1"
                max="200"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Repeat Penalty</label>
              <input
                v-model.number="paramDraft.repeatPenalty"
                type="number"
                min="0.5"
                max="2"
                step="0.05"
                class="param-input"
              />
            </div>
            <div class="param-field">
              <label class="param-label">Context Length</label>
              <input
                v-model.number="paramDraft.contextLength"
                type="number"
                min="512"
                max="32768"
                step="512"
                class="param-input"
              />
            </div>
          </div>
          <div class="params-actions">
            <button
              :id="`save-params-local-${model.id}`"
              type="button"
              class="btn-primary btn-sm"
              @click="
                handleSaveParameters('local', model.id, model.displayName)
              "
            >
              Save Parameters
            </button>
            <button
              type="button"
              class="btn-secondary btn-sm"
              @click="handleResetParameters('local', model.id)"
            >
              Reset Defaults
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.view-container {
  width: 100%;
  max-width: min(1440px, 100%);
  margin: 0 auto;
  padding: clamp(18px, 3vw, 32px) clamp(14px, 2.5vw, 28px);
  box-sizing: border-box;
  min-width: 0;
}

.mm-top-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  margin-bottom: 20px;
}

@media (min-width: 1080px) {
  .mm-top-grid {
    grid-template-columns: minmax(340px, 0.88fr) minmax(0, 1.42fr);
  }
}

.mm-left-col,
.mm-right-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.hw-header-between {
  justify-content: space-between;
  width: 100%;
}

.hw-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.vault-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 18px 20px;
  margin-bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vault-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.vault-title-block {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-primary);
}

.vault-count-pill {
  font-size: 0.74rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--bg-surface);
  color: var(--text-secondary);
}

.vault-quick-form {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.vault-input-wrap {
  position: relative;
  flex: 1 1 220px;
  display: flex;
  align-items: center;
}

.vault-input-wrap .secret-input {
  width: 100%;
  padding-right: 34px;
}

.eye-toggle-btn {
  position: absolute;
  right: 6px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  padding: 4px;
}

.eye-toggle-btn:hover {
  color: var(--text-primary);
}

.vault-chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.vault-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-surface);
  font-size: 0.78rem;
}

.vault-prov-tag {
  font-weight: 700;
  font-size: 0.7rem;
  color: var(--accent-indigo);
}

.vault-hint {
  font-family: var(--font-family-mono);
  color: var(--accent-cyan);
}

.vault-date {
  font-size: 0.72rem;
  color: var(--text-muted);
}

.chip-action-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
  padding: 2px 5px;
  border-radius: 4px;
}

.chip-action-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.chip-action-btn.danger {
  color: var(--accent-danger);
}

.confirm-delete-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  font-size: 0.82rem;
}

.confirm-actions {
  display: flex;
  gap: 8px;
}

.section-header {
  margin-bottom: 20px;
}

.section-header h2 {
  font-size: clamp(1.35rem, 3vw, 1.8rem);
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 6px;
}

.section-header p {
  color: var(--text-secondary);
}

.section-subheader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 28px;
  margin-bottom: 12px;
}

.group-heading {
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 18px 0 10px;
}

.section-subheader .group-heading {
  margin: 0 0 4px;
}

.banner-spacing {
  margin-bottom: 14px;
}

.security-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 18px;
  background: var(--bg-card);
  border-radius: var(--radius-md);
  margin-bottom: 16px;
  color: var(--text-secondary);
  font-size: 0.85rem;
}

.fallback-card,
.hardware-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 18px 20px;
  margin-bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.fallback-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.card-subtitle {
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.toggle-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}

.fallback-target-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.hint-muted {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.hw-metrics-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 10px;
}

.hw-metric {
  background: var(--bg-surface);
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.hw-k {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
}

.hw-v {
  font-size: 0.84rem;
  font-weight: 600;
  color: var(--text-primary);
}

.providers-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
  gap: 16px;
  align-items: start;
}

.local-models-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr));
  gap: 16px;
  align-items: start;
}

.provider-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.provider-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.provider-header-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.provider-name {
  font-size: 1.15rem;
  font-weight: 600;
  color: var(--text-primary);
}

.status-badge {
  font-size: 0.75rem;
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.status-ready {
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}

.status-not-configured {
  background: rgba(119, 124, 134, 0.15);
  color: var(--text-muted);
}

.status-incompatible {
  background: rgba(239, 68, 68, 0.14);
  color: var(--accent-danger);
}

.provider-desc {
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.provider-desc code {
  font-family: var(--font-family-mono);
  color: var(--accent-cyan);
}

.provider-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.btn-primary {
  padding: 8px 16px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-size: 0.85rem;
  font-weight: 600;
  transition: all var(--transition-fast);
}

.btn-primary:hover:not(:disabled) {
  opacity: 0.9;
}

.btn-primary:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  background: var(--bg-surface);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 500;
}

.btn-sm {
  padding: 6px 12px;
  font-size: 0.8rem;
}

.btn-danger {
  padding: 8px 14px;
  background: rgba(239, 68, 68, 0.1);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--accent-danger);
  font-size: 0.85rem;
}

.key-input-drawer,
.params-drawer {
  padding: 16px;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.input-label,
.param-label {
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.input-row {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.secret-input,
.param-input {
  flex: 1;
  padding: 8px 12px;
  background: var(--bg-primary);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-family: var(--font-family-mono);
  font-size: 0.85rem;
}

.params-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}

.param-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.params-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.model-select-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding-top: 8px;
}

.model-label {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.model-select {
  padding: 6px 12px;
  background: var(--bg-surface);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-family: var(--font-family-mono);
  font-size: 0.85rem;
}

.download-progress-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.progress-meta {
  display: flex;
  justify-content: space-between;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.progress-track {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--bg-surface);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: var(--accent-cyan);
  transition: width 0.25s ease;
}

.checks-toggle-row {
  display: flex;
}

.link-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 0.8rem;
  color: var(--accent-cyan);
  cursor: pointer;
}

.checks-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}

.check-pill {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.78rem;
}

.check-pass {
  background: rgba(16, 185, 129, 0.1);
  color: #10b981;
}

.check-fail {
  background: rgba(239, 68, 68, 0.1);
  color: var(--accent-danger);
}

.check-title {
  font-weight: 600;
}

.error-strip {
  padding: 8px 12px;
  background: rgba(239, 68, 68, 0.1);
  color: var(--accent-danger);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
}

.warning-strip {
  padding: 8px 12px;
  background: rgba(245, 158, 11, 0.12);
  color: #d97706;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
}

.success-strip {
  padding: 8px 12px;
  background: rgba(16, 185, 129, 0.12);
  color: #10b981;
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
}
</style>
