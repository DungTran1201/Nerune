<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AIProviderId } from "@vrm/platform-contracts";
import type { StarDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  star: StarDefinition;
  systemName: string;
  role: string;
  closable?: boolean;
}>();

const emit = defineEmits<{
  (e: "agent-updated"): void;
  (e: "agent-cloned", newAgentId: string): void;
  (e: "agent-deleted"): void;
  (e: "close"): void;
}>();

const store = useAppStore();

const editing = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);
const confirmAction = ref<"archive" | "delete" | null>(null);

const draft = reactive({
  name: "",
  role: "",
  description: "",
  personality: "",
  conversationalStyle: "",
  systemInstructions: "",
  preferredProvider: "openai" as AIProviderId,
  preferredModel: "",
  proactiveEngagement: false,
  memoryRetention: true,
  expressiveness: "standard" as "subtle" | "standard" | "expressive",
});

function syncDraftFromProfile() {
  const p = props.star.profile;
  draft.name = p.name || "";
  draft.role = p.role || props.role || "Personal Companion";
  draft.description = p.description || "";
  draft.personality = p.personality || "";
  draft.conversationalStyle = p.conversationalStyle || "";
  draft.systemInstructions = p.systemInstructions || "";
  draft.preferredProvider = (p.preferredProvider || "openai") as AIProviderId;
  draft.preferredModel = p.preferredModel || "";
  draft.proactiveEngagement = p.behaviorPreferences.proactiveEngagement;
  draft.memoryRetention = p.behaviorPreferences.memoryRetention;
  draft.expressiveness = p.behaviorPreferences.expressiveness;
}

watch(
  () => props.star.profile,
  () => {
    if (!editing.value) syncDraftFromProfile();
    confirmAction.value = null;
    error.value = null;
  },
  { immediate: true, deep: true },
);

const isActiveDefault = computed(
  () =>
    !props.star.isDemo && store.state.activeAgentId === props.star.profile.id,
);

const isDirty = computed(() => {
  if (!editing.value) return false;
  const p = props.star.profile;
  return (
    draft.name !== (p.name || "") ||
    draft.role !== (p.role || props.role || "Personal Companion") ||
    draft.description !== (p.description || "") ||
    draft.personality !== (p.personality || "") ||
    draft.conversationalStyle !== (p.conversationalStyle || "") ||
    draft.systemInstructions !== (p.systemInstructions || "") ||
    draft.preferredProvider !== (p.preferredProvider || "") ||
    draft.preferredModel !== (p.preferredModel || "") ||
    draft.proactiveEngagement !== p.behaviorPreferences.proactiveEngagement ||
    draft.memoryRetention !== p.behaviorPreferences.memoryRetention ||
    draft.expressiveness !== p.behaviorPreferences.expressiveness
  );
});

const providerChoices = computed(() => {
  const list: Array<{ label: string; provider: AIProviderId; model: string }> =
    [];
  for (const conn of store.state.modelConnections) {
    const isReady = conn.status === "ready" || conn.status === "authenticated";
    if (isReady && conn.availableModels?.length) {
      for (const m of conn.availableModels) {
        list.push({
          provider: conn.provider,
          model: m,
          label: `${conn.provider} / ${m}`,
        });
      }
    } else if (conn.selectedModel) {
      list.push({
        provider: conn.provider,
        model: conn.selectedModel,
        label: `${conn.provider} / ${conn.selectedModel} (${conn.status})`,
      });
    }
  }
  for (const lm of store.state.localModels) {
    if (lm.status === "ready") {
      list.push({
        provider: "local",
        model: lm.id,
        label: `local / ${lm.displayName || lm.id} (Local Ready)`,
      });
    }
  }
  return list;
});

function applyProviderChoice(val: string) {
  if (!val) return;
  const [provider, ...rest] = val.split("::");
  if (provider) draft.preferredProvider = provider as AIProviderId;
  draft.preferredModel = rest.join("::");
}

function startEdit() {
  if (props.star.isDemo) return;
  syncDraftFromProfile();
  error.value = null;
  notice.value = null;
  editing.value = true;
}

