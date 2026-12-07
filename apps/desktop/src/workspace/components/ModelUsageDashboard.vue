<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  AIProviderId,
  ModelQuotaLimitConfig,
  ModelUsageDashboardSnapshot,
  QuotaAlertItem,
  UsageBreakdownItem,
  UsageTimeWindow,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const props = withDefaults(
  defineProps<{
    liveIntervalMs?: number;
  }>(),
  {
    liveIntervalMs: 4000,
  },
);

const emit = defineEmits<{
  (e: "rotate-key", provider: AIProviderId): void;
  (e: "switch-local"): void;
}>();

const store = useAppStore();

const TIME_WINDOWS: Array<{ id: UsageTimeWindow; label: string }> = [
  { id: "1h", label: "1H" },
  { id: "24h", label: "24H" },
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
];

const PROVIDER_COLORS: Record<AIProviderId, string> = {
  gemini: "#38bdf8",
  openai: "#10b981",
  anthropic: "#f59e0b",
  local: "#818cf8",
};

const PROVIDER_LABELS: Record<AIProviderId, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI GPT",
  anthropic: "Anthropic Claude",
  local: "Local Qwen3",
};

const MODEL_PALETTE = [
  "#38bdf8",
  "#10b981",
  "#f59e0b",
  "#818cf8",
  "#f472b6",
  "#2dd4bf",
  "#fb7185",
  "#a78bfa",
];

const providerFilter = ref<"all" | AIProviderId>("all");
const pieMode = ref<"provider" | "model">("provider");
const detailTab = ref<"models" | "requests">("models");
const liveAutoRefresh = ref(true);
const showQuotaDrawer = ref(false);
const hoveredBucketIndex = ref<number | null>(null);
const hoveredPieKey = ref<string | null>(null);
const quotaSaveMessage = ref<string | null>(null);
const savingQuota = ref(false);

const quotaDraft = reactive<{
  provider: AIProviderId;
  modelId: string;
  dailyTokenLimit: number | null;
  monthlyTokenLimit: number | null;
  dailyRequestLimit: number | null;
  warningThresholdPct: number;
}>({
  provider: "gemini",
  modelId: "*",
  dailyTokenLimit: 100000,
  monthlyTokenLimit: 2000000,
  dailyRequestLimit: 250,
  warningThresholdPct: 80,
});

const emptySnapshot: ModelUsageDashboardSnapshot = {
  window: "24h",
  generatedAt: new Date().toISOString(),
  summary: {
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalRequests: 0,
    avgTokensPerRequest: 0,
    avgLatencyMs: 0,
    fallbackCount: 0,
    rateLimitCount: 0,
    errorCount: 0,
  },
  timeSeries: [],
  providerShare: [],
  modelBreakdown: [],
  recentRequests: [],
  quotas: [],
  alerts: [],
};

const dashboard = computed<ModelUsageDashboardSnapshot>(
  () => store.state.modelUsageDashboard || emptySnapshot,
);

const alerts = computed<QuotaAlertItem[]>(() => dashboard.value.alerts || []);

const filteredRequests = computed(() => {
  const list = dashboard.value.recentRequests || [];
  if (providerFilter.value === "all") return list;
  return list.filter((r) => r.provider === providerFilter.value);
});

const filteredModels = computed(() => {
  const list = dashboard.value.modelBreakdown || [];
  if (providerFilter.value === "all") return list;
  return list.filter((m) => m.provider === providerFilter.value);
});

const filteredSummary = computed(() => {
  if (providerFilter.value === "all") {
    return dashboard.value.summary;
  }
  const rows = filteredRequests.value;
  if (rows.length === 0) {
    const modelRows = filteredModels.value;
    const totalTokens = modelRows.reduce((s, r) => s + r.totalTokens, 0);
    const promptTokens = modelRows.reduce((s, r) => s + r.promptTokens, 0);
    const completionTokens = modelRows.reduce(
      (s, r) => s + r.completionTokens,
      0,
    );
    const totalRequests = modelRows.reduce((s, r) => s + r.requestCount, 0);
    return {
      totalTokens,
      promptTokens,
      completionTokens,
      totalRequests,
      avgTokensPerRequest:
        totalRequests > 0 ? Math.round(totalTokens / totalRequests) : 0,
      avgLatencyMs: 0,
      fallbackCount: 0,
      rateLimitCount: 0,
      errorCount: 0,
    };
  }
  const totalTokens = rows.reduce((s, r) => s + r.totalTokens, 0);
  const promptTokens = rows.reduce((s, r) => s + r.promptTokens, 0);
  const completionTokens = rows.reduce((s, r) => s + r.completionTokens, 0);
  const totalLatency = rows.reduce((s, r) => s + r.latencyMs, 0);
  return {
    totalTokens,
    promptTokens,
    completionTokens,
    totalRequests: rows.length,
    avgTokensPerRequest:
      rows.length > 0 ? Math.round(totalTokens / rows.length) : 0,
    avgLatencyMs: rows.length > 0 ? Math.round(totalLatency / rows.length) : 0,
    fallbackCount: rows.filter((r) => r.status === "fallback").length,
    rateLimitCount: rows.filter((r) => r.status === "rate_limited").length,
    errorCount: rows.filter((r) => r.status === "error").length,
  };
});

// Bar Chart Geometry
const BAR_SVG_W = 560;
const BAR_SVG_H = 210;
const BAR_PAD = { top: 16, right: 12, bottom: 30, left: 46 };

