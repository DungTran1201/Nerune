<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  MemoryClaimDTO,
  MemorySynapseDTO,
  SensitiveMemoryPolicy,
  TrustState,
  VisibilityScope,
} from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";
import NeuralGraphCanvas from "../components/NeuralGraphCanvas.vue";

const store = useAppStore();

type ObservatoryTab = "explorer" | "activity" | "graph" | "trash";

const activeAreaTab = ref<ObservatoryTab>("explorer");
const searchQuery = ref("");
const trustFilter = ref<TrustState | "all">("all");
const visibilityFilter = ref<VisibilityScope | "all">("all");

const noticeMessage = ref<string | null>(null);
const localError = ref<string | null>(null);
const selectedSynapseNote = ref<string | null>(null);
const confirmingHardForgetId = ref<string | null>(null);
const confirmingForgetAll = ref(false);

const exportedBundleJson = ref<string | null>(null);
const exportedChecksum = ref<string | null>(null);
const restoreInputJson = ref("");

const overview = computed(() => store.state.memoryOverview);
const selectedDetail = computed(() => store.state.selectedClaimDetail);
const learningLog = computed(() => store.state.memoryLearningLog);
const graphView = computed(() => store.state.memoryObservatoryGraph);
const trashItems = computed(() => store.state.memoryTrash);

const filteredTopics = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const tFilter = trustFilter.value;
  const vFilter = visibilityFilter.value;

  return store.state.memoryTopics
    .map((topic) => {
      const matchingClaims = topic.claims.filter((c) => {
        if (tFilter !== "all" && c.trustState !== tFilter) return false;
        if (vFilter !== "all" && c.visibilityScope !== vFilter) return false;
        if (!q) return true;
        return (
          c.statement.toLowerCase().includes(q) ||
          topic.label.toLowerCase().includes(q) ||
          topic.canonicalKey.toLowerCase().includes(q) ||
          (c.subjectSlot ? c.subjectSlot.toLowerCase().includes(q) : false)
        );
      });
      return { ...topic, claims: matchingClaims };
    })
    .filter((t) => t.claims.length > 0);
});

const agentNameMap = computed(() => {
  const map = new Map<string, string>();
  for (const a of store.state.agents) {
    map.set(a.id, a.name);
  }
  return map;
});

onMounted(() => {
  if (store.state.isAuthenticated) {
    void store.loadObservatoryData();
  }
});

function showNotice(msg: string) {
  noticeMessage.value = msg;
  setTimeout(() => {
    if (noticeMessage.value === msg) noticeMessage.value = null;
  }, 3000);
}

function agentLabel(agentId: string | null): string {
  if (!agentId) return "Global Scope";
  return agentNameMap.value.get(agentId) || agentId;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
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

async function inspectClaim(claimId: string) {
  localError.value = null;
  selectedSynapseNote.value = null;
  await store.fetchClaimDetail(claimId);
}

function handleSelectSynapse(syn: MemorySynapseDTO) {
  selectedSynapseNote.value = `Synapse [${syn.relType}] (${Math.round(syn.weight * 100)}% weight, evidence=${syn.evidenceCount})`;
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
    localError.value = "Paste a verified backup JSON bundle first.";
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    const res = await store.restoreVerifiedMemory(parsed);
    restoreInputJson.value = "";
    showNotice(
      `Restored ${res.restoredClaims} claim(s) (${res.tombstonedSkipped} tombstoned skipped).`,
    );
  } catch (err: any) {
    localError.value = err?.message || "Verified backup restore failed";
  }
}
</script>

