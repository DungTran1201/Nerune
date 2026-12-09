<script setup lang="ts">
import { ref, computed, watch } from "vue";
import type {
  AgentProfile,
  RuleItem,
  SkillItem,
  ToolItem,
} from "@vrm/platform-contracts";

const props = defineProps<{
  agent: AgentProfile;
  isActive: boolean;
  skills: SkillItem[];
  rules: RuleItem[];
  tools: ToolItem[];
  availableModelsByProvider?: Record<string, string[]>;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: "save", agentId: string, payload: Partial<AgentProfile>): void;
  (e: "set-active", agentId: string): void;
}>();

function cloneAgent(agent: AgentProfile): AgentProfile {
  return {
    ...agent,
    associatedSkillIds: [...(agent.associatedSkillIds || [])],
    associatedRuleIds: [...(agent.associatedRuleIds || [])],
    associatedToolIds: [...(agent.associatedToolIds || [])],
    behaviorPreferences: {
      proactiveEngagement:
        agent.behaviorPreferences?.proactiveEngagement ?? true,
      memoryRetention: agent.behaviorPreferences?.memoryRetention ?? true,
      expressiveness: agent.behaviorPreferences?.expressiveness ?? "standard",
    },
  };
}

const isEditing = ref(false);
const editForm = ref<AgentProfile>(cloneAgent(props.agent));
const showPromptPreview = ref(false);
const validationError = ref<string | null>(null);

watch(
  () => props.agent,
  (next) => {
    isEditing.value = false;
    validationError.value = null;
    editForm.value = cloneAgent(next);
  },
  { deep: true },
);

const applicableRules = computed(() =>
  props.rules.filter(
    (r) => r.scope === "global" || r.applicableAgentId === props.agent.id,
  ),
);

const suggestedModels = computed(() => {
  const map = props.availableModelsByProvider || {};
  const list = map[editForm.value.preferredProvider] || [];
  if (
    editForm.value.preferredModel &&
    !list.includes(editForm.value.preferredModel)
  ) {
    return [editForm.value.preferredModel, ...list];
  }
  return list;
});

const effectivePromptPreview = computed(() => {
  const parts = [
    `You are ${editForm.value.name}, an attentive personal desktop AI companion.`,
    `Personality: ${editForm.value.personality}. Conversational Style: ${editForm.value.conversationalStyle}.`,
  ];
  if (editForm.value.systemInstructions) {
    parts.push(`Instructions: ${editForm.value.systemInstructions}`);
  }
  const enabledRules = applicableRules.value.filter((r) => r.enabled);
  if (enabledRules.length > 0) {
    parts.push(
      `Operational Rules to obey:\n` +
        enabledRules.map((r) => `- [${r.name}] ${r.content}`).join("\n"),
    );
  }
  const enabledSkills = props.skills.filter(
    (s) => s.enabled && editForm.value.associatedSkillIds?.includes(s.id),
  );
  if (enabledSkills.length > 0) {
    parts.push(
      `Active Skills:\n` +
        enabledSkills.map((s) => `- [${s.name}] ${s.content}`).join("\n"),
    );
  }
  return parts.join("\n\n");
});

function startEditing() {
  editForm.value = cloneAgent(props.agent);
  validationError.value = null;
  isEditing.value = true;
}

function cancelEditing() {
  isEditing.value = false;
  validationError.value = null;
  editForm.value = cloneAgent(props.agent);
}

function toggleSkill(skillId: string) {
  if (!isEditing.value) return;
  const list = editForm.value.associatedSkillIds;
  const idx = list.indexOf(skillId);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(skillId);
  }
}

function toggleTool(toolId: string) {
  if (!isEditing.value) return;
  const list = editForm.value.associatedToolIds;
  const idx = list.indexOf(toolId);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(toolId);
  }
}