const barPlotW = BAR_SVG_W - BAR_PAD.left - BAR_PAD.right;
const barPlotH = BAR_SVG_H - BAR_PAD.top - BAR_PAD.bottom;

const barBuckets = computed(() => {
  const series = dashboard.value.timeSeries || [];
  return series.map((b) => {
    const provTokens =
      providerFilter.value === "all"
        ? b.totalTokens
        : b.byProvider[providerFilter.value] || 0;
    const segments: Array<{
      provider: AIProviderId;
      tokens: number;
      color: string;
    }> = [];
    const order: AIProviderId[] = ["gemini", "openai", "anthropic", "local"];
    for (const p of order) {
      if (providerFilter.value !== "all" && providerFilter.value !== p) {
        continue;
      }
      const val = b.byProvider[p] || 0;
      if (val > 0) {
        segments.push({ provider: p, tokens: val, color: PROVIDER_COLORS[p] });
      }
    }
    return {
      ...b,
      displayTokens: provTokens,
      segments,
    };
  });
});

const maxBarTokens = computed(() => {
  const maxVal = Math.max(0, ...barBuckets.value.map((b) => b.displayTokens));
  return maxVal > 0 ? maxVal : 100;
});

const barRects = computed(() => {
  const list = barBuckets.value;
  if (list.length === 0) return [];
  const step = barPlotW / list.length;
  const barW = Math.max(6, Math.min(28, step * 0.64));
  const maxV = maxBarTokens.value;

  return list.map((b, idx) => {
    const x = BAR_PAD.left + idx * step + (step - barW) / 2;
    let currentBottom = BAR_PAD.top + barPlotH;
    const stack = b.segments.map((seg) => {
      const h = Math.max(2, (seg.tokens / maxV) * barPlotH);
      const y = currentBottom - h;
      currentBottom = y;
      return {
        ...seg,
        x,
        y,
        width: barW,
        height: h,
      };
    });
    return {
      idx,
      x,
      width: barW,
      label: b.label,
      showLabel:
        list.length <= 12 ||
        idx % Math.ceil(list.length / 6) === 0 ||
        idx === list.length - 1,
      totalTokens: b.displayTokens,
      promptTokens: b.promptTokens,
      completionTokens: b.completionTokens,
      requestCount: b.requestCount,
      bucketStart: b.bucketStart,
      stack,
    };
  });
});

const hoveredBucket = computed(() =>
  hoveredBucketIndex.value !== null
    ? barRects.value[hoveredBucketIndex.value] || null
    : null,
);

// Pie / Donut Chart Geometry
const PIE_RADIUS = 62;
const PIE_CIRCUMFERENCE = 2 * Math.PI * PIE_RADIUS;

const pieItems = computed<Array<UsageBreakdownItem & { color: string }>>(() => {
  const raw =
    pieMode.value === "provider"
      ? dashboard.value.providerShare
      : filteredModels.value;
  const filtered =
    providerFilter.value === "all"
      ? raw
      : raw.filter((item) => item.provider === providerFilter.value);
  return filtered.map((item, idx) => ({
    ...item,
    color:
      pieMode.value === "provider"
        ? PROVIDER_COLORS[item.provider] ||
          MODEL_PALETTE[idx % MODEL_PALETTE.length]!
        : MODEL_PALETTE[idx % MODEL_PALETTE.length]!,
  }));
});

const pieSegments = computed(() => {
  const items = pieItems.value;
  const total = items.reduce(
    (s, i) => s + (i.totalTokens || i.requestCount),
    0,
  );
  if (total <= 0) return [];
  let offset = 0;
  return items.map((item) => {
    const weight = item.totalTokens || item.requestCount;
    const fraction = weight / total;
    const length = fraction * PIE_CIRCUMFERENCE;
    const seg = {
      ...item,
      strokeDasharray: `${length} ${PIE_CIRCUMFERENCE}`,
      strokeDashoffset: -offset,
    };
    offset += length;
    return seg;
  });
});

const readyLocalExists = computed(() =>
  store.state.localModels.some((m) => m.status === "ready"),
);

const availableModelsForQuota = computed(() => {
  if (quotaDraft.provider === "local") {
    return store.state.localModels.map((m) => m.id);
  }
  const conn = store.state.modelConnections.find(
    (c) => c.provider === quotaDraft.provider,
  );
  return conn?.availableModels || [];
});

watch(
  () => quotaDraft.provider,
  () => {
    quotaDraft.modelId = "*";
  },
);

let pollTimer: ReturnType<typeof setInterval> | null = null;

