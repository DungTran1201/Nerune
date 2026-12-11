<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AsteroidDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  asteroid: AsteroidDefinition;
  agentName: string;
  agentId?: string;
  hideBackLink?: boolean;
  backLabel?: string;
}>();

const emit = defineEmits<{
  (e: "back-to-system"): void;
  (e: "expanded-change", expanded: boolean): void;
}>();

const store = useAppStore();
const expanded = ref(false);
const busy = ref(false);
const editing = ref(false);
const confirmDelete = ref(false);
const confirmScopeChange = ref<"global" | "agent" | null>(null);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

watch(
  expanded,
  (val) => {
    emit("expanded-change", val);
  },
  { immediate: true },
);

const draft = reactive({
  name: "",
  content: "",
  priority: 1,
});

const sourceRule = computed(() =>
  store.state.rules.find((r) => r.id === props.asteroid.resourceId),
);

watch(
  () => props.asteroid,
  (ast) => {
    error.value = null;
    notice.value = null;
    editing.value = false;
    confirmDelete.value = false;
    confirmScopeChange.value = null;
    const r = sourceRule.value;
    draft.name = r?.name || ast.name;
    draft.content = r?.content || ast.content;
    draft.priority = r?.priority ?? ast.priority ?? 1;
  },
  { immediate: true, deep: true },
);

async function toggleEnabled() {
  if (props.asteroid.isDemo) return;
  error.value = null;
  busy.value = true;
  try {
    await store.updateRule(props.asteroid.resourceId, {
      enabled: !props.asteroid.enabled,
    });
  } finally {
    busy.value = false;
  }
}

async function saveEdit() {
  if (props.asteroid.isDemo) return;
  if (!draft.name.trim() || !draft.content.trim()) {
    error.value = "Rule name and statement are required.";
    return;
  }
  error.value = null;
  busy.value = true;
  try {
    await store.updateRule(props.asteroid.resourceId, {
      name: draft.name.trim(),
      content: draft.content.trim(),
      priority: Math.max(1, Number(draft.priority) || 1),
    });
    editing.value = false;
    notice.value = "Saved rule update.";
  } finally {
    busy.value = false;
  }
}

async function applyConfirmedScopeChange() {
  if (props.asteroid.isDemo || !confirmScopeChange.value) return;
  const targetScope = confirmScopeChange.value;
  error.value = null;
  busy.value = true;
  try {
    if (targetScope === "agent") {
      if (!props.agentId) {
        error.value = "Agent ID required to scope rule to this agent.";
        return;
      }
      await store.updateRule(props.asteroid.resourceId, {
        scope: "agent",
        applicableAgentId: props.agentId,
      });
      notice.value = `Converted rule to Agent-specific (${props.agentName}).`;
    } else {
      await store.updateRule(props.asteroid.resourceId, {
        scope: "global",
        applicableAgentId: undefined,
      });
      notice.value = "Promoted rule to Global scope across all saved agents.";
    }
    confirmScopeChange.value = null;
  } finally {
    busy.value = false;
  }
}