<template>
  <div class="view-container">
    <!-- Header -->
    <div class="section-header">
      <div class="header-text">
        <h2>Memory & Privacy Vault</h2>
        <p>
          Read-Only Autonomous Memory Observatory — inspect learned topics,
          verify evidence provenance, tune the 5-setting learning matrix, or
          safely forget entries without manual graph editing.
        </p>
      </div>
      <div class="header-actions">
        <button
          id="refresh-observatory-btn"
          type="button"
          class="secondary-btn"
          :disabled="store.state.memoryObservatoryLoading"
          @click="store.loadObservatoryData()"
        >
          <AppIcon name="refresh" size="13" />
          <span>Refresh Observatory</span>
        </button>
      </div>
    </div>

    <!-- Autonomous Model Banner (No manual CRUD allowed) -->
    <div id="readonly-observatory-notice" class="info-banner">
      <AppIcon name="shield" size="15" />
      <span>
        Autonomous Memory Engine manages Topics, Claims &amp; Synapses strictly
        from conversation. Direct graph CRUD is disabled; use Corroborate,
        Contest, Hide, or Forget controls below.
      </span>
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
        class="action-link-btn"
        @click="store.loadObservatoryData()"
      >
        Retry
      </button>
    </div>

    <!-- Area 1: Overview & 5-Setting Policy Matrix -->
    <section id="area-overview" class="observatory-section">
      <div class="section-subheader">
        <h3>1. Overview &amp; 5-Setting Privacy Matrix</h3>
        <span class="storage-pill mono">
          {{ overview?.storageMode || "local_sqlite_wal" }}
        </span>
      </div>

      <div class="stats-grid">
        <div class="stat-pill">
          <span class="stat-num">{{ overview?.counts.topics ?? 0 }}</span>
          <span class="stat-lbl">Topics</span>
        </div>
        <div class="stat-pill">
          <span class="stat-num">{{ overview?.counts.activeClaims ?? 0 }}</span>
          <span class="stat-lbl">Active Claims</span>
        </div>
        <div class="stat-pill">
          <span class="stat-num">{{
            overview?.counts.corroboratedClaims ?? 0
          }}</span>
          <span class="stat-lbl">Corroborated</span>
        </div>
        <div class="stat-pill">
          <span class="stat-num">{{
            overview?.counts.contestedClaims ?? 0
          }}</span>
          <span class="stat-lbl">Contested</span>
        </div>
        <div class="stat-pill">
          <span class="stat-num">{{
            overview?.counts.workingMemoryCount ?? 0
          }}</span>
          <span class="stat-lbl">Working Memory</span>
        </div>
        <div class="stat-pill">
          <span class="stat-num">{{
            overview?.counts.softForgottenClaims ?? 0
          }}</span>
          <span class="stat-lbl">In Trash (30d)</span>
        </div>
      </div>

      <div v-if="overview?.profile" class="policy-matrix-card">
        <div class="policy-row">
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
            <span>Sensitive Policy:</span>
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
          v-if="overview.agentPolicies.length > 0"
          class="agent-policies-grid"
        >
          <div
            v-for="ap in overview.agentPolicies"
            :key="ap.agentId"
            class="agent-policy-item"
          >
            <span class="agent-policy-name">{{ agentLabel(ap.agentId) }}</span>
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
              <span>Context Recall</span>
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
              <span>Auto-Learn</span>
            </label>
          </div>
        </div>
      </div>
    </section>

    <!-- Observatory Sub-Navigation (Areas 2, 4, 5, 6) -->
    <div class="observatory-tabs">
      <button
        id="tab-observatory-explorer"
        type="button"
        :class="['tab-btn', { active: activeAreaTab === 'explorer' }]"
        @click="activeAreaTab = 'explorer'"
      >
        Topics &amp; Claims ({{ filteredTopics.length }})
      </button>
      <button
        id="tab-observatory-activity"
        type="button"
        :class="['tab-btn', { active: activeAreaTab === 'activity' }]"
        @click="activeAreaTab = 'activity'"
      >
        Activity &amp; Working Memory
      </button>
      <button
        id="tab-observatory-graph"
        type="button"
        :class="['tab-btn', { active: activeAreaTab === 'graph' }]"
        @click="activeAreaTab = 'graph'"
      >
        Read-Only Graph ({{ graphView?.claims.length ?? 0 }})
      </button>
      <button
        id="tab-observatory-trash"
        type="button"
        :class="['tab-btn', { active: activeAreaTab === 'trash' }]"
        @click="activeAreaTab = 'trash'"
      >
        Trash &amp; Backup ({{ trashItems.length }})
      </button>
    </div>

    <div
      v-if="store.state.memoryObservatoryLoading"
      id="observatory-loading"
      class="empty-state"
    >
      Loading Autonomous Memory Observatory...
    </div>

    <div v-else class="observatory-grid">
      <div class="observatory-main">
        <!-- Area 2: Topics & Claims Explorer -->
        <section v-if="activeAreaTab === 'explorer'" id="area-explorer">
          <div class="controls-bar">
            <input
              v-model="searchQuery"
              type="text"
              class="search-input"
              placeholder="Filter topics, claims, or subject slots..."
            />
            <select
              id="filter-trust-state"
              v-model="trustFilter"
              class="filter-select"
            >
              <option value="all">All Trust States</option>
              <option value="corroborated">Corroborated</option>
              <option value="unverified">Unverified</option>
              <option value="contested">Contested</option>
              <option value="retracted">Retracted</option>
            </select>
            <select
              id="filter-visibility-scope"
              v-model="visibilityFilter"
              class="filter-select"
            >
              <option value="all">All Visibility</option>
              <option value="user_global">User Global</option>
              <option value="agent_scoped">Agent Scoped</option>
              <option value="user_private">Hidden (user_private)</option>
            </select>
          </div>

          <div v-if="filteredTopics.length === 0" class="empty-state">
            No topics or active claims match the current filters.
          </div>

          <div
            v-for="topic in filteredTopics"
            :key="topic.id"
            class="topic-group"
          >
            <div class="topic-header">
              <div>
                <span class="topic-title">{{ topic.label }}</span>
                <span class="topic-key mono">{{ topic.canonicalKey }}</span>
              </div>
              <span class="domain-pill">{{ topic.domainKind }}</span>
            </div>

            <div class="memory-list">
              <article
                v-for="claim in topic.claims"
                :key="claim.id"
                :class="[
                  'memory-card',
                  {
                    selected: selectedDetail?.claim.id === claim.id,
                    hiddenClaim: claim.visibilityScope === 'user_private',
                  },
                ]"
              >
                <div class="memory-meta">
                  <span :class="['trust-pill', claim.trustState]">
                    {{ claim.trustState }}
                  </span>
                  <span class="scope-pill">{{ claim.visibilityScope }}</span>
                  <span class="provenance-pill">{{
                    claim.provenanceSource
                  }}</span>
                  <span class="confidence-tag">
                    {{ Math.round(claim.confidence * 100) }}% · Recalled
                    {{ claim.accessCount }}x
                  </span>
                </div>

                <p class="memory-content">{{ claim.statement }}</p>

                <div class="memory-footer">
                  <div class="left-card-actions">
                    <button
                      type="button"
                      class="action-link-btn inspect-claim-btn"
                      @click="inspectClaim(claim.id)"
                    >
                      Inspect Evidence &amp; Versions
                    </button>
                    <button
                      v-if="claim.trustState !== 'corroborated'"
                      type="button"
                      class="action-link-btn confirm-candidate-btn"
                      @click="handleFeedback(claim.id, 'corroborate')"
                    >
                      Corroborate
                    </button>
                    <button
                      v-if="claim.trustState !== 'contested'"
                      type="button"
                      class="action-link-btn"
                      @click="handleFeedback(claim.id, 'contest')"
                    >
                      Contest
                    </button>
                    <button
                      type="button"
                      class="action-link-btn toggle-visibility-btn"
                      @click="handleToggleVisibility(claim)"
                    >
                      {{
                        claim.visibilityScope === "user_private"
                          ? "Unhide"
                          : "Hide"
                      }}
                    </button>
                    <button
                      type="button"
                      class="action-link-btn soft-forget-btn"
                      @click="handleSoftForget(claim.id)"
                    >
                      Soft Forget
                    </button>
                  </div>

                  <div
                    v-if="confirmingHardForgetId === claim.id"
                    class="inline-confirm-actions"
                  >
                    <span class="confirm-prompt">Purge forever?</span>
                    <button
                      type="button"
                      class="btn-confirm-forget"
                      @click="handleHardForget(claim.id)"
                    >
                      Confirm Purge
                    </button>
                    <button
                      type="button"
                      class="btn-cancel-delete"
                      @click="confirmingHardForgetId = null"
                    >
                      Cancel
                    </button>
                  </div>
                  <button
                    v-else
                    type="button"
                    class="delete-btn hard-forget-btn"
                    @click="confirmingHardForgetId = claim.id"
                  >
                    Hard Forget
                  </button>
                </div>
              </article>
            </div>
          </div>
        </section>

        <!-- Area 4: Learning Activity & Working Memory -->
        <section v-if="activeAreaTab === 'activity'" id="area-learning-log">
          <div class="activity-split">
            <div class="inspector-section">
              <h4>Working Memory (Session &amp; 24h TTL)</h4>
              <div
                v-if="!learningLog || learningLog.workingMemory.length === 0"
                class="empty-state small"
              >
                No active working memory notes right now.
              </div>
              <div v-else class="log-list">
                <div
                  v-for="wm in learningLog.workingMemory"
                  :key="wm.id"
                  class="log-item"
                >
                  <span class="domain-pill">{{ wm.scopeKind }}</span>
                  <p class="log-summary">{{ wm.content }}</p>
                  <span class="date-tag">
                    Expires: {{ formatDate(wm.ttlExpiresAt) }}
                  </span>
                </div>
              </div>
            </div>

            <div class="inspector-section">
              <h4>
                Autonomous Learning Events
                <span v-if="learningLog" class="mono text-xs">
                  (Pending: {{ learningLog.jobStats.pending }}, Completed:
                  {{ learningLog.jobStats.completed }}, Dead-Letter:
                  {{ learningLog.jobStats.deadLetter }})
                </span>
              </h4>
              <div
                v-if="!learningLog || learningLog.events.length === 0"
                class="empty-state small"
              >
                No autonomous learning events recorded yet.
              </div>
              <div v-else class="log-list">
                <div
                  v-for="ev in learningLog.events"
                  :key="ev.id"
                  class="log-item"
                >
                  <span class="event-pill">{{ ev.eventType }}</span>
                  <p class="log-summary">{{ ev.summary }}</p>
                  <span class="date-tag">{{ formatDate(ev.createdAt) }}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Area 5: Read-Only Interactive Knowledge Graph -->
        <section v-if="activeAreaTab === 'graph'" id="area-graph">
          <NeuralGraphCanvas
            :topics="graphView?.topics || []"
            :claims="graphView?.claims || []"
            :synapses="graphView?.synapses || []"
            :selected-claim-id="selectedDetail?.claim.id || null"
            @select-claim="inspectClaim"
            @select-synapse="handleSelectSynapse"
          />
          <p v-if="selectedSynapseNote" class="notice-banner">
            {{ selectedSynapseNote }}
          </p>
        </section>

        <!-- Area 6: Trash (30d Soft-Forgotten) & Verified Backup/Restore -->
        <section v-if="activeAreaTab === 'trash'" id="area-trash">
          <div class="inspector-section">
            <h4>Trash Center (Soft-Forgotten Claims — 30-Day Grace)</h4>
            <div v-if="trashItems.length === 0" class="empty-state small">
              Trash is empty.
            </div>
            <div v-else class="memory-list">
              <div
                v-for="item in trashItems"
                :key="item.id"
                class="memory-card"
              >
                <p class="memory-content">{{ item.statement }}</p>
                <div class="memory-footer">
                  <span class="date-tag">
                    Purges: {{ formatDate(item.purgeAfterAt) }}
                  </span>
                  <div class="left-card-actions">
                    <button
                      type="button"
                      class="action-link-btn confirm-candidate-btn restore-trash-btn"
                      @click="handleRestoreFromTrash(item.id)"
                    >
                      Restore to Active
                    </button>
                    <button
                      type="button"
                      class="delete-btn"
                      @click="handleHardForget(item.id)"
                    >
                      Purge Permanently
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="backup-panel">
            <h4>Verified Export, Restore &amp; Full Purge</h4>
            <div class="backup-actions">
              <button
                id="export-backup-btn"
                type="button"
                class="secondary-btn"
                @click="handleExportBackup"
              >
                Export Verified JSON (SHA-256)
              </button>

              <div v-if="confirmingForgetAll" class="inline-confirm-actions">
                <span class="confirm-prompt"
                  >Purge ALL memories irreversibly?</span
                >
                <button
                  id="confirm-forget-all-btn"
                  type="button"
                  class="btn-confirm-forget"
                  @click="handleForgetAll"
                >
                  Confirm Purge All
                </button>
                <button
                  type="button"
                  class="btn-cancel-delete"
                  @click="confirmingForgetAll = false"
                >
                  Cancel
                </button>
              </div>
              <button
                v-else
                id="forget-all-btn"
                type="button"
                class="delete-btn"
                @click="confirmingForgetAll = true"
              >
                Forget All Memories
              </button>
            </div>

            <div v-if="exportedBundleJson" class="export-preview">
              <p class="mono text-xs">
                Checksum SHA-256: {{ exportedChecksum }}
              </p>
              <textarea
                readonly
                class="backup-textarea mono"
                rows="4"
                :value="exportedBundleJson"
              ></textarea>
            </div>

            <div class="restore-box">
              <label for="restore-bundle-input">
                Restore Verified Backup Bundle (suppressed against tombstones):
              </label>
              <textarea
                id="restore-bundle-input"
                v-model="restoreInputJson"
                class="backup-textarea mono"
                rows="3"
                placeholder="Paste verified JSON export bundle..."
              ></textarea>
              <button
                id="restore-backup-btn"
                type="button"
                class="secondary-btn"
                @click="handleRestoreBackup"
              >
                Restore Verified Backup
              </button>
            </div>
          </div>
        </section>
      </div>

      <!-- Area 3: Evidence & Version Inspector -->
      <aside
        v-if="selectedDetail"
        id="claim-inspector-panel"
        class="inspector-panel"
      >
        <div class="inspector-header">
          <div>
            <h3>Claim Inspector</h3>
            <span class="mono text-xs">
              {{ selectedDetail.topic?.label || selectedDetail.claim.topicId }}
            </span>
          </div>
          <button
            type="button"
            class="close-inspector-btn"
            @click="store.state.selectedClaimDetail = null"
          >
            ✕
          </button>
        </div>

        <p class="inspector-statement">{{ selectedDetail.claim.statement }}</p>

        <div class="inspector-meta-grid">
          <span>Trust: {{ selectedDetail.claim.trustState }}</span>
          <span>Scope: {{ selectedDetail.claim.visibilityScope }}</span>
          <span>Privacy: {{ selectedDetail.claim.privacyClassification }}</span>
          <span>Provenance: {{ selectedDetail.claim.provenanceSource }}</span>
        </div>

        <div class="inspector-section">
          <h4>Provenance Lineage ({{ selectedDetail.evidence.length }})</h4>
          <div
            v-for="ev in selectedDetail.evidence"
            :key="ev.id"
            class="prov-item"
          >
            <span class="prov-badge">
              {{ ev.sourceKind }} · {{ ev.stance }} · {{ ev.actor }}
            </span>
            <p class="prov-excerpt">{{ ev.excerpt }}</p>
            <span class="date-tag">{{ formatDate(ev.capturedAt) }}</span>
          </div>
        </div>

        <div class="inspector-section">
          <h4>Version History ({{ selectedDetail.versions.length }})</h4>
          <div
            v-for="ver in selectedDetail.versions"
            :key="ver.id"
            class="ver-item"
          >
            <span class="mono">
              v{{ ver.versionNumber }} · {{ ver.trustStateSnapshot }} ·
              {{ ver.lifecycleStateSnapshot }}
            </span>
            <p class="prov-excerpt">{{ ver.statementSnapshot }}</p>
            <span class="date-tag">
              {{ ver.changeReason }} · {{ formatDate(ver.createdAt) }}
            </span>
          </div>
        </div>

        <div class="inspector-section">
          <h4>Connected Synapses ({{ selectedDetail.synapses.length }})</h4>
          <div
            v-for="syn in selectedDetail.synapses"
            :key="syn.id"
            class="syn-item"
          >
            <span class="mono">
              {{ syn.relType }} (w={{ syn.weight }}, n={{ syn.evidenceCount }})
            </span>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.view-container {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: clamp(18px, 3vw, 32px) clamp(14px, 2.5vw, 24px);
  box-sizing: border-box;
  min-width: 0;
}