function startPolling() {
  stopPolling();
  if (!liveAutoRefresh.value) return;
  pollTimer = setInterval(() => {
    if (store.state.isAuthenticated && !store.state.isGuest) {
      void store.fetchModelUsageDashboard(store.state.modelUsageWindow, true);
    }
  }, props.liveIntervalMs);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

watch(liveAutoRefresh, () => {
  startPolling();
});

onMounted(() => {
  if (store.state.isAuthenticated && !store.state.isGuest) {
    void store.fetchModelUsageDashboard(store.state.modelUsageWindow);
  }
  startPolling();
});

onUnmounted(() => {
  stopPolling();
});

async function handleSelectWindow(win: UsageTimeWindow) {
  await store.fetchModelUsageDashboard(win);
}

async function handleManualRefresh() {
  await store.fetchModelUsageDashboard(store.state.modelUsageWindow);
}

function openQuotaEditorFor(quota?: ModelQuotaLimitConfig) {
  if (quota) {
    quotaDraft.provider = quota.provider;
    quotaDraft.modelId = quota.modelId;
    quotaDraft.dailyTokenLimit = quota.dailyTokenLimit;
    quotaDraft.monthlyTokenLimit = quota.monthlyTokenLimit;
    quotaDraft.dailyRequestLimit = quota.dailyRequestLimit;
    quotaDraft.warningThresholdPct = quota.warningThresholdPct;
  }
  showQuotaDrawer.value = true;
}

async function handleSaveQuota(clearCooldown = false) {
  savingQuota.value = true;
  quotaSaveMessage.value = null;
  try {
    await store.saveModelQuotaConfig({
      provider: quotaDraft.provider,
      modelId: quotaDraft.modelId || "*",
      dailyTokenLimit: quotaDraft.dailyTokenLimit,
      monthlyTokenLimit: quotaDraft.monthlyTokenLimit,
      dailyRequestLimit: quotaDraft.dailyRequestLimit,
      warningThresholdPct: quotaDraft.warningThresholdPct,
      clearCooldown,
    });
    quotaSaveMessage.value = clearCooldown
      ? `Cleared cooldown & saved limits for ${PROVIDER_LABELS[quotaDraft.provider]}`
      : `Saved quota limits for ${PROVIDER_LABELS[quotaDraft.provider]}`;
    setTimeout(() => {
      quotaSaveMessage.value = null;
    }, 3000);
  } finally {
    savingQuota.value = false;
  }
}

async function handleDeleteQuota(provider: AIProviderId, modelId: string) {
  await store.deleteModelQuotaConfig(provider, modelId);
}

function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function alertBadgeLabel(severity: QuotaAlertItem["severity"]): string {
  if (severity === "cooldown") return "RATE LIMIT COOLDOWN";
  if (severity === "critical") return "CRITICAL LIMIT";
  return "QUOTA WARNING";
}

function statusLabel(status: string): string {
  if (status === "fallback") return "Fallback";
  if (status === "rate_limited") return "429 Limit";
  if (status === "error") return "Error";
  return "Success";
}
</script>

<template>
  <section
    id="model-usage-dashboard"
    class="usage-dashboard"
    aria-label="Real-Time Model Usage Analytics and Quota Monitor"
  >
    <!-- Quota & Token Limit Warnings Banner -->
    <div
      id="quota-alerts-banner"
      :class="[
        'quota-alerts-panel',
        alerts.length > 0 ? 'has-alerts' : 'alerts-healthy',
      ]"
      role="region"
      aria-label="Model Quota and Token Limit Alerts"
    >
      <div class="quota-banner-header">
        <div class="quota-banner-title">
          <AppIcon
            :name="alerts.length > 0 ? 'warning' : 'check-circle'"
            size="16"
          />
          <div>
            <h3>
              {{
                alerts.length > 0
                  ? `${alerts.length} Active Quota / Token Limit Alert${alerts.length > 1 ? "s" : ""}`
                  : "Quota & Token Limit Guardrails"
              }}
            </h3>
            <p class="quota-sub">
              {{
                alerts.length > 0
                  ? "Monitor approaching token limits or HTTP 429 cooldowns across providers."
                  : "Configure daily/monthly token limits & warning thresholds to get notified before running out of quota."
              }}
            </p>
          </div>
        </div>

        <button
          id="toggle-quota-drawer-btn"
          type="button"
          class="btn-secondary btn-sm"
          @click="showQuotaDrawer = !showQuotaDrawer"
        >
          <AppIcon name="settings" size="13" />
          <span>{{
            showQuotaDrawer ? "Hide Quota Rules" : "Configure Limits"
          }}</span>
        </button>
      </div>

      <!-- Active Alert Cards -->
      <div v-if="alerts.length > 0" class="alerts-list" role="list">
        <div
          v-for="alert in alerts"
          :key="alert.id"
          :class="['alert-card', `severity-${alert.severity}`]"
          role="listitem"
        >
          <div class="alert-top">
            <div class="alert-badge-group">
              <span :class="['severity-pill', `pill-${alert.severity}`]">
                {{ alertBadgeLabel(alert.severity) }}
              </span>
              <span class="alert-provider-tag">
                {{ PROVIDER_LABELS[alert.provider] || alert.provider }}
                <template v-if="alert.modelId !== '*'">
                  · {{ alert.modelId }}
                </template>
              </span>
            </div>
            <span v-if="alert.percentUsed !== null" class="alert-pct font-mono">
              {{ alert.percentUsed }}%
            </span>
          </div>

          <p class="alert-message">{{ alert.message }}</p>

          <div
            v-if="alert.percentUsed !== null && alert.limit"
            class="quota-progress-track"
            role="progressbar"
            :aria-valuenow="Math.min(100, alert.percentUsed)"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              :class="['quota-progress-fill', `fill-${alert.severity}`]"
              :style="{ width: `${Math.min(100, alert.percentUsed)}%` }"
            ></div>
          </div>

          <div class="alert-footer">
            <span class="alert-action-hint">{{ alert.recommendedAction }}</span>
            <div class="alert-btns">
              <button
                v-if="alert.provider !== 'local'"
                type="button"
                class="btn-secondary btn-xs"
                @click="emit('rotate-key', alert.provider)"
              >
                Rotate Key
              </button>
              <button
                v-if="readyLocalExists && alert.provider !== 'local'"
                type="button"
                class="btn-secondary btn-xs"
                @click="emit('switch-local')"
              >
                Use Local Qwen3
              </button>
              <button
                type="button"
                class="btn-secondary btn-xs"
                @click="showQuotaDrawer = true"
              >
                Adjust Limit
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Inline Quota Configuration Drawer -->
      <div v-if="showQuotaDrawer" id="quota-config-drawer" class="quota-drawer">
        <div v-if="quotaSaveMessage" class="quota-save-notice" role="status">
          {{ quotaSaveMessage }}
        </div>

        <div class="quota-form-grid">
          <div class="q-field">
            <label for="quota-provider-select">Provider</label>
            <select
              id="quota-provider-select"
              v-model="quotaDraft.provider"
              class="q-input"
            >
              <option value="gemini">Google Gemini</option>
              <option value="openai">OpenAI GPT</option>
              <option value="anthropic">Anthropic Claude</option>
              <option value="local">Local Qwen3</option>
            </select>
          </div>

          <div class="q-field">
            <label for="quota-model-input">Model Scope</label>
            <input
              id="quota-model-input"
              v-model="quotaDraft.modelId"
              type="text"
              list="quota-model-suggestions"
              class="q-input"
              placeholder="* (All Models) or model id"
            />
            <datalist id="quota-model-suggestions">
              <option value="*">All Models (*)</option>
              <option
                v-for="m in availableModelsForQuota"
                :key="m"
                :value="m"
              />
            </datalist>
          </div>

          <div class="q-field">
            <label for="quota-daily-tokens">Daily Token Limit</label>
            <input
              id="quota-daily-tokens"
              v-model.number="quotaDraft.dailyTokenLimit"
              type="number"
              min="100"
              step="1000"
              class="q-input"
              placeholder="e.g. 100000"
            />
          </div>

          <div class="q-field">
            <label for="quota-monthly-tokens">Monthly Token Limit</label>
            <input
              id="quota-monthly-tokens"
              v-model.number="quotaDraft.monthlyTokenLimit"
              type="number"
              min="1000"
              step="10000"
              class="q-input"
              placeholder="e.g. 2000000"
            />
          </div>

          <div class="q-field">
            <label for="quota-daily-reqs">Daily Request Limit</label>
            <input
              id="quota-daily-reqs"
              v-model.number="quotaDraft.dailyRequestLimit"
              type="number"
              min="1"
              step="10"
              class="q-input"
              placeholder="e.g. 250"
            />
          </div>

          <div class="q-field">
            <label for="quota-warn-pct"
              >Warn At ({{ quotaDraft.warningThresholdPct }}%)</label
            >
            <input
              id="quota-warn-pct"
              v-model.number="quotaDraft.warningThresholdPct"
              type="range"
              min="50"
              max="99"
              step="1"
            />
          </div>
        </div>

        <div class="quota-form-actions">
          <button
            id="save-quota-btn"
            type="button"
            class="btn-primary btn-sm"
            :disabled="savingQuota"
            @click="handleSaveQuota(false)"
          >
            {{ savingQuota ? "Saving..." : "Save Quota Rule" }}
          </button>
          <button
            type="button"
            class="btn-secondary btn-sm"
            :disabled="savingQuota"
            @click="handleSaveQuota(true)"
          >
            Save &amp; Clear Cooldown
          </button>
        </div>

        <!-- Existing Quota Rules Table -->
        <div v-if="dashboard.quotas.length > 0" class="quota-rules-list">
          <div class="quota-rules-title">Configured Quota Rules</div>
          <div
            v-for="q in dashboard.quotas"
            :key="`${q.provider}:${q.modelId}`"
            class="quota-rule-row"
          >
            <div class="quota-rule-info">
              <strong>{{ PROVIDER_LABELS[q.provider] || q.provider }}</strong>
              <code>{{ q.modelId === "*" ? "All Models" : q.modelId }}</code>
              <span class="rule-meta">
                Daily:
                {{
                  q.dailyTokenLimit ? q.dailyTokenLimit.toLocaleString() : "∞"
                }}
                tok · Monthly:
                {{
                  q.monthlyTokenLimit
                    ? q.monthlyTokenLimit.toLocaleString()
                    : "∞"
                }}
                tok · Reqs/day:
                {{
                  q.dailyRequestLimit
                    ? q.dailyRequestLimit.toLocaleString()
                    : "∞"
                }}
                · Warn @ {{ q.warningThresholdPct }}%
              </span>
            </div>
            <div class="quota-rule-btns">
              <button
                type="button"
                class="btn-secondary btn-xs"
                @click="openQuotaEditorFor(q)"
              >
                Edit
              </button>
              <button
                type="button"
                class="btn-danger btn-xs"
                @click="handleDeleteQuota(q.provider, q.modelId)"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Dashboard Header & Controls -->
    <div class="dash-toolbar">
      <div class="dash-title-group">
        <AppIcon name="bar-chart" size="18" />
        <div>
          <h3 class="dash-title">Real-Time Usage &amp; Token Telemetry</h3>
          <p class="dash-subtitle">
            Live multi-provider bar timeline, model share donut chart, and
            per-request token consumption.
          </p>
        </div>
      </div>

      <div class="dash-controls">
        <button
          id="usage-live-toggle"
          type="button"
          :class="['live-pill', { active: liveAutoRefresh }]"
          :aria-pressed="liveAutoRefresh"
          @click="liveAutoRefresh = !liveAutoRefresh"
        >
          <span class="live-dot"></span>
          <span>{{ liveAutoRefresh ? "LIVE 4s" : "PAUSED" }}</span>
        </button>

        <div class="window-pills" role="group" aria-label="Time Window">
          <button
            v-for="w in TIME_WINDOWS"
            :key="w.id"
            :id="`usage-window-${w.id}`"
            type="button"
            :class="[
              'window-btn',
              { active: store.state.modelUsageWindow === w.id },
            ]"
            @click="handleSelectWindow(w.id)"
          >
            {{ w.label }}
          </button>
        </div>

        <select
          id="usage-provider-filter"
          v-model="providerFilter"
          aria-label="Filter usage by provider"
          class="filter-select"
        >
          <option value="all">All Providers</option>
          <option value="gemini">Google Gemini</option>
          <option value="openai">OpenAI GPT</option>
          <option value="anthropic">Anthropic Claude</option>
          <option value="local">Local Qwen3</option>
        </select>

        <button
          id="usage-refresh-btn"
          type="button"
          class="btn-secondary btn-sm"
          :disabled="store.state.modelUsageLoading"
          @click="handleManualRefresh"
        >
          <AppIcon name="refresh" size="13" />
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <div v-if="store.state.modelUsageError" class="error-strip" role="alert">
      {{ store.state.modelUsageError }}
    </div>

    <!-- 4 KPI Summary Cards -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <span class="kpi-label">Total Tokens Consumed</span>
        <span id="kpi-total-tokens" class="kpi-value font-mono">
          {{ filteredSummary.totalTokens.toLocaleString() }}
        </span>
        <span class="kpi-sub">
          In: {{ filteredSummary.promptTokens.toLocaleString() }} · Out:
          {{ filteredSummary.completionTokens.toLocaleString() }}
        </span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Total Requests</span>
        <span id="kpi-total-requests" class="kpi-value font-mono">
          {{ filteredSummary.totalRequests.toLocaleString() }}
        </span>
        <span class="kpi-sub">
          Fallbacks: {{ filteredSummary.fallbackCount }} · 429s:
          {{ filteredSummary.rateLimitCount }}
        </span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Tokens / Request (Avg)</span>
        <span id="kpi-avg-tokens" class="kpi-value font-mono">
          {{ filteredSummary.avgTokensPerRequest.toLocaleString() }}
        </span>
        <span class="kpi-sub">Average tokens per 1 request</span>
      </div>

      <div class="kpi-card">
        <span class="kpi-label">Avg Latency</span>
        <span id="kpi-avg-latency" class="kpi-value font-mono">
          {{ filteredSummary.avgLatencyMs }} ms
        </span>
        <span class="kpi-sub">
          Window: {{ dashboard.window.toUpperCase() }}
        </span>
      </div>
    </div>

    <!-- Visual Charts Grid: Real-Time Bar Chart + Provider/Model Donut Chart -->
    <div class="charts-grid">
      <!-- Real-Time Bar Chart -->
      <div class="chart-card">
        <div class="chart-header">
          <div class="chart-title-row">
            <AppIcon name="bar-chart" size="15" />
            <h4>Real-Time Token Consumption (Bar Chart)</h4>
          </div>
          <div class="chart-legend-inline">
            <span
              v-for="(color, prov) in PROVIDER_COLORS"
              :key="prov"
              class="legend-chip"
            >
              <span
                class="legend-swatch"
                :style="{ backgroundColor: color }"
              ></span>
              {{ prov }}
            </span>
          </div>
        </div>

        <div class="bar-chart-wrap">
          <svg
            id="usage-bar-chart"
            :viewBox="`0 0 ${BAR_SVG_W} ${BAR_SVG_H}`"
            class="bar-svg"
            role="img"
            aria-label="Real-time token consumption bar chart across providers"
          >
            <!-- Horizontal Gridlines -->
            <g class="grid-lines">
              <line
                :x1="BAR_PAD.left"
                :x2="BAR_SVG_W - BAR_PAD.right"
                :y1="BAR_PAD.top"
                :y2="BAR_PAD.top"
              />
              <line
                :x1="BAR_PAD.left"
                :x2="BAR_SVG_W - BAR_PAD.right"
                :y1="BAR_PAD.top + barPlotH / 2"
                :y2="BAR_PAD.top + barPlotH / 2"
              />
              <line
                :x1="BAR_PAD.left"
                :x2="BAR_SVG_W - BAR_PAD.right"
                :y1="BAR_PAD.top + barPlotH"
                :y2="BAR_PAD.top + barPlotH"
              />
            </g>

            <!-- Y-Axis Labels -->
            <text
              :x="BAR_PAD.left - 6"
              :y="BAR_PAD.top + 4"
              class="axis-label axis-y"
            >
              {{ formatCompactNumber(maxBarTokens) }}
            </text>
            <text
              :x="BAR_PAD.left - 6"
              :y="BAR_PAD.top + barPlotH / 2 + 4"
              class="axis-label axis-y"
            >
              {{ formatCompactNumber(Math.round(maxBarTokens / 2)) }}
            </text>
            <text
              :x="BAR_PAD.left - 6"
              :y="BAR_PAD.top + barPlotH + 4"
              class="axis-label axis-y"
            >
              0
            </text>

            <!-- Stacked Bars -->
            <g
              v-for="bar in barRects"
              :key="bar.idx"
              class="bar-column"
              @mouseenter="hoveredBucketIndex = bar.idx"
              @mouseleave="hoveredBucketIndex = null"
            >
              <rect
                :x="bar.x - 2"
                :y="BAR_PAD.top"
                :width="bar.width + 4"
                :height="barPlotH"
                class="bar-hit-area"
              />
              <rect
                v-for="seg in bar.stack"
                :key="`${bar.idx}-${seg.provider}`"
                :x="seg.x"
                :y="seg.y"
                :width="seg.width"
                :height="seg.height"
                :fill="seg.color"
                rx="2"
                class="bar-seg"
              />
              <text
                v-if="bar.showLabel"
                :x="bar.x + bar.width / 2"
                :y="BAR_SVG_H - 8"
                class="axis-label axis-x"
              >
                {{ bar.label }}
              </text>
            </g>
          </svg>

          <!-- Hover Readout -->
          <div v-if="hoveredBucket" class="chart-tooltip">
            <strong>{{ hoveredBucket.label }}</strong> ·
            {{ hoveredBucket.totalTokens.toLocaleString() }} tokens ·
            {{ hoveredBucket.requestCount }} req(s)
          </div>
          <div
            v-else-if="filteredSummary.totalRequests === 0"
            class="chart-empty-hint"
          >
            No token usage recorded in this window yet. Send a chat message to
            stream real-time metrics.
          </div>
        </div>
      </div>

      <!-- Pie / Donut Distribution Chart -->
      <div class="chart-card">
        <div class="chart-header">
          <div class="chart-title-row">
            <AppIcon name="pie-chart" size="15" />
            <h4>Token Distribution (Pie Chart)</h4>
          </div>
          <div class="pie-mode-toggle">
            <button
              id="pie-mode-provider"
              type="button"
              :class="['mini-tab', { active: pieMode === 'provider' }]"
              @click="pieMode = 'provider'"
            >
              Providers
            </button>
            <button
              id="pie-mode-model"
              type="button"
              :class="['mini-tab', { active: pieMode === 'model' }]"
              @click="pieMode = 'model'"
            >
              Models
            </button>
          </div>
        </div>

        <div class="pie-layout">
          <div class="pie-svg-box">
            <svg
              id="usage-pie-chart"
              viewBox="0 0 160 160"
              class="pie-svg"
              role="img"
              aria-label="Provider and model token distribution pie chart"
            >
              <circle
                cx="80"
                cy="80"
                :r="PIE_RADIUS"
                fill="none"
                stroke="var(--accent-muted)"
                stroke-width="20"
              />
              <circle
                v-for="seg in pieSegments"
                :key="seg.key"
                cx="80"
                cy="80"
                :r="PIE_RADIUS"
                fill="none"
                :stroke="seg.color"
                :stroke-width="hoveredPieKey === seg.key ? 24 : 20"
                :stroke-dasharray="seg.strokeDasharray"
                :stroke-dashoffset="seg.strokeDashoffset"
                transform="rotate(-90 80 80)"
                class="pie-arc"
                @mouseenter="hoveredPieKey = seg.key"
                @mouseleave="hoveredPieKey = null"
              />
              <text x="80" y="76" text-anchor="middle" class="pie-center-val">
                {{ formatCompactNumber(filteredSummary.totalTokens) }}
              </text>
              <text x="80" y="94" text-anchor="middle" class="pie-center-lbl">
                TOKENS
              </text>
            </svg>
          </div>

          <div class="pie-legend">
            <div v-if="pieItems.length === 0" class="chart-empty-hint">
              No distribution data yet.
            </div>
            <div
              v-for="item in pieItems"
              :key="item.key"
              :class="[
                'pie-legend-row',
                { highlighted: hoveredPieKey === item.key },
              ]"
              @mouseenter="hoveredPieKey = item.key"
              @mouseleave="hoveredPieKey = null"
            >
              <div class="pie-legend-left">
                <span
                  class="legend-swatch"
                  :style="{ backgroundColor: item.color }"
                ></span>
                <span class="pie-name">{{ item.displayName }}</span>
              </div>
              <div class="pie-legend-right font-mono">
                <span>{{ formatCompactNumber(item.totalTokens) }}</span>
                <span class="pie-pct">{{ item.sharePct }}%</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Detailed Consumption Tables: Per-Model & Per-Request Line Items -->
    <div id="usage-details-section" class="details-card">
      <div class="details-header">
        <h4>Consumption Details (Per-Model &amp; Per-Request)</h4>
        <div class="pie-mode-toggle">
          <button
            id="usage-tab-models"
            type="button"
            :class="['mini-tab', { active: detailTab === 'models' }]"
            @click="detailTab = 'models'"
          >
            By Model ({{ filteredModels.length }})
          </button>
          <button
            id="usage-tab-requests"
            type="button"
            :class="['mini-tab', { active: detailTab === 'requests' }]"
            @click="detailTab = 'requests'"
          >
            Per-Request Log ({{ filteredRequests.length }})
          </button>
        </div>
      </div>

      <!-- Per-Model Table -->
      <div v-if="detailTab === 'models'" class="table-scroll">
        <table
          v-if="filteredModels.length > 0"
          class="usage-table"
          aria-label="Token consumption breakdown by model"
        >
          <thead>
            <tr>
              <th>Provider</th>
              <th>Model</th>
              <th class="num">Requests</th>
              <th class="num">Tokens / Req</th>
              <th class="num">Prompt Tokens</th>
              <th class="num">Completion Tokens</th>
              <th class="num">Total Tokens</th>
              <th class="num">Share</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in filteredModels" :key="m.key">
              <td>
                <span class="prov-pill">
                  <span
                    class="legend-swatch"
                    :style="{ backgroundColor: PROVIDER_COLORS[m.provider] }"
                  ></span>
                  {{ m.provider }}
                </span>
              </td>
              <td class="font-mono">{{ m.modelId }}</td>
              <td class="num font-mono">{{ m.requestCount }}</td>
              <td class="num font-mono">
                {{ m.avgTokensPerRequest.toLocaleString() }}
              </td>
              <td class="num font-mono">
                {{ m.promptTokens.toLocaleString() }}
              </td>
              <td class="num font-mono">
                {{ m.completionTokens.toLocaleString() }}
              </td>
              <td class="num font-mono strong-cell">
                {{ m.totalTokens.toLocaleString() }}
              </td>
              <td class="num font-mono">{{ m.sharePct }}%</td>
            </tr>
          </tbody>
        </table>
        <div v-else class="table-empty">
          No model consumption records in the selected window yet.
        </div>
      </div>

      <!-- Per-Request Line-Item Table -->
      <div v-else class="table-scroll">
        <table
          v-if="filteredRequests.length > 0"
          class="usage-table"
          aria-label="Per-request token consumption log"
        >
          <thead>
            <tr>
              <th>Time</th>
              <th>Provider</th>
              <th>Model</th>
              <th class="num">Prompt (1 req)</th>
              <th class="num">Completion (1 req)</th>
              <th class="num">Total (1 req)</th>
              <th class="num">Latency</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="req in filteredRequests" :key="req.id">
              <td class="font-mono">{{ formatTime(req.createdAt) }}</td>
              <td>
                <span class="prov-pill">
                  <span
                    class="legend-swatch"
                    :style="{ backgroundColor: PROVIDER_COLORS[req.provider] }"
                  ></span>
                  {{ req.provider }}
                </span>
              </td>
              <td class="font-mono">
                {{ req.modelId }}
                <span
                  v-if="req.fallbackFromProvider"
                  class="fallback-tag"
                  :title="`Fallback from ${req.fallbackFromProvider}`"
                >
                  ← {{ req.fallbackFromProvider }}
                </span>
              </td>
              <td class="num font-mono">
                {{ req.promptTokens.toLocaleString() }}
              </td>
              <td class="num font-mono">
                {{ req.completionTokens.toLocaleString() }}
              </td>
              <td class="num font-mono strong-cell">
                {{ req.totalTokens.toLocaleString() }}
              </td>
              <td class="num font-mono">{{ req.latencyMs }} ms</td>
              <td>
                <span :class="['req-status-pill', `st-${req.status}`]">
                  {{ statusLabel(req.status) }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-else class="table-empty">
          No individual requests recorded yet.
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.usage-dashboard {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 0;
}

.quota-alerts-panel {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quota-alerts-panel.has-alerts {
  box-shadow: inset 3px 0 0 var(--accent-warning);
}

.quota-banner-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.quota-banner-title {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-primary);
}

.quota-banner-title h3 {
  font-size: 0.98rem;
  font-weight: 600;
  margin: 0 0 2px;
}

.quota-sub {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin: 0;
}

.alerts-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.alert-card {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.alert-card.severity-warning {
  background: var(--alert-warning-bg);
}

.alert-card.severity-critical,
.alert-card.severity-cooldown {
  background: var(--alert-error-bg);
}

.alert-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.alert-badge-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.severity-pill {
  font-size: 0.7rem;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
  letter-spacing: 0.03em;
}

.pill-warning {
  background: rgba(245, 158, 11, 0.25);
  color: var(--alert-warning-text);
}

.pill-critical,
.pill-cooldown {
  background: rgba(239, 68, 68, 0.25);
  color: var(--alert-error-text);
}

.alert-provider-tag {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-primary);
}

.alert-pct {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text-primary);
}