async function handleDelete() {
  if (props.asteroid.isDemo) return;
  error.value = null;
  busy.value = true;
  try {
    await store.deleteRule(props.asteroid.resourceId);
    confirmDelete.value = false;
    emit("back-to-system");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div id="galaxy-rule-inspector" class="resource-inspector">
    <div v-if="error" class="error-banner" role="alert">{{ error }}</div>
    <div v-if="notice" class="notice-banner">{{ notice }}</div>

    <div class="split-panel" :class="{ expanded }">
      <!-- Column 1 (Left, Expandable): Rule Statement -->
      <div v-if="expanded" class="col-content">
        <div v-if="!asteroid.isDemo && editing" class="control-card">
          <div class="field-group">
            <label>Statement (LLM Operational Instruction)</label>
            <textarea v-model="draft.content" rows="7" class="field-textarea" />
          </div>
        </div>
        <div v-else class="field-card">
          <div class="field-label">Rule Statement</div>
          <div class="field-body">{{ asteroid.content }}</div>
        </div>
      </div>

      <!-- Column 2 (Right, Always Visible): Compact Summary + Action Controls -->
      <div class="col-controls">
        <div v-if="!hideBackLink" class="top-nav">
          <button
            type="button"
            class="back-link-btn"
            @click="emit('back-to-system')"
          >
            {{ backLabel || "← Back" }}
          </button>
        </div>

        <div class="header-block">
          <div class="badges-row">
            <span
              class="scope-badge"
              :class="asteroid.scope === 'global' ? 'global' : 'agent'"
            >
              {{ asteroid.scope === "global" ? "GLOBAL" : "AGENT" }}
            </span>
            <span class="scope-badge">P{{ asteroid.priority ?? 1 }}</span>
            <span
              class="live-badge"
              :class="asteroid.enabled ? 'status-on' : 'status-off'"
            >
              {{ asteroid.enabled ? "Enabled" : "Disabled" }}
            </span>
          </div>
          <h4>{{ asteroid.name }}</h4>
        </div>

        <button
          id="rule-expand-btn"
          type="button"
          class="ctrl-btn expand-toggle-btn"
          @click="expanded = !expanded"
        >
          {{ expanded ? "Hide Content ▶" : "◀ Expand Content" }}
        </button>

        <div v-if="!asteroid.isDemo && editing" class="control-card">
          <div class="field-group">
            <label>Rule Name</label>
            <input v-model="draft.name" type="text" class="field-input" />
          </div>
          <div class="field-group">
            <label>Priority (1 = highest)</label>
            <input
              v-model.number="draft.priority"
              type="number"
              min="1"
              class="field-input"
            />
          </div>
          <div class="ctrl-row">
            <button
              id="rule-save-btn"
              type="button"
              class="ctrl-btn primary"
              :disabled="busy"
              @click="saveEdit"
            >
              Save
            </button>
            <button type="button" class="ctrl-btn" @click="editing = false">
              Cancel
            </button>
          </div>
        </div>

        <div v-else-if="!asteroid.isDemo" class="control-card">
          <div class="ctrl-row">
            <button
              id="rule-toggle-btn"
              type="button"
              class="ctrl-btn primary"
              :disabled="busy"
              @click="toggleEnabled"
            >
              {{ asteroid.enabled ? "Disable" : "Enable" }}
            </button>
            <button
              id="rule-edit-btn"
              type="button"
              class="ctrl-btn"
              @click="
                editing = true;
                expanded = true;
              "
            >
              Edit
            </button>
          </div>
          <div class="ctrl-row">
            <button
              v-if="asteroid.scope === 'global' && agentId"
              id="rule-scope-agent-btn"
              type="button"
              class="ctrl-btn warn"
              @click="confirmScopeChange = 'agent'"
            >
              Restrict
            </button>
            <button
              v-else-if="asteroid.scope !== 'global'"
              id="rule-scope-global-btn"
              type="button"
              class="ctrl-btn warn"
              @click="confirmScopeChange = 'global'"
            >
              Global
            </button>
            <button
              id="rule-delete-btn"
              type="button"
              class="ctrl-btn danger"
              @click="confirmDelete = true"
            >
              Delete
            </button>
          </div>
        </div>

        <div
          v-if="confirmScopeChange"
          class="confirm-box warn"
          role="alertdialog"
        >
          <p v-if="confirmScopeChange === 'agent'">
            Restrict to <strong>{{ agentName }}</strong
            >?
          </p>
          <p v-else>Promote to Global scope?</p>
          <div class="ctrl-row">
            <button
              id="rule-confirm-scope-btn"
              type="button"
              class="ctrl-btn primary"
              :disabled="busy"
              @click="applyConfirmedScopeChange"
            >
              Confirm
            </button>
            <button
              type="button"
              class="ctrl-btn"
              @click="confirmScopeChange = null"
            >
              Cancel
            </button>
          </div>
        </div>

        <div v-if="confirmDelete" class="confirm-box" role="alertdialog">
          <p>
            Delete rule <strong>{{ asteroid.name }}</strong
            >?
          </p>
          <div class="ctrl-row">
            <button
              id="rule-confirm-delete-btn"
              type="button"
              class="ctrl-btn danger"
              :disabled="busy"
              @click="handleDelete"
            >
              Confirm
            </button>
            <button
              type="button"
              class="ctrl-btn"
              @click="confirmDelete = false"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.resource-inspector {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.split-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}

.split-panel.expanded {
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.95fr);
}

.col-content,
.col-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.expand-toggle-btn {
  border-color: rgba(56, 189, 248, 0.45);
  color: #bae6fd;
}

.back-link-btn {
  background: transparent;
  border: none;
  color: #7dd3fc;
  font-size: 0.74rem;
  padding: 0;
  cursor: pointer;
}

.badges-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #fbbf24;
}

.scope-badge {
  font-size: 0.6rem;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
}

.scope-badge.global {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
  border: 1px solid rgba(96, 165, 250, 0.35);
}

.scope-badge.agent {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
  border: 1px solid rgba(251, 191, 36, 0.35);
}

.demo-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.header-block h4 {
  margin: 0;
  font-size: 0.96rem;
  color: #f8fafc;
}

.kv-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

.kv-item {
  padding: 8px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.73rem;
  color: #f8fafc;
  font-weight: 600;
  word-break: break-word;
}

.status-on {
  color: #34d399;
}

.status-off {
  color: #94a3b8;
}

.mono {
  font-family: var(--font-family-mono);
}

.field-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-label {
  font-size: 0.66rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
}

.field-body {
  font-size: 0.74rem;
  line-height: 1.45;
  color: #e2e8f0;
  white-space: pre-wrap;
  max-height: 185px;
  overflow-y: auto;
}

.live-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}

.error-banner {
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fecaca;
  font-size: 0.72rem;
}

.notice-banner {
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(16, 185, 129, 0.14);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #a7f3d0;
  font-size: 0.72rem;
}

.control-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.16);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ctrl-row {
  display: flex;
  gap: 6px;
}

.ctrl-btn {
  flex: 1;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(2, 6, 23, 0.22);
  color: #e2e8f0;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.ctrl-btn.primary {
  border-color: rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.2);
  color: #f0f9ff;
}

.ctrl-btn.warn {
  border-color: rgba(245, 158, 11, 0.4);
  color: #fde68a;
}

.ctrl-btn.danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-group label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.field-input,
.field-textarea {
  width: 100%;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(2, 6, 23, 0.28);
  color: #f8fafc;
  font-size: 0.72rem;
}

.confirm-box {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(127, 29, 29, 0.24);
  border: 1px solid rgba(239, 68, 68, 0.45);
  font-size: 0.71rem;
  color: #fecaca;
}

.confirm-box.warn {
  background: rgba(120, 53, 15, 0.26);
  border-color: rgba(245, 158, 11, 0.45);
  color: #fde68a;
}

.confirm-box p {
  margin: 0 0 8px;
}
</style>