function cancelEdit() {
  editing.value = false;
  syncDraftFromProfile();
  error.value = null;
}

async function saveEdit() {
  error.value = null;
  if (!draft.name.trim()) {
    error.value = "Agent name is required.";
    return;
  }
  if (!draft.role.trim()) {
    error.value = "Agent role is required.";
    return;
  }
  saving.value = true;
  try {
    await store.updateAgent(props.star.profile.id, {
      name: draft.name.trim(),
      role: draft.role.trim(),
      description: draft.description.trim(),
      personality: draft.personality.trim(),
      conversationalStyle: draft.conversationalStyle.trim(),
      systemInstructions: draft.systemInstructions.trim(),
      preferredProvider: draft.preferredProvider.trim() as AIProviderId,
      preferredModel: draft.preferredModel.trim(),
      behaviorPreferences: {
        proactiveEngagement: draft.proactiveEngagement,
        memoryRetention: draft.memoryRetention,
        expressiveness: draft.expressiveness,
      },
    });
    editing.value = false;
    notice.value = "Saved profile changes to SQLite.";
    emit("agent-updated");
  } catch (err) {
    error.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to save agent profile.";
  } finally {
    saving.value = false;
  }
}

async function handleStartConversation() {
  if (props.star.isDemo) return;
  error.value = null;
  const ok = await store.startConversationWithAgent(props.star.profile.id);
  if (!ok) {
    error.value =
      store.state.errorMessage || "Unable to start conversation with agent.";
  }
}

async function handleSetActiveDefault() {
  if (props.star.isDemo) return;
  await store.setActiveAgent(props.star.profile.id);
  notice.value = `${props.star.profile.name} is now the Active Default Agent.`;
}

async function handleCloneAgent() {
  if (props.star.isDemo) return;
  saving.value = true;
  error.value = null;
  try {
    const cloned = await store.cloneAgent(
      props.star.profile.id,
      `${props.star.profile.name} Copy`,
    );
    if (!cloned) {
      error.value = store.state.errorMessage || "Failed to clone agent.";
      return;
    }
    notice.value = `Cloned into ${cloned.name}.`;
    emit("agent-cloned", cloned.id);
  } finally {
    saving.value = false;
  }
}

async function handleSaveTemplate() {
  if (props.star.isDemo) return;
  saving.value = true;
  error.value = null;
  try {
    const p = props.star.profile;
    const tpl = await store.createAgentTemplate({
      name: `${p.name} Template`,
      role: p.role || props.role,
      description: p.description,
      personality: p.personality,
      conversationalStyle: p.conversationalStyle,
      systemInstructions: p.systemInstructions,
      preferredProvider: p.preferredProvider,
      preferredModel: p.preferredModel,
      behaviorPreferences: p.behaviorPreferences,
      skillIds: p.associatedSkillIds,
      toolIds: p.associatedToolIds,
      ruleIds: p.associatedRuleIds,
    });
    if (!tpl) {
      error.value = store.state.errorMessage || "Failed to save template.";
      return;
    }
    notice.value = `Saved template "${tpl.name}".`;
  } finally {
    saving.value = false;
  }
}