.alert-message {
  font-size: 0.83rem;
  color: var(--text-primary);
  margin: 0;
}

.quota-progress-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.22);
  overflow: hidden;
}

.quota-progress-fill {
  height: 100%;
  transition: width 0.25s ease;
}

.fill-warning {
  background: var(--accent-warning);
}

.fill-critical,
.fill-cooldown {
  background: var(--accent-danger);
}

.alert-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.alert-action-hint {
  font-size: 0.76rem;
  color: var(--text-secondary);
}

.alert-btns {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.quota-drawer {
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.quota-save-notice {
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: var(--alert-success-bg);
  color: var(--alert-success-text);
  font-size: 0.8rem;
}

.quota-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(155px, 1fr));
  gap: 10px;
}

.q-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.q-field label {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.q-input {
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--bg-primary);
  color: var(--text-primary);
  font-size: 0.82rem;
  font-family: var(--font-family-mono);
}

.quota-form-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.quota-rules-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
}

.quota-rules-title {
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.quota-rule-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  background: var(--bg-primary);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
}

.quota-rule-info {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.quota-rule-info code {
  color: var(--accent-cyan);
  font-family: var(--font-family-mono);
}

.rule-meta {
  color: var(--text-secondary);
  font-size: 0.76rem;
}

.quota-rule-btns {
  display: flex;
  gap: 6px;
}

.dash-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dash-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-primary);
}

