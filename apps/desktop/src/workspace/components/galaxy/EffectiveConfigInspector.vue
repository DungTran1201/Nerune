<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type {
  AgentAuditEvent,
  AgentConfigVersion,
  EffectiveAgentConfiguration,
} from "@vrm/platform-contracts";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";

const props = defineProps<{
  system: StarSystemDefinition;
}>();

const store = useAppStore();
const loading = ref(false);
const error = ref<string | null>(null);
const config = ref<EffectiveAgentConfiguration | null>(null);
const versions = ref<AgentConfigVersion[]>([]);
const auditEvents = ref<AgentAuditEvent[]>([]);
const showVersions = ref(false);
const showAudit = ref(false);
const snapshotLabel = ref("");
const statusNotice = ref<string | null>(null);

const localFallbackConfig = computed<EffectiveAgentConfiguration>(() => {
  const agent = props.system.star.profile;
  const activeSkills = props.system.resources.skills
    .filter((s) => s.enabled)
    .map(({ source: _src, ...rest }) => ({
      ...rest,
      source:
        _src === "demo-fixture" ? ("builtin" as const) : ("user" as const),
    }));
  const effectiveRules = props.system.resources.rules
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority);
  const allowedTools = props.system.resources.tools
    .filter(
      (t) =>
        t.enabled &&
        t.agentAuthorized &&
        t.status === "ready" &&
        t.source === "f08-companion",
    )
    .map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      category:
        t.category === "Presentation" ||
        t.category === "Context" ||
        t.category === "System"
          ? (t.category as "Presentation" | "Context" | "System")
          : ("General" as const),
      permissionLevel: t.permissionLevel,
      requiresConfirmation: t.requiresConfirmation,
      parameters: t.parameters || {},
    }));

  const promptSections = [
    `You are ${agent.name} (${agent.role || "Personal Companion"}), an attentive personal desktop AI companion.`,
    `Personality: ${agent.personality}. Conversational Style: ${agent.conversationalStyle}.`,
    agent.systemInstructions ? `Instructions: ${agent.systemInstructions}` : "",
    effectiveRules.length > 0
      ? `Operational Rules to obey:\n${effectiveRules.map((r) => `- [${r.name}] ${r.content}`).join("\n")}`
      : "",
    activeSkills.length > 0
      ? `Active Skills:\n${activeSkills.map((s) => `- [${s.name}] ${s.content}`).join("\n")}`
      : "",
  ].filter(Boolean);

  return {
    agent,
    provider: agent.preferredProvider,
    model: agent.preferredModel,
    providerReady: true,
    activeSkills,
    inactiveBoundSkills: [],
    effectiveRules,
    allowedTools,
    boundExecutableTools: [],
    ineligibleTools: [],
    memoryPolicy: {
      memoryContextEnabled: agent.behaviorPreferences.memoryRetention,
      memoryLearningEnabled: agent.behaviorPreferences.memoryRetention,
      retentionPreference: agent.behaviorPreferences.memoryRetention,
    },
    systemPromptPreview: promptSections.join("\n\n"),
    configurationVersion: props.system.isDemo
      ? "demo_fixture"
      : "local_preview",
    validationErrors: [],
    warnings: props.system.isDemo
      ? ["Demo Fixture: not included in live Chat Runtime."]
      : [],
    computedAt: new Date().toISOString(),
  };
});

const effective = computed(() => config.value || localFallbackConfig.value);

async function loadEffectiveState() {
  if (
    props.system.isDemo ||
    !store.state.isAuthenticated ||
    store.state.isGuest
  ) {
    config.value = null;
    versions.value = [];
    auditEvents.value = [];
    return;
  }
  loading.value = true;
  error.value = null;
  try {
    const [eff, vers, aud] = await Promise.all([
      store.fetchEffectiveAgentConfig(props.system.agentId),
      store.listAgentConfigVersions(props.system.agentId),
      store.fetchAgentAuditEvents(props.system.agentId),
    ]);
    config.value = eff;
    versions.value = vers;
    auditEvents.value = aud;
  } catch (err: any) {
    error.value =
      err?.message || "Failed to load effective runtime configuration";
  } finally {
    loading.value = false;
  }
}

async function createSnapshot() {
  if (props.system.isDemo) return;
  try {
    await store.saveAgentConfigVersion(
      props.system.agentId,
      snapshotLabel.value.trim() || undefined,
    );
    snapshotLabel.value = "";
    statusNotice.value = "Configuration snapshot saved.";
    await loadEffectiveState();
  } catch (err: any) {
    error.value = err?.message || "Failed to save snapshot";
  }
}

