<script setup lang="ts">
import { ref, reactive, computed, onMounted } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  AIProviderId,
  HuggingFaceGgufFile,
  LocalModelItem,
  ModelParameters,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import LocalModelResourceDashboard from "../components/LocalModelResourceDashboard.vue";
import ModelUsageDashboard from "../components/ModelUsageDashboard.vue";
import ContextManagementPanel from "../components/ContextManagementPanel.vue";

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

const activeZone = ref<"all" | "api" | "local" | "usage" | "context">("all");
const expandedChecks = reactive<Record<string, boolean>>({});
const configParamModelKey = ref<string>("");
const hfRepoInput = ref("");
const hfLookupLoading = ref(false);
const hfResolvedRepoId = ref<string | null>(null);
const hfGgufFiles = ref<HuggingFaceGgufFile[]>([]);
const hfSelectedFilename = ref("");
const hfDownloading = ref(false);
const hfError = ref<string | null>(null);

async function handleLookupHuggingFace() {
  const raw = hfRepoInput.value.trim();
  if (!raw) return;
  hfLookupLoading.value = true;
  hfError.value = null;
  hfResolvedRepoId.value = null;
  hfGgufFiles.value = [];
  hfSelectedFilename.value = "";
  try {
    const res = await store.lookupHuggingFaceModel(raw);
    if (res && res.files.length > 0) {
      hfResolvedRepoId.value = res.repoId;
      hfGgufFiles.value = res.files;
      const preferred =
        res.files.find((f) => /q4_k_m/i.test(f.filename)) || res.files[0]!;
      hfSelectedFilename.value = preferred.filename;
    }
  } catch (err: any) {
    hfError.value = err?.message || "Failed to look up HuggingFace repository.";
  } finally {
    hfLookupLoading.value = false;
  }
}

async function handleDownloadHuggingFace() {
  if (!hfResolvedRepoId.value || !hfSelectedFilename.value) return;
  const file = hfGgufFiles.value.find(
    (f) => f.filename === hfSelectedFilename.value,
  );
  hfDownloading.value = true;
  hfError.value = null;
  try {
    await store.downloadHuggingFaceModel({
      repoId: hfResolvedRepoId.value,
      filename: hfSelectedFilename.value,
      sizeBytes: file?.sizeBytes ?? undefined,
      shardFiles: file?.shardFiles,
      configFiles: file?.configFiles,
    });
    paramSaveNotice.value = `Started downloading ${hfSelectedFilename.value}`;
    setTimeout(() => {
      paramSaveNotice.value = null;
    }, 3000);
  } catch (err: any) {
    hfError.value =
      err?.message || "Failed to start HuggingFace model download.";
  } finally {
    hfDownloading.value = false;
  }
}

const configurableModels = computed(() => {
  const list: Array<{
    key: string;
    label: string;
    provider: AIProviderId;
    modelId: string;
    displayName: string;
  }> = [];
  for (const conn of store.state.modelConnections) {
    if (conn.selectedModel) {
      list.push({
        key: `${conn.provider}:${conn.selectedModel}`,
        label: `${conn.displayName} — ${conn.selectedModel}`,
        provider: conn.provider,
        modelId: conn.selectedModel,
        displayName: conn.selectedModel,
      });
    }
    for (const m of conn.availableModels || []) {
      if (m !== conn.selectedModel) {
        list.push({
          key: `${conn.provider}:${m}`,
          label: `${conn.displayName} — ${m}`,
          provider: conn.provider,
          modelId: m,
          displayName: m,
        });
      }
    }
  }
  for (const lm of store.state.localModels) {
    list.push({
      key: `local:${lm.id}`,
      label: `Local — ${lm.displayName}`,
      provider: "local",
      modelId: lm.id,
      displayName: lm.displayName,
    });
  }
  return list;
});

const selectedConfigModel = computed(
  () =>
    configurableModels.value.find((m) => m.key === configParamModelKey.value) ||
    configurableModels.value[0] ||
    null,
);

function selectConfigParamModel(key: string) {
  configParamModelKey.value = key;
  const target = configurableModels.value.find((m) => m.key === key);
  if (!target) return;
  const current = store.getModelParameters(target.provider, target.modelId);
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
}