.dash-title {
  font-size: 1.05rem;
  font-weight: 600;
  margin: 0 0 2px;
}

.dash-subtitle {
  font-size: 0.8rem;
  color: var(--text-secondary);
  margin: 0;
}

.dash-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.live-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  border: none;
  background: var(--bg-surface);
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 700;
  cursor: pointer;
}

.live-pill.active {
  background: rgba(16, 185, 129, 0.16);
  color: var(--accent-success);
}

.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}

.window-pills {
  display: inline-flex;
  background: var(--bg-surface);
  border-radius: var(--radius-sm);
  padding: 2px;
  gap: 2px;
}

.window-btn,
.mini-tab {
  border: none;
  background: transparent;
  color: var(--text-secondary);
  padding: 4px 9px;
  border-radius: 4px;
  font-size: 0.75rem;
  font-weight: 600;
  cursor: pointer;
}

.window-btn.active,
.mini-tab.active {
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
}

.filter-select {
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--bg-surface);
  color: var(--text-primary);
  font-size: 0.78rem;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 12px;
}

.kpi-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kpi-label {
  font-size: 0.74rem;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.kpi-value {
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--text-primary);
}

.kpi-sub {
  font-size: 0.75rem;
  color: var(--text-secondary);
}

.charts-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 14px;
}