async function restoreSnapshot(versionId: string) {
  if (props.system.isDemo) return;
  try {
    await store.restoreAgentConfigVersion(props.system.agentId, versionId);
    statusNotice.value = "Restored configuration snapshot.";
    await loadEffectiveState();
  } catch (err: any) {
    error.value = err?.message || "Failed to restore snapshot";
  }
}

onMounted(() => {
  void loadEffectiveState();
});

watch(
  () => [
    props.system.agentId,
    props.system.star.profile.updatedAt,
    props.system.resources.tools.length,
    props.system.resources.skills.length,
    props.system.resources.rules.length,
  ],
  () => {
    void loadEffectiveState();
  },
);
</script>

<template>
  <div id="galaxy-effective-config" class="effective-panel">
    <div class="section-head">
      <div>
        <div class="eyebrow">EFFECTIVE RUNTIME RESOLVER</div>
        <div class="ver-line">
          <span class="mono">{{ effective.configurationVersion }}</span>
          <button
            id="effective-refresh-btn"
            type="button"
            class="mini-btn"
            :disabled="loading"
            @click="loadEffectiveState"
          >
            {{ loading ? "Syncing..." : "Refresh" }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="error" class="alert-box error">{{ error }}</div>
    <div v-if="statusNotice" class="alert-box ok">{{ statusNotice }}</div>

    <div
      v-for="(errMsg, idx) in effective.validationErrors"
      :key="'err-' + idx"
      class="alert-box error"
    >
      {{ errMsg }}
    </div>

    <div
      v-for="(warnMsg, idx) in effective.warnings"
      :key="'warn-' + idx"
      class="alert-box warn"
    >
      {{ warnMsg }}
    </div>

    <div class="effective-two-col">
      <!-- Left Column: Provider, Tools, Skills/Rules & History -->
      <div class="eff-col-left">
        <!-- Provider & Model Readiness -->
        <div class="summary-card">
          <div class="card-title">Provider &amp; Model</div>
          <div class="kv-row">
            <span
              >{{ effective.provider }} /
              <strong class="mono">{{ effective.model }}</strong></span
            >
            <strong :class="effective.providerReady ? 'ok-text' : 'warn-text'">
              {{
                effective.providerReady
                  ? "Ready"
                  : effective.providerStatusMessage || "Offline"
              }}
            </strong>
          </div>
          <div class="kv-row">
            <span>Memory Policy</span>
            <strong>
              {{
                effective.memoryPolicy.memoryContextEnabled
                  ? "Context On"
                  : "Context Off"
              }}
              ·
              {{
                effective.memoryPolicy.memoryLearningEnabled
                  ? "Learning On"
                  : "Learning Off"
              }}
            </strong>
          </div>
        </div>

        <!-- Eligible vs Ineligible Tools -->
        <div class="summary-card">
          <div class="card-title">
            Tools ({{ effective.allowedTools.length }} Ready /
            {{ effective.ineligibleTools.length }} Excluded)
          </div>
          <div v-if="effective.allowedTools.length === 0" class="empty-note">
            No executable F08 tools active.
          </div>
          <div v-for="t in effective.allowedTools" :key="t.id" class="item-row">
            <span class="mono">{{ t.name }}</span>
            <span class="pill ready">
              {{ t.requiresConfirmation ? "CONFIRM" : "READY" }}
            </span>
          </div>
          <div
            v-for="ex in effective.ineligibleTools"
            :key="ex.tool.id"
            class="item-row excluded"
            :title="ex.reason"
          >
            <span>{{ ex.tool.name }}</span>
            <span class="pill off">{{ ex.reasonCode }}</span>
          </div>
        </div>

        <!-- Active Skills & Prioritized Rules Summary -->
        <div class="summary-card">
          <div class="card-title">
            Skills ({{ effective.activeSkills.length }}) · Rules ({{
              effective.effectiveRules.length
            }})
          </div>
          <div v-for="s in effective.activeSkills" :key="s.id" class="item-row">
            <span>{{ s.name }}</span>
            <span class="pill">{{ s.category }}</span>
          </div>
          <div
            v-for="r in effective.effectiveRules"
            :key="r.id"
            class="item-row"
          >
            <span>P{{ r.priority }} · {{ r.name }}</span>
            <span
              class="pill"
              :class="r.scope === 'global' ? 'global' : 'agent'"
            >
              {{ r.scope.toUpperCase() }}
            </span>
          </div>
        </div>

        <!-- Versioning & Audit Toggles (Saved Agents Only) -->
        <div v-if="!system.isDemo" class="summary-card">
          <div class="history-tabs">
            <button
              id="effective-toggle-versions-btn"
              type="button"
              class="mini-btn"
              :class="{ primary: showVersions }"
              @click="showVersions = !showVersions"
            >
              Snapshots ({{ versions.length }})
            </button>
            <button
              id="effective-toggle-audit-btn"
              type="button"
              class="mini-btn"
              :class="{ primary: showAudit }"
              @click="showAudit = !showAudit"
            >
              Audit ({{ auditEvents.length }})
            </button>
          </div>
          <div v-if="showVersions" class="version-box">
            <div class="snapshot-form">
              <input
                v-model="snapshotLabel"
                type="text"
                class="compact-input"
                placeholder="Label (optional)"
              />
              <button
                id="effective-save-version-btn"
                type="button"
                class="mini-btn primary"
                @click="createSnapshot"
              >
                Save
              </button>
            </div>
            <div v-for="v in versions" :key="v.id" class="item-row">
              <span
                ><strong>v{{ v.versionNumber }}</strong> · {{ v.label }}</span
              >
              <button
                type="button"
                class="mini-btn"
                @click="restoreSnapshot(v.id)"
              >
                Restore
              </button>
            </div>
          </div>
          <div v-if="showAudit" class="version-box">
            <div v-if="auditEvents.length === 0" class="empty-note">
              No audit events recorded yet.
            </div>
            <div
              v-for="ev in auditEvents.slice(0, 6)"
              :key="ev.id"
              class="item-row"
            >
              <span>{{ ev.eventType }}</span>
              <span class="pill">{{ ev.status }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Right Column Dedicated to Effective System Prompt Preview -->
      <div class="eff-col-right">
        <div class="summary-card full-height-card">
          <div class="card-title">System Prompt Preview (Chat Runtime)</div>
          <pre id="effective-prompt-preview" class="prompt-pre">{{
            effective.systemPromptPreview
          }}</pre>
        </div>
      </div>
    </div>

    <!-- Versioning & Audit integrated inside Left Column above -->
  </div>
</template>

<style scoped>
.effective-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.effective-two-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 10px;
  align-items: start;
}

.eff-col-left,
.eff-col-right {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.full-height-card {
  height: 100%;
}

.history-tabs {
  display: flex;
  gap: 6px;
}

.eyebrow {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #38bdf8;
}

.ver-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 2px;
  font-size: 0.7rem;
  color: #94a3b8;
}

.alert-box {
  padding: 7px 9px;
  border-radius: 7px;
  font-size: 0.72rem;
  line-height: 1.4;
}
.alert-box.error {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid rgba(248, 113, 113, 0.35);
  color: #fecaca;
}
.alert-box.warn {
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(251, 191, 36, 0.35);
  color: #fde68a;
}
.alert-box.ok {
  background: rgba(16, 185, 129, 0.14);
  border: 1px solid rgba(52, 211, 153, 0.35);
  color: #a7f3d0;
}

.summary-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.22);
  border: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.card-title {
  font-size: 0.68rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
}