.section-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.section-header h2 {
  font-size: clamp(1.35rem, 2.8vw, 1.75rem);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 4px;
}

.section-header p {
  color: var(--text-secondary);
  margin: 0;
  max-width: 720px;
  font-size: 0.9rem;
}

.info-banner,
.notice-banner,
.error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  margin-bottom: 14px;
  font-size: 0.85rem;
}

.info-banner {
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  justify-content: flex-start;
}

.notice-banner {
  background: rgba(16, 185, 129, 0.14);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #34d399;
}

.error-banner {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid rgba(239, 68, 68, 0.4);
  color: #f87171;
}

.observatory-section {
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 16px;
  margin-bottom: 16px;
}

.section-subheader {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.section-subheader h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--text-primary);
}

.storage-pill {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: 0.75rem;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}

.stat-pill {
  background: var(--bg-secondary);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-num {
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
}

.stat-lbl {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.policy-matrix-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}

.policy-row {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: center;
}

.policy-toggle,
.policy-select-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 0.85rem;
  color: var(--text-primary);
}

.agent-policies-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 8px;
}

.agent-policy-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  background: var(--bg-secondary);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
}

.agent-policy-name {
  font-weight: 600;
  font-size: 0.84rem;
  color: var(--text-primary);
  margin-right: auto;
}