@media (max-width: 760px) {
  .charts-grid {
    grid-template-columns: 1fr;
  }
}

.chart-card,
.details-card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.chart-header,
.details-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.chart-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-primary);
}

.chart-title-row h4,
.details-header h4 {
  font-size: 0.92rem;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary);
}

.chart-legend-inline {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.legend-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 0.72rem;
  color: var(--text-secondary);
  text-transform: capitalize;
}

.legend-swatch {
  width: 8px;
  height: 8px;
  border-radius: 2px;
  display: inline-block;
  flex-shrink: 0;
}

.bar-chart-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bar-svg {
  width: 100%;
  height: auto;
  display: block;
}

.grid-lines line {
  stroke: var(--accent-muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.axis-label {
  fill: var(--text-muted);
  font-size: 10px;
  font-family: var(--font-family-mono);
}

.axis-y {
  text-anchor: end;
}

.axis-x {
  text-anchor: middle;
}

.bar-hit-area {
  fill: transparent;
}

.bar-column:hover .bar-hit-area {
  fill: var(--accent-muted);
}

.bar-seg {
  transition: opacity 120ms ease;
}

.chart-tooltip {
  font-size: 0.76rem;
  color: var(--text-primary);
  background: var(--bg-surface);
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  align-self: flex-start;
  font-family: var(--font-family-mono);
}

.chart-empty-hint {
  font-size: 0.78rem;
  color: var(--text-muted);
  padding: 4px 0;
}

.pie-mode-toggle {
  display: inline-flex;
  gap: 4px;
  background: var(--bg-surface);
  padding: 2px;
  border-radius: var(--radius-sm);
}

.pie-layout {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.pie-svg-box {
  width: 150px;
  height: 150px;
  flex-shrink: 0;
}

.pie-svg {
  width: 100%;
  height: 100%;
}

.pie-arc {
  transition: stroke-width 120ms ease;
  cursor: pointer;
}

.pie-center-val {
  fill: var(--text-primary);
  font-size: 18px;
  font-weight: 700;
  font-family: var(--font-family-mono);
}

.pie-center-lbl {
  fill: var(--text-muted);
  font-size: 9px;
  letter-spacing: 0.08em;
}

.pie-legend {
  flex: 1;
  min-width: 160px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 160px;
  overflow-y: auto;
}

.pie-legend-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  font-size: 0.78rem;
  cursor: pointer;
}

.pie-legend-row.highlighted,
.pie-legend-row:hover {
  background: var(--bg-surface);
}

.pie-legend-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.pie-name {
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pie-legend-right {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.pie-pct {
  color: var(--text-primary);
  font-weight: 600;
}

.table-scroll {
  overflow-x: auto;
}

.usage-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
}

.usage-table th {
  text-align: left;
  padding: 8px 10px;
  color: var(--text-muted);
  font-weight: 600;
  font-size: 0.74rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  border-bottom: 1px solid var(--accent-muted);
}

.usage-table td {
  padding: 8px 10px;
  color: var(--text-primary);
  border-bottom: 1px solid var(--accent-muted);
}

.usage-table .num {
  text-align: right;
}

.strong-cell {
  font-weight: 700;
}

.prov-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-transform: capitalize;
}

.fallback-tag {
  font-size: 0.7rem;
  color: var(--accent-warning);
  margin-left: 4px;
}

.req-status-pill {
  display: inline-block;
  font-size: 0.7rem;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 4px;
}

.st-success {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.st-fallback {
  background: var(--status-warning-bg);
  color: var(--status-warning-fg);
}

.st-rate_limited,
.st-error {
  background: var(--status-error-bg);
  color: var(--status-error-fg);
}

.table-empty {
  padding: 16px 4px;
  text-align: center;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.font-mono {
  font-family: var(--font-family-mono);
}

.btn-primary {
  padding: 7px 14px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  font-weight: 600;
  border: none;
  cursor: pointer;
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  background: var(--bg-surface);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.8rem;
  font-weight: 500;
  cursor: pointer;
}

.btn-danger {
  padding: 5px 10px;
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  border: none;
  border-radius: var(--radius-sm);
  font-size: 0.76rem;
  cursor: pointer;
}

.btn-sm {
  padding: 5px 11px;
  font-size: 0.78rem;
}

.btn-xs {
  padding: 3px 8px;
  font-size: 0.72rem;
}

.error-strip {
  padding: 8px 12px;
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
}
</style>