.kv-row,
.item-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 0.72rem;
  color: #cbd5e1;
}

.item-row.excluded {
  opacity: 0.72;
}

.sub-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ok-text {
  color: #6ee7b7;
}
.warn-text {
  color: #fcd34d;
}

.pill {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}
.pill.ready {
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}
.pill.off {
  background: rgba(239, 68, 68, 0.16);
  color: #fca5a5;
}
.pill.global {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}
.pill.agent {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
}

.collapse-btn {
  display: flex;
  justify-content: space-between;
  width: 100%;
  background: transparent;
  border: none;
  padding: 0;
  color: #e2e8f0;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.prompt-pre {
  margin: 4px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: rgba(2, 6, 23, 0.3);
  border: 1px solid rgba(148, 163, 184, 0.18);
  color: #e2e8f0;
  font-size: 0.68rem;
  line-height: 1.45;
  white-space: pre-wrap;
  max-height: 265px;
  overflow-y: auto;
  font-family: var(--font-family-mono);
}

.snapshot-form {
  display: flex;
  gap: 6px;
}

.compact-input {
  flex: 1;
  min-width: 0;
  padding: 4px 7px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(2, 6, 23, 0.7);
  color: #f8fafc;
  font-size: 0.71rem;
}

.mini-btn {
  padding: 3px 8px;
  border-radius: 5px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(30, 41, 59, 0.8);
  color: #e2e8f0;
  font-size: 0.68rem;
  cursor: pointer;
}
.mini-btn.primary {
  border-color: rgba(56, 189, 248, 0.45);
  background: rgba(14, 116, 144, 0.45);
}

.version-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.audit-row {
  padding: 5px 6px;
  border-radius: 5px;
  background: rgba(2, 6, 23, 0.55);
  font-size: 0.68rem;
}
.audit-top {
  display: flex;
  justify-content: space-between;
  color: #93c5fd;
}
.audit-summary {
  margin-top: 2px;
  color: #cbd5e1;
}

.empty-note {
  font-size: 0.7rem;
  color: #64748b;
}

.mono {
  font-family: var(--font-family-mono);
}
</style>