function saveAgent() {
  if (!editForm.value.name.trim()) {
    validationError.value = "Companion Name cannot be empty.";
    return;
  }
  validationError.value = null;
  emit("save", props.agent.id, {
    name: editForm.value.name.trim(),
    description: editForm.value.description,
    personality: editForm.value.personality,
    conversationalStyle: editForm.value.conversationalStyle,
    systemInstructions: editForm.value.systemInstructions,
    preferredProvider: editForm.value.preferredProvider,
    preferredModel: editForm.value.preferredModel.trim() || "gemini-2.5-flash",
    associatedSkillIds: [...editForm.value.associatedSkillIds],
    associatedToolIds: [...editForm.value.associatedToolIds],
    behaviorPreferences: { ...editForm.value.behaviorPreferences },
  });
  isEditing.value = false;
}
</script>

<template>
  <div class="editor-panel">
    <div class="editor-header">
      <div>
        <div class="editor-title-row">
          <h3>{{ agent.name }}</h3>
          <span v-if="isActive" class="status-pill active"
            >Active Companion</span
          >
          <span v-else class="status-pill inactive">Standby Profile</span>
        </div>
        <p class="editor-subtitle">
          {{
            agent.description ||
            "Configure this agent profile's persona, model, and capabilities."
          }}
        </p>
      </div>

      <div class="header-actions">
        <button
          v-if="!isActive && !isEditing"
          id="agent-set-active-btn"
          type="button"
          class="btn-secondary"
          :disabled="busy"
          @click="emit('set-active', agent.id)"
        >
          Set Active
        </button>
        <button
          v-if="!isEditing"
          id="agent-edit-btn"
          type="button"
          class="btn-primary"
          :disabled="busy"
          @click="startEditing"
        >
          Edit Agent
        </button>
        <template v-else>
          <button
            id="agent-cancel-btn"
            type="button"
            class="btn-secondary"
            @click="cancelEditing"
          >
            Cancel
          </button>
          <button
            id="agent-save-btn"
            type="button"
            class="btn-primary"
            :disabled="busy"
            @click="saveAgent"
          >
            Save Changes
          </button>
        </template>
      </div>
    </div>

    <div v-if="validationError" class="error-notice" role="alert">
      {{ validationError }}
    </div>

    <!-- Agent Identity Card -->
    <div class="card">
      <h4 class="card-title">Identity &amp; Persona</h4>

      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="agent-name-input"
            >Companion Name</label
          >
          <input
            id="agent-name-input"
            v-model="editForm.name"
            class="custom-input"
            :disabled="!isEditing"
          />
        </div>

        <div class="form-group">
          <label class="form-label" for="agent-personality-input">
            Personality Tone
          </label>
          <input
            id="agent-personality-input"
            v-model="editForm.personality"
            class="custom-input"
            :disabled="!isEditing"
          />
        </div>

        <div class="form-group full-width">
          <label class="form-label" for="agent-desc-input">
            Short Description
          </label>
          <input
            id="agent-desc-input"
            v-model="editForm.description"
            class="custom-input"
            :disabled="!isEditing"
          />
        </div>

        <div class="form-group full-width">
          <label class="form-label" for="agent-style-input">
            Conversational Style
          </label>
          <input
            id="agent-style-input"
            v-model="editForm.conversationalStyle"
            class="custom-input"
            :disabled="!isEditing"
          />
        </div>
      </div>
    </div>

    <!-- Preferred Model & Provider -->
    <div class="card">
      <h4 class="card-title">Preferred AI Provider &amp; Model</h4>
      <p class="card-desc">
        Default provider and model selected when this Agent Profile is active.
      </p>

      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="agent-provider-select">Provider</label>
          <select
            id="agent-provider-select"
            v-model="editForm.preferredProvider"
            class="custom-input"
            :disabled="!isEditing"
          >
            <option value="gemini">Google Gemini</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="local">Local Runtime</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label" for="agent-model-input">Model ID</label>
          <input
            id="agent-model-input"
            v-model="editForm.preferredModel"
            class="custom-input"
            list="agent-suggested-models"
            :disabled="!isEditing"
          />
          <datalist id="agent-suggested-models">
            <option
              v-for="modelId in suggestedModels"
              :key="modelId"
              :value="modelId"
            />
          </datalist>
        </div>
      </div>
    </div>

    <!-- System Instructions -->
    <div class="card">
      <h4 class="card-title">System Guidance &amp; Directives</h4>
      <p class="card-desc">
        Core background instructions guiding tone, safety constraints, and daily
        interaction.
      </p>

      <textarea
        id="agent-instructions-textarea"
        v-model="editForm.systemInstructions"
        class="custom-textarea"
        rows="5"
        :disabled="!isEditing"
      ></textarea>

      <div class="prompt-meta-row">
        <span class="char-count">
          {{ editForm.systemInstructions.length }} characters (~{{
            Math.round(editForm.systemInstructions.length / 4)
          }}
          tokens)
        </span>
        <button
          type="button"
          class="btn-preview-toggle"
          @click="showPromptPreview = !showPromptPreview"
        >
          {{ showPromptPreview ? "Hide Preview" : "Preview Effective Prompt" }}
        </button>
      </div>

      <div v-if="showPromptPreview" class="prompt-preview-box">
        <h5 class="preview-title">Effective Instruction Composition Preview</h5>
        <pre class="preview-content">{{ effectivePromptPreview }}</pre>
      </div>
    </div>

    <!-- Associated Capabilities -->
    <div class="card">
      <h4 class="card-title">Associated Skills, Rules &amp; Tools</h4>
      <p class="card-desc">
        Choose which modular skills and tools are bound to {{ agent.name }}.
      </p>

      <div class="capability-section">
        <span class="capability-label">
          Skills ({{ editForm.associatedSkillIds.length }})
        </span>
        <div v-if="skills.length === 0" class="empty-cap">
          No skills configured yet.
        </div>
        <div v-else class="chip-grid">
          <label
            v-for="skill in skills"
            :key="skill.id"
            class="cap-chip"
            :class="{
              selected: editForm.associatedSkillIds.includes(skill.id),
              disabled: !isEditing,
            }"
          >
            <input
              type="checkbox"
              :checked="editForm.associatedSkillIds.includes(skill.id)"
              :disabled="!isEditing"
              @change="toggleSkill(skill.id)"
            />
            <span>{{ skill.name }}</span>
          </label>
        </div>
      </div>

      <div class="capability-section">
        <span class="capability-label">
          Tools ({{ editForm.associatedToolIds.length }})
        </span>
        <div v-if="tools.length === 0" class="empty-cap">
          No tools registered yet.
        </div>
        <div v-else class="chip-grid">
          <label
            v-for="tool in tools"
            :key="tool.id"
            class="cap-chip"
            :class="{
              selected: editForm.associatedToolIds.includes(tool.id),
              disabled: !isEditing,
            }"
          >
            <input
              type="checkbox"
              :checked="editForm.associatedToolIds.includes(tool.id)"
              :disabled="!isEditing"
              @change="toggleTool(tool.id)"
            />
            <span>{{ tool.name }}</span>
          </label>
        </div>
      </div>

      <div class="capability-section">
        <span class="capability-label">
          Applicable Rules ({{ applicableRules.length }})
        </span>
        <div v-if="applicableRules.length === 0" class="empty-cap">
          No global or agent-specific rules apply to this profile.
        </div>
        <div v-else class="rule-badge-list">
          <span
            v-for="rule in applicableRules"
            :key="rule.id"
            class="rule-badge"
            :class="{ muted: !rule.enabled }"
          >
            {{ rule.name }} ({{ rule.scope }})
          </span>
        </div>
      </div>
    </div>

    <!-- Behavior Preferences -->
    <div class="card">
      <h4 class="card-title">Behavioral Preferences</h4>

      <div class="toggle-row">
        <div class="toggle-info">
          <strong>Proactive Engagement</strong>
          <span>
            Allows companion to initiate daily check-ins and contextual
            suggestions
          </span>
        </div>
        <input
          id="agent-proactive-toggle"
          type="checkbox"
          :checked="editForm.behaviorPreferences.proactiveEngagement"
          :disabled="!isEditing"
          @change="
            (e) =>
              (editForm.behaviorPreferences.proactiveEngagement = (
                e.target as HTMLInputElement
              ).checked)
          "
        />
      </div>

      <div class="toggle-row">
        <div class="toggle-info">
          <strong>Local Memory Retention</strong>
          <span>
            Permits saving preferences and facts to the local memory store
          </span>
        </div>
        <input
          id="agent-memory-toggle"
          type="checkbox"
          :checked="editForm.behaviorPreferences.memoryRetention"
          :disabled="!isEditing"
          @change="
            (e) =>
              (editForm.behaviorPreferences.memoryRetention = (
                e.target as HTMLInputElement
              ).checked)
          "
        />
      </div>

      <div class="toggle-row">
        <div class="toggle-info">
          <strong>Expressiveness</strong>
          <span>Controls emotional tone and avatar expression intensity</span>
        </div>
        <select
          id="agent-expressiveness-select"
          v-model="editForm.behaviorPreferences.expressiveness"
          class="compact-select"
          :disabled="!isEditing"
        >
          <option value="subtle">Subtle</option>
          <option value="standard">Standard</option>
          <option value="expressive">Expressive</option>
        </select>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor-panel {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.editor-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.editor-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.editor-title-row h3 {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
}

.editor-subtitle {
  margin: 4px 0 0;
  color: var(--text-secondary);
  font-size: 0.88rem;
}

.status-pill {
  font-size: 0.74rem;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
}

.status-pill.active {
  background: rgba(16, 185, 129, 0.16);
  color: #10b981;
}

.status-pill.inactive {
  background: var(--bg-elevated);
  color: var(--text-secondary);
}

.header-actions {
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
  cursor: pointer;
}

.btn-secondary {
  padding: 8px 16px;
  background: var(--bg-elevated);
  border: none;
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
}

.error-notice {
  padding: 10px 14px;
  background: rgba(239, 68, 68, 0.14);
  color: #f87171;
  border-radius: var(--radius-sm);
  font-size: 0.84rem;
}

.card {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 20px;
}

.card-title {
  font-size: 1.02rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0 0 6px;
}

.card-desc {
  font-size: 0.84rem;
  color: var(--text-secondary);
  margin: 0 0 14px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group.full-width {
  grid-column: 1 / -1;
}

.form-label {
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.custom-input,
.custom-textarea,
.compact-select {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 12px;
  background: var(--bg-elevated);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.88rem;
}

.custom-input:disabled,
.custom-textarea:disabled,
.compact-select:disabled {
  opacity: 0.72;
  cursor: default;
}

.compact-select {
  width: auto;
  min-width: 130px;
}

.prompt-meta-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10px;
  gap: 10px;
  flex-wrap: wrap;
}

.char-count {
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.btn-preview-toggle {
  background: transparent;
  color: var(--accent, #7c9cff);
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
}

.prompt-preview-box {
  margin-top: 12px;
  padding: 12px;
  background: var(--bg-elevated);
  border-radius: var(--radius-sm);
}

.preview-title {
  margin: 0 0 8px;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.preview-content {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 0.8rem;
  color: var(--text-primary);
}

.capability-section {
  margin-top: 14px;
}

.capability-label {
  display: block;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.cap-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-size: 0.82rem;
  cursor: pointer;
  border: 1px solid transparent;
}

.cap-chip.selected {
  color: var(--text-primary);
  border-color: rgba(124, 156, 255, 0.5);
  background: rgba(124, 156, 255, 0.12);
}

.cap-chip.disabled {
  cursor: default;
}

.rule-badge-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.rule-badge {
  font-size: 0.78rem;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--bg-elevated);
  color: var(--text-primary);
}

.rule-badge.muted {
  opacity: 0.55;
}

.empty-cap {
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.toggle-row:last-child {
  border-bottom: none;
}

.toggle-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.toggle-info strong {
  font-size: 0.88rem;
  color: var(--text-primary);
}

.toggle-info span {
  font-size: 0.8rem;
  color: var(--text-secondary);
}
</style>