.observatory-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.tab-btn,
.secondary-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 0.84rem;
  cursor: pointer;
}

.tab-btn.active {
  background: var(--accent-primary);
  color: #ffffff;
  border-color: var(--accent-primary);
}

.observatory-grid {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  flex-wrap: wrap;
}

.observatory-main {
  flex: 1 1 600px;
  min-width: 0;
}

.controls-bar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.search-input,
.filter-select {
  padding: 7px 12px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  color: var(--text-primary);
  font-size: 0.85rem;
}

.search-input {
  flex: 1 1 220px;
}

.topic-group {
  margin-bottom: 16px;
}

.topic-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  gap: 8px;
}

.topic-title {
  font-weight: 600;
  color: var(--text-primary);
  margin-right: 8px;
}

.topic-key {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.domain-pill,
.trust-pill,
.scope-pill,
.provenance-pill,
.event-pill {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.74rem;
  background: var(--bg-tertiary);
  color: var(--text-secondary);
}

.trust-pill.corroborated {
  background: rgba(16, 185, 129, 0.16);
  color: #34d399;
}

.trust-pill.unverified {
  background: rgba(245, 158, 11, 0.16);
  color: #fbbf24;
}

.trust-pill.contested {
  background: rgba(239, 68, 68, 0.16);
  color: #f87171;
}

.memory-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.memory-card {
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 12px 14px;
}

.memory-card.selected {
  border-color: var(--accent-primary);
}

.memory-card.hiddenClaim {
  opacity: 0.78;
}

.memory-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-bottom: 6px;
}