onMounted(() => {
  store.fetchSecrets();
  store.fetchModelManagerState(false);
  if (configurableModels.value.length > 0 && !configParamModelKey.value) {
    selectConfigParamModel(configurableModels.value[0]!.key);
  }
});

const readyLocalModels = computed(() =>
  store.state.localModels.filter((m) => m.status === "ready"),
);

const hfSelectedFile = computed(
  () =>
    hfGgufFiles.value.find((f) => f.filename === hfSelectedFilename.value) ||
    null,
);

const safetensorsRuntimeMissing = computed(() => {
  const caps = store.state.localResourceTelemetry?.runtime?.localCapabilities;
  return caps ? !caps.safetensorsReady : false;
});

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

async function handleCancelLocal(modelId: string) {
  try {
    await store.cancelLocalModelDownload(modelId);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleDeactivateLocal(modelId: string) {
  try {
    await store.deactivateLocalModel(modelId);
    paramSaveNotice.value = `Deactivated ${modelId} and released RAM`;
    setTimeout(() => {
      paramSaveNotice.value = null;
    }, 2500);
  } catch {
    // Error is already surfaced via store.state.modelManagerError
  }
}

async function handleDeleteLocal(modelId: string) {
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
    <div class="section-header mm-header-row">
      <div>
        <h2>Model Manager</h2>
        <p>
          Organized into two zones: Cloud API Keys &amp; Usage Analytics, and
          Local Offline Models &amp; Live Hardware Telemetry.
        </p>
      </div>

      <nav
        id="mm-zone-nav"
        class="mm-zone-tabs"
        aria-label="Model Manager Section Filter"
      >
        <button
          id="mm-zone-tab-all"
          type="button"
          :class="['mm-zone-tab', { active: activeZone === 'all' }]"
          @click="activeZone = 'all'"
        >
          All Zones
        </button>
        <button
          id="mm-zone-tab-api"
          type="button"
          :class="['mm-zone-tab', { active: activeZone === 'api' }]"
          @click="activeZone = 'api'"
        >
          <span>API Keys &amp; Cloud</span>
          <span class="zone-tab-pill font-mono"
            >{{ store.state.secrets.length }}/3</span
          >
        </button>
        <button
          id="mm-zone-tab-local"
          type="button"
          :class="['mm-zone-tab', { active: activeZone === 'local' }]"
          @click="activeZone = 'local'"
        >
          <span>Local Models</span>
          <span class="zone-tab-pill font-mono">{{
            readyLocalModels.length
          }}</span>
        </button>
        <button
          id="mm-zone-tab-usage"
          type="button"
          :class="['mm-zone-tab', { active: activeZone === 'usage' }]"
          @click="activeZone = 'usage'"
        >
          <span>Usage &amp; Telemetry</span>
        </button>
        <button
          id="mm-zone-tab-context"
          type="button"
          :class="['mm-zone-tab', { active: activeZone === 'context' }]"
          @click="activeZone = 'context'"
        >
          <span>Configurations</span>
        </button>
      </nav>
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

    <!-- ================================================================ -->
    <!-- ZONE 1: API KEYS, CLOUD PROVIDERS & USAGE ANALYTICS               -->
    <!-- ================================================================ -->
    <section
      v-if="activeZone === 'all' || activeZone === 'api'"
      id="zone-api-key"
      class="mm-zone-section zone-cloud"
      aria-label="Zone 1: API Keys and Cloud Providers"
    >
      <div class="mm-zone-header">
        <div class="mm-zone-title-wrap">
          <span class="zone-kicker zone-kicker-cloud font-mono"
            >ZONE 01 · API KEY &amp; CLOUD</span
          >
          <h3 class="zone-heading">
            Encrypted API Key Vault &amp; Cloud Providers
          </h3>
          <p class="zone-subtitle">
            Manage AES-256-GCM encrypted keys, test provider connectivity, and
            choose your active Cloud model.
          </p>
        </div>
        <span class="vault-count-pill font-mono">
          {{ store.state.secrets.length }} / 3 Providers Linked
        </span>
      </div>

      <!-- Integrated API Key Vault (Full-width structured bar) -->
      <section
        id="api-key-vault-section"
        class="vault-card vault-card-full"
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
            {{ store.state.secrets.length }} / 3 Linked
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
            <span class="vault-prov-tag">{{ sec.provider.toUpperCase() }}</span>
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

      <!-- Cloud AI Providers -->
      <h4 class="group-heading">Cloud AI Providers</h4>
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
                    getSecretHint(conn.provider)
                      ? 'status-ready'
                      : 'status-not-configured',
                  ]"
                >
                  {{
                    getSecretHint(conn.provider)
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
                      activeInputProvider === conn.provider
                        ? null
                        : conn.provider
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
                      activeInputProvider === conn.provider
                        ? null
                        : conn.provider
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
                  <AppIcon
                    :name="showInlineKey ? 'eye-off' : 'eye'"
                    size="14"
                  />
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

          <!-- Error notification if any -->
          <div v-if="conn.errorMessage" class="error-strip">
            {{ conn.errorMessage }}
          </div>
        </div>
      </div>
    </section>

    <!-- ================================================================ -->
    <!-- ZONE 3: DEDICATED USAGE & TELEMETRY DASHBOARD                    -->
    <!-- ================================================================ -->
    <section
      v-if="activeZone === 'usage'"
      id="zone-usage-telemetry"
      class="mm-zone-section"
      aria-label="Usage and Token Telemetry"
    >
      <div class="mm-zone-header">
        <div class="mm-zone-title-wrap">
          <span class="zone-kicker font-mono"
            >ZONE 03 · USAGE &amp; TELEMETRY</span
          >
          <h3 class="zone-heading">Real-Time Usage &amp; Token Consumption</h3>
          <p class="zone-sub">
            Monitor token usage across Cloud and Local Qwen3 models with
            per-model breakdowns and recent request logs.
          </p>
        </div>
      </div>
      <ModelUsageDashboard />
    </section>

    <!-- ================================================================ -->
    <!-- ZONE 4: DEDICATED CONFIGURATIONS (MODEL PARAMETERS & CONTEXT)    -->
    <!-- ================================================================ -->
    <section
      v-if="activeZone === 'context'"
      id="zone-context-management"
      class="mm-zone-section"
      aria-label="Model Configurations and Context Management"
    >
      <div class="mm-zone-header">
        <div class="mm-zone-title-wrap">
          <span class="zone-kicker font-mono">ZONE 04 · CONFIGURATIONS</span>
          <h3 class="zone-heading">
            Model Parameters &amp; Context Management
          </h3>
          <p class="zone-sub">
            Tune per-model inference parameters and configure context
            extraction, token budgets, and compression strategies.
          </p>
        </div>
      </div>

      <!-- Model Parameters Card (moved from API Keys & Cloud zone) -->
      <section
        v-if="selectedConfigModel"
        id="configurations-model-params"
        class="params-drawer"
        style="margin-bottom: 16px"
        aria-label="Model Inference Parameters"
      >
        <div
          style="
            display: flex;
            justify-content: space-between;
            align-items: center;
            gap: 12px;
            flex-wrap: wrap;
            margin-bottom: 12px;
          "
        >
          <div>
            <h4 style="margin: 0; font-size: 14px; font-weight: 600">
              Model Inference Parameters
            </h4>
            <p style="margin: 2px 0 0; font-size: 12px; opacity: 0.7">
              Select a Cloud or Local model to customize generation parameters.
            </p>
          </div>
          <select
            id="config-param-model-select"
            :value="selectedConfigModel.key"
            class="param-input"
            style="min-width: 240px"
            @change="
              selectConfigParamModel(($event.target as HTMLSelectElement).value)
            "
          >
            <option v-for="m in configurableModels" :key="m.key" :value="m.key">
              {{ m.label }}
            </option>
          </select>
        </div>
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
            id="save-config-params-btn"
            type="button"
            class="btn-primary btn-sm"
            @click="
              handleSaveParameters(
                selectedConfigModel.provider,
                selectedConfigModel.modelId,
                selectedConfigModel.displayName,
              )
            "
          >
            Save Parameters
          </button>
          <button
            type="button"
            class="btn-secondary btn-sm"
            @click="
              handleResetParameters(
                selectedConfigModel.provider,
                selectedConfigModel.modelId,
              )
            "
          >
            Reset Defaults
          </button>
        </div>
      </section>

      <ContextManagementPanel />
    </section>

    <!-- ================================================================ -->
    <!-- ZONE 2: LOCAL MODELS, HARDWARE READINESS & REAL-TIME TELEMETRY    -->
    <!-- ================================================================ -->
    <section
      v-if="activeZone === 'all' || activeZone === 'local'"
      id="zone-local-model"
      class="mm-zone-section zone-local"
      aria-label="Zone 2: Local Models and Live Hardware Telemetry"
    >
      <div class="mm-zone-header">
        <div class="mm-zone-title-wrap">
          <span class="zone-kicker zone-kicker-local font-mono"
            >ZONE 02 · LOCAL MODELS &amp; HARDWARE</span
          >
          <h3 class="zone-heading">
            Offline Qwen3 Models, Hardware Gate &amp; Real-Time Resource Monitor
          </h3>
          <p class="zone-subtitle">
            Monitor live RAM, GPU/VRAM, and disk consumption, configure
            automatic offline fallback, and manage local GGUF / Safetensors
            model weights.
          </p>
        </div>
        <span class="vault-count-pill font-mono">
          {{ readyLocalModels.length }} / {{ store.state.localModels.length }}
          Local Ready
        </span>
      </div>

      <!-- Zone 2 Overview Grid: Left (Hardware Gate + Fallback) | Right (Real-Time Local Resource Dashboard) -->
      <div class="mm-local-overview-grid">
        <div class="mm-left-col">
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

          <section
            class="fallback-card"
            aria-label="Automatic Local Fallback Policy"
          >
            <div class="fallback-main">
              <div>
                <h3 class="card-subtitle">Automatic Local Fallback</h3>
                <p class="provider-desc">
                  Automatically route chat turns to a downloaded Qwen3 model
                  when no cloud API key is configured or provider returns HTTP
                  429.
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
                Download Qwen3-0.6B, Qwen3-1.7B, or Qwen3-4B-Instruct-2507 below
                to activate offline fallback.
              </span>
            </div>
          </section>
        </div>

        <div class="mm-right-col">
          <LocalModelResourceDashboard />
        </div>
      </div>

      <!-- Custom HuggingFace GGUF Downloader -->
      <section
        id="hf-custom-downloader"
        class="vault-card vault-card-full"
        style="margin-bottom: 16px"
        aria-label="Download Local Model from HuggingFace"
      >
        <div class="vault-header-row">
          <div class="vault-title-block">
            <AppIcon name="download" size="16" />
            <div>
              <h3 class="card-subtitle">
                Download Local Model from HuggingFace
              </h3>
              <p class="provider-desc">
                Enter a HuggingFace repository ID (e.g.
                <code>unsloth/Qwen3-0.6B-GGUF</code> or
                <code>Qwen/Qwen3-0.6B</code>) to inspect and download any public
                <code>.gguf</code> or <code>.safetensors</code> model.
              </p>
            </div>
          </div>
        </div>
        <form
          class="vault-quick-form"
          @submit.prevent="handleLookupHuggingFace"
        >
          <div class="vault-input-wrap">
            <input
              id="hf-repo-input"
              v-model="hfRepoInput"
              type="text"
              class="secret-input"
              placeholder="owner/repo (e.g. unsloth/Qwen3-0.6B-GGUF or Qwen/Qwen3-0.6B)..."
              autocomplete="off"
              :disabled="hfLookupLoading || hfDownloading"
            />
          </div>
          <button
            id="hf-lookup-btn"
            type="submit"
            class="btn-secondary"
            :disabled="hfLookupLoading || !hfRepoInput.trim()"
          >
            {{ hfLookupLoading ? "Searching..." : "Fetch Model Files" }}
          </button>
        </form>
        <p
          v-if="hfError"
          id="hf-error-banner"
          class="error-banner"
          role="alert"
          style="margin-top: 10px; margin-bottom: 0"
        >
          {{ hfError }}
        </p>
        <div
          v-if="hfResolvedRepoId && hfGgufFiles.length > 0"
          class="model-select-row"
          style="margin-top: 10px"
        >
          <select
            id="hf-file-select"
            v-model="hfSelectedFilename"
            class="model-select"
            :disabled="hfDownloading"
          >
            <option
              v-for="f in hfGgufFiles"
              :key="f.filename"
              :value="f.filename"
            >
              {{
                f.shardCount && f.shardCount > 1
                  ? `${hfResolvedRepoId} — Full Safetensors Package (${f.shardCount} parts + configs)`
                  : f.filename
              }}
              ({{ f.quantization
              }}{{ f.format ? ` · ${f.format.toUpperCase()}` : ""
              }}{{ f.sizeBytes ? ` · ${formatBytes(f.sizeBytes)}` : "" }})
            </option>
          </select>
          <button
            id="hf-download-btn"
            type="button"
            class="btn-primary"
            :disabled="hfDownloading || !hfSelectedFilename"
            @click="handleDownloadHuggingFace"
          >
            {{ hfDownloading ? "Starting..." : "Download Model" }}
          </button>
        </div>
        <p
          v-if="
            hfSelectedFile?.format === 'safetensors' &&
            safetensorsRuntimeMissing
          "
          id="hf-safetensors-runtime-warning"
          class="error-banner"
          role="status"
          style="margin-top: 10px; margin-bottom: 0"
        >
          Safetensors weights require <code>safetensors</code>,
          <code>torch</code>, and <code>transformers</code> in the Python
          runtime (currently unavailable). Install via
          <code>setup.bat --with-safetensors</code> or choose a
          <code>.gguf</code> repository for built-in zero-config inference.
        </p>
      </section>

      <!-- Local Qwen3 Model Cards -->
      <h4 class="group-heading">Offline Local Models (GGUF / Safetensors)</h4>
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
                Quantization: <code>{{ model.quantization }}</code> &middot;
                Size: <code>{{ formatBytes(model.sizeBytes) }}</code> &middot;
                Min RAM:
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
                  v-if="
                    activeAgent?.preferredProvider === 'local' &&
                    activeAgent?.preferredModel === model.id
                  "
                  :id="`deactivate-local-${model.id}`"
                  type="button"
                  class="btn-secondary"
                  @click="handleDeactivateLocal(model.id)"
                >
                  Deactivate (Free RAM)
                </button>
                <button
                  v-else
                  :id="`activate-local-${model.id}`"
                  type="button"
                  class="btn-primary"
                  @click="handleUseModelInChat('local', model.id)"
                >
                  Use in Chat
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
            v-if="
              model.status === 'downloading' || model.status === 'verifying'
            "
            class="download-progress-box"
          >
            <div class="progress-meta">
              <span>
                {{
                  model.status === "verifying"
                    ? "Verifying weight integrity..."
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
    </section>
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

.mm-header-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.mm-zone-tabs {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  border: 1px solid rgba(255, 255, 255, 0.07);
  flex-wrap: wrap;
}

.mm-zone-tab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  border-radius: var(--radius-sm);
  border: none;
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  transition:
    background var(--transition-fast),
    color var(--transition-fast);
}

.mm-zone-tab:hover {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.04);
}

.mm-zone-tab.active {
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
}

.zone-tab-pill {
  font-size: 0.7rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-secondary);
}

.mm-zone-section {
  background: rgba(255, 255, 255, 0.015);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: var(--radius-md);
  padding: clamp(16px, 2vw, 22px);
  margin-bottom: 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.mm-zone-section.zone-cloud {
  border-top: 2px solid rgba(56, 189, 248, 0.45);
}

.mm-zone-section.zone-local {
  border-top: 2px solid rgba(16, 185, 129, 0.45);
}

.mm-zone-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.mm-zone-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.zone-kicker {
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.07em;
}

.zone-kicker-cloud {
  color: #38bdf8;
}

.zone-kicker-local {
  color: #34d399;
}

.zone-heading {
  font-size: 1.12rem;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}

.zone-subtitle {
  font-size: 0.83rem;
  color: var(--text-secondary);
  margin: 0;
}

.mm-top-grid,
.mm-local-overview-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 18px;
  align-items: start;
  margin-bottom: 4px;
}

@media (min-width: 1080px) {
  .mm-top-grid,
  .mm-local-overview-grid {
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
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

@media (min-width: 920px) {
  .providers-list {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

.vault-card-full {
  width: 100%;
}

.local-models-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr));
  gap: 16px;
  align-items: start;
}

.provider-card {
  background: var(--bg-card);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-md);
  padding: 20px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
  height: 100%;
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
  flex-wrap: nowrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}

.model-select-row .model-select {
  flex: 1;
  min-width: 0;
}

.model-select-row .btn-secondary {
  flex-shrink: 0;
  white-space: nowrap;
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