async function executeConfirmedLifecycle() {
  if (!confirmAction.value || props.star.isDemo) return;
  saving.value = true;
  error.value = null;
  try {
    if (confirmAction.value === "archive") {
      await store.archiveAgent(props.star.profile.id);
      confirmAction.value = null;
      emit("agent-deleted");
    } else if (confirmAction.value === "delete") {
      await store.deleteAgent(props.star.profile.id);
      confirmAction.value = null;
      emit("agent-deleted");
    }
  } catch (err) {
    error.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage ||
          "Lifecycle operation failed (check if it is the last saved agent).";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div id="galaxy-profile-inspector" class="profile-inspector">
    <div v-if="error" class="error-banner" role="alert">{{ error }}</div>
    <div v-if="notice" class="notice-banner">{{ notice }}</div>

    <!-- Edit Mode: Clean 2-Column Layout -->
    <div v-if="!star.isDemo && editing" class="profile-two-col">
      <div class="col-left">
        <div class="compact-head">
          <h4>Edit {{ star.profile.name }}</h4>
          <button
            v-if="closable"
            id="profile-inspector-close-btn"
            type="button"
            class="panel-close-btn"
            aria-label="Close profile inspector"
            @click="emit('close')"
          >
            ✕
          </button>
        </div>

        <div class="kv-grid">
          <div class="field-group">
            <label for="profile-edit-name">Name *</label>
            <input
              id="profile-edit-name"
              v-model="draft.name"
              type="text"
              class="field-input"
            />
          </div>
          <div class="field-group">
            <label for="profile-edit-role">Role *</label>
            <input
              id="profile-edit-role"
              v-model="draft.role"
              type="text"
              class="field-input"
            />
          </div>
        </div>

        <div class="field-group">
          <label for="profile-edit-desc">Description</label>
          <input
            id="profile-edit-desc"
            v-model="draft.description"
            type="text"
            class="field-input"
          />
        </div>

        <div v-if="providerChoices.length > 0" class="field-group">
          <label for="profile-edit-conn">Model Preset</label>
          <select
            id="profile-edit-conn"
            :value="`${draft.preferredProvider}::${draft.preferredModel}`"
            class="field-input"
            @change="
              applyProviderChoice(($event.target as HTMLSelectElement).value)
            "
          >
            <option
              v-for="c in providerChoices"
              :key="c.label"
              :value="`${c.provider}::${c.model}`"
            >
              {{ c.label }}
            </option>
          </select>
        </div>

        <div class="kv-grid">
          <div class="field-group">
            <label for="profile-edit-provider">Provider</label>
            <input
              id="profile-edit-provider"
              v-model="draft.preferredProvider"
              type="text"
              class="field-input"
            />
          </div>
          <div class="field-group">
            <label for="profile-edit-model">Model</label>
            <input
              id="profile-edit-model"
              v-model="draft.preferredModel"
              type="text"
              class="field-input mono"
            />
          </div>
        </div>

        <div class="prefs-box">
          <label class="checkbox-row">
            <input v-model="draft.memoryRetention" type="checkbox" />
            <span>Memory</span>
          </label>
          <label class="checkbox-row">
            <input v-model="draft.proactiveEngagement" type="checkbox" />
            <span>Proactive</span>
          </label>
          <label class="range-row">
            <span>Tone</span>
            <select v-model="draft.expressiveness" class="field-input">
              <option value="subtle">subtle</option>
              <option value="standard">standard</option>
              <option value="expressive">expressive</option>
            </select>
          </label>
        </div>
      </div>

      <div class="col-right">
        <div class="kv-grid">
          <div class="field-group">
            <label for="profile-edit-personality">Personality</label>
            <input
              id="profile-edit-personality"
              v-model="draft.personality"
              type="text"
              class="field-input"
            />
          </div>
          <div class="field-group">
            <label for="profile-edit-style">Style</label>
            <input
              id="profile-edit-style"
              v-model="draft.conversationalStyle"
              type="text"
              class="field-input"
            />
          </div>
        </div>

        <div class="field-group flex-fill">
          <label for="profile-edit-instructions">System Instructions</label>
          <textarea
            id="profile-edit-instructions"
            v-model="draft.systemInstructions"
            rows="8"
            class="field-textarea mono instructions-edit-area"
          />
        </div>

        <div class="action-bar">
          <button
            id="galaxy-save-profile-btn"
            type="button"
            class="action-btn primary"
            :disabled="saving"
            @click="saveEdit"
          >
            {{ saving ? "Saving..." : "Save Profile" }}
          </button>
          <button
            id="galaxy-cancel-profile-btn"
            type="button"
            class="action-btn"
            @click="cancelEdit"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>

    <!-- Display Mode: Compact 2-Column Layout (Identity/Actions Left | Instructions Right) -->
    <div v-else class="profile-two-col">
      <div class="col-left">
        <div class="header-block">
          <div class="badges-row">
            <span v-if="star.isDemo" class="demo-badge">DEMO</span>
            <span v-else class="live-badge">SAVED</span>
            <span v-if="isActiveDefault" class="active-badge">ACTIVE</span>
            <span v-if="isDirty" class="dirty-badge">UNSAVED</span>
            <button
              v-if="closable"
              id="profile-inspector-close-btn"
              type="button"
              class="panel-close-btn"
              aria-label="Close profile inspector"
              @click="emit('close')"
            >
              ✕
            </button>
          </div>
          <h4>{{ star.profile.name }}</h4>
          <p class="role-line">
            {{ star.profile.role || role }} ·
            <span class="mono"
              >{{ star.profile.preferredProvider }}/{{
                star.profile.preferredModel
              }}</span
            >
          </p>
          <p class="desc-line">{{ star.profile.description || "—" }}</p>
        </div>

        <div class="behavior-chips">
          <span class="mini-chip">
            Memory:
            {{
              star.profile.behaviorPreferences.memoryRetention ? "On" : "Off"
            }}
          </span>
          <span class="mini-chip">
            Proactive:
            {{
              star.profile.behaviorPreferences.proactiveEngagement
                ? "On"
                : "Off"
            }}
          </span>
          <span class="mini-chip">
            {{ star.profile.behaviorPreferences.expressiveness }}
          </span>
        </div>

        <div v-if="!star.isDemo" class="action-bar">
          <button
            id="galaxy-start-chat-btn"
            type="button"
            class="action-btn primary"
            @click="handleStartConversation"
          >
            Start Conversation
          </button>
          <button
            v-if="!isActiveDefault"
            id="galaxy-set-active-btn"
            type="button"
            class="action-btn"
            @click="handleSetActiveDefault"
          >
            Set Active
          </button>
          <button
            id="galaxy-edit-profile-btn"
            type="button"
            class="action-btn"
            @click="startEdit"
          >
            Edit Profile
          </button>
        </div>

        <div v-if="!star.isDemo" class="lifecycle-block">
          <div class="secondary-actions">
            <button
              id="galaxy-clone-agent-btn"
              type="button"
              class="mini-btn"
              :disabled="saving"
              @click="handleCloneAgent"
            >
              Clone
            </button>
            <button
              id="galaxy-save-template-btn"
              type="button"
              class="mini-btn"
              :disabled="saving"
              @click="handleSaveTemplate"
            >
              Template
            </button>
            <button
              id="galaxy-archive-agent-btn"
              type="button"
              class="mini-btn warn"
              :disabled="saving"
              @click="confirmAction = 'archive'"
            >
              Archive
            </button>
            <button
              id="galaxy-delete-agent-btn"
              type="button"
              class="mini-btn danger"
              :disabled="saving"
              @click="confirmAction = 'delete'"
            >
              Delete
            </button>
          </div>

          <div v-if="confirmAction" class="confirm-box" role="alertdialog">
            <p v-if="confirmAction === 'archive'">
              Archive <strong>{{ star.profile.name }}</strong
              >? Shared catalog items remain preserved.
            </p>
            <p v-else>
              Delete <strong>{{ star.profile.name }}</strong
              >? Shared Skill/Tool/Rule definitions remain preserved.
            </p>
            <div class="confirm-row">
              <button
                id="galaxy-confirm-lifecycle-btn"
                type="button"
                class="mini-btn danger"
                :disabled="saving"
                @click="executeConfirmedLifecycle"
              >
                Confirm
              </button>
              <button
                type="button"
                class="mini-btn"
                @click="confirmAction = null"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Right Column Dedicated to Content -->
      <div class="col-right">
        <div class="field-card instructions-card">
          <div class="field-label">System Instructions</div>
          <div class="field-body mono instructions-scroll">
            {{ star.profile.systemInstructions || "No system instructions." }}
          </div>
        </div>

        <div
          v-if="star.profile.personality || star.profile.conversationalStyle"
          class="field-card compact-traits"
        >
          <div class="trait-line" v-if="star.profile.personality">
            <span class="field-label">Personality:</span>
            <span>{{ star.profile.personality }}</span>
          </div>
          <div class="trait-line" v-if="star.profile.conversationalStyle">
            <span class="field-label">Style:</span>
            <span>{{ star.profile.conversationalStyle }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.profile-inspector {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.profile-two-col {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 10px;
  align-items: start;
}

.col-left,
.col-right {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.compact-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.compact-head h4 {
  margin: 0;
  font-size: 0.92rem;
}

.behavior-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.mini-chip {
  font-size: 0.65rem;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(2, 6, 23, 0.24);
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #cbd5e1;
}

.instructions-card {
  height: 100%;
}

.instructions-scroll {
  max-height: 240px;
  overflow-y: auto;
  font-size: 0.72rem;
}

.instructions-edit-area {
  min-height: 185px;
  max-height: 250px;
}

.compact-traits {
  gap: 4px;
}

.trait-line {
  font-size: 0.7rem;
  color: #cbd5e1;
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.flex-fill {
  flex: 1;
}

.badges-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #fde047;
}

.demo-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.live-badge {
  font-size: 0.6rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.header-block h4 {
  margin: 0;
  font-size: 0.96rem;
  color: #f8fafc;
}

.role-line {
  margin: 2px 0 4px;
  font-size: 0.72rem;
  color: #7dd3fc;
}

.desc-line {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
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
  border: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kv-item.full {
  grid-column: span 2;
}

.kv-label {
  font-size: 0.65rem;
  color: #94a3b8;
}

.kv-val {
  font-size: 0.75rem;
  color: #f8fafc;
  font-weight: 600;
}

.mono {
  font-family: var(--font-family-mono);
}

.field-card {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.2);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.panel-close-btn {
  margin-left: auto;
  padding: 2px 7px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: transparent;
  color: #e2e8f0;
  font-size: 0.7rem;
  cursor: pointer;
}

.field-label {
  font-size: 0.66rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #94a3b8;
}

.field-body {
  font-size: 0.75rem;
  line-height: 1.45;
  color: #e2e8f0;
  white-space: pre-wrap;
}

.attr-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.73rem;
  color: #cbd5e1;
}

.attr-list li {
  display: flex;
  justify-content: space-between;
}

.active-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(250, 204, 21, 0.22);
  color: #fde047;
  font-weight: 700;
}

.dirty-badge {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(245, 158, 11, 0.22);
  color: #fcd34d;
  font-weight: 700;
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

.action-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.action-btn {
  flex: 1 1 auto;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.22);
  color: #f1f5f9;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.action-btn.primary {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(56, 189, 248, 0.2);
  color: #f0f9ff;
}

.edit-form {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.field-group label {
  font-size: 0.66rem;
  color: #94a3b8;
  font-weight: 600;
}

.field-input,
.field-textarea {
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.28);
  color: #f8fafc;
  font-size: 0.74rem;
}

.field-textarea {
  resize: vertical;
}

.prefs-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: 7px;
  background: rgba(2, 6, 23, 0.2);
  border: 1px solid rgba(148, 163, 184, 0.2);
}

.checkbox-row,
.range-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.72rem;
  color: #cbd5e1;
}

.lifecycle-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
}

.secondary-actions {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.mini-btn {
  padding: 5px 6px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(15, 23, 42, 0.75);
  color: #cbd5e1;
  font-size: 0.67rem;
  font-weight: 600;
  cursor: pointer;
}

.mini-btn.warn {
  border-color: rgba(245, 158, 11, 0.4);
  color: #fde68a;
}

.mini-btn.danger {
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.confirm-box {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(127, 29, 29, 0.24);
  border: 1px solid rgba(239, 68, 68, 0.45);
  font-size: 0.72rem;
  color: #fecaca;
}

.confirm-box p {
  margin: 0 0 8px;
}

.confirm-row {
  display: flex;
  gap: 6px;
}
</style>