.confidence-tag,
.date-tag {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.memory-content {
  margin: 0 0 10px;
  color: var(--text-primary);
  font-size: 0.92rem;
}

.memory-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.left-card-actions,
.inline-confirm-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.action-link-btn,
.delete-btn,
.btn-confirm-forget,
.btn-cancel-delete {
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
}

.confirm-candidate-btn {
  color: #34d399;
}

.delete-btn,
.btn-confirm-forget {
  color: #f87171;
}

.inspector-panel {
  flex: 0 1 340px;
  min-width: 280px;
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 14px;
}

.inspector-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 10px;
}

.inspector-header h3 {
  margin: 0;
  font-size: 1rem;
  color: var(--text-primary);
}

.close-inspector-btn {
  background: transparent;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
}

.inspector-statement {
  font-size: 0.9rem;
  color: var(--text-primary);
  margin: 0 0 10px;
}

.inspector-meta-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--text-secondary);
  margin-bottom: 12px;
}

.inspector-section {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}

.inspector-section h4 {
  margin: 0 0 8px;
  font-size: 0.85rem;
  color: var(--text-primary);
}

.prov-item,
.ver-item,
.syn-item,
.log-item {
  background: var(--bg-secondary);
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  margin-bottom: 6px;
  font-size: 0.8rem;
}

.prov-excerpt,
.log-summary {
  margin: 4px 0;
  color: var(--text-primary);
}

.activity-split {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 14px;
}

.backup-panel {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.backup-actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
}

.backup-textarea {
  width: 100%;
  box-sizing: border-box;
  background: var(--bg-secondary);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 8px;
  font-size: 0.78rem;
}

.restore-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 0.82rem;
  color: var(--text-secondary);
}

.empty-state {
  padding: 28px 16px;
  text-align: center;
  color: var(--text-secondary);
  background: var(--bg-card);
  border-radius: var(--radius-md);
}

.empty-state.small {
  padding: 14px;
}

.mono {
  font-family: var(--font-family-mono);
}

.text-xs {
  font-size: 0.74rem;
}
</style>
