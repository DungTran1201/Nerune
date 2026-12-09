<script setup lang="ts">
import { ref, computed, watch } from "vue";
import type {
  AgentProfile,
  AgentPromptPreviewResult,
  RuleItem,
  SkillItem,
  ToolItem,
} from "@vrm/platform-contracts";

export type EditorTabId =
  "overview" | "instructions" | "model" | "capabilities" | "behavior";

const props = defineProps<{
  agent: AgentProfile;
  isActive: boolean;
  skills: SkillItem[];
  rules: RuleItem[];
  tools: ToolItem[];
  availableModelsByProvider?: Record<string, string[]>;
  requestPromptPreview?: (
    draft: Partial<AgentProfile>,
  ) => Promise<AgentPromptPreviewResult>;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: "save", agentId: string, payload: Partial<AgentProfile>): void;
  (e: "set-active", agentId: string): void;
  (e: "toggle-favorite", agentId: string): void;
  (e: "navigate-tab", tab: "connections" | "skills" | "rules" | "tools"): void;
}>();

function cloneAgent(agent: AgentProfile): AgentProfile {
  return {
    ...agent,
    category: agent.category || "General",
    tags: [...(agent.tags || [])],
    isFavorite: Boolean(agent.isFavorite),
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

const activeEditorTab = ref<EditorTabId>("overview");
const isEditing = ref(false);
const editForm = ref<AgentProfile>(cloneAgent(props.agent));
const tagDraft = ref("");
const validationError = ref<string | null>(null);

const showPromptPreview = ref(false);
const previewLoading = ref(false);
const previewError = ref<string | null>(null);
const previewResult = ref<AgentPromptPreviewResult | null>(null);

const editorTabs: Array<{ id: EditorTabId; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "instructions", label: "Instructions" },
  { id: "model", label: "Model" },
  { id: "capabilities", label: "Capabilities" },
  { id: "behavior", label: "Behavior" },
];

watch(
  () => props.agent,
  (next, prev) => {
    isEditing.value = false;
    validationError.value = null;
    editForm.value = cloneAgent(next);
    tagDraft.value = "";
    previewResult.value = null;
    if (showPromptPreview.value && next.id !== prev?.id) {
      void refreshPromptPreview();
    }
  },
  { deep: true },
);

const applicableRules = computed(() =>
  [...props.rules]
    .filter(
      (r) => r.scope === "global" || r.applicableAgentId === props.agent.id,
    )
    .sort((a, b) => a.priority - b.priority),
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

const localFallbackPrompt = computed<AgentPromptPreviewResult>(() => {
  const enabledRules = applicableRules.value.filter((r) => r.enabled);
  const enabledSkills = props.skills.filter(
    (s) => s.enabled && editForm.value.associatedSkillIds?.includes(s.id),
  );
  const enabledTools = props.tools.filter(
    (t) => t.enabled && editForm.value.associatedToolIds?.includes(t.id),
  );
  const parts = [
    `You are ${editForm.value.name}, an attentive personal desktop AI companion.`,
    `Personality: ${editForm.value.personality}. Conversational Style: ${editForm.value.conversationalStyle}.`,
  ];
  if (editForm.value.systemInstructions) {
    parts.push(`Instructions: ${editForm.value.systemInstructions}`);
  }
  if (enabledRules.length > 0) {
    parts.push(
      `Operational Rules to obey:\n` +
        enabledRules.map((r) => `- [${r.name}] ${r.content}`).join("\n"),
    );
  }
  if (enabledSkills.length > 0) {
    parts.push(
      `Active Skills:\n` +
        enabledSkills.map((s) => `- [${s.name}] ${s.content}`).join("\n"),
    );
  }
  if (enabledTools.length > 0) {
    parts.push(
      `Available Tools and Capabilities:\n` +
        enabledTools.map((t) => `- ${t.name}: ${t.description}`).join("\n"),
    );
  }
  const systemPrompt = parts.join("\n\n");
  return {
    systemPrompt,
    charCount: systemPrompt.length,
    tokenEstimate: Math.round(systemPrompt.length / 4),
    appliedRuleCount: enabledRules.length,
    appliedSkillCount: enabledSkills.length,
    appliedToolCount: enabledTools.length,
  };
});

const displayedPromptPreview = computed(
  () => previewResult.value || localFallbackPrompt.value,
);

async function refreshPromptPreview() {
  if (!props.requestPromptPreview) {
    previewResult.value = localFallbackPrompt.value;
    return;
  }
  previewLoading.value = true;
  previewError.value = null;
  try {
    previewResult.value = await props.requestPromptPreview({
      ...editForm.value,
    });
  } catch (err: any) {
    previewError.value =
      err?.message ||
      "Failed to load backend prompt preview; showing fallback.";
    previewResult.value = localFallbackPrompt.value;
  } finally {
    previewLoading.value = false;
  }
}

async function togglePromptPreview() {
  showPromptPreview.value = !showPromptPreview.value;
  if (showPromptPreview.value) {
    await refreshPromptPreview();
  }
}

function startEditing() {
  editForm.value = cloneAgent(props.agent);
  validationError.value = null;
  isEditing.value = true;
}

function cancelEditing() {
  isEditing.value = false;
  validationError.value = null;
  editForm.value = cloneAgent(props.agent);
  tagDraft.value = "";
}

function addTagFromInput() {
  if (!isEditing.value) return;
  const incoming = tagDraft.value
    .split(",")
    .map((t) => t.trim().slice(0, 30))
    .filter(Boolean);
  if (incoming.length === 0) return;
  const existing = editForm.value.tags || [];
  const lower = new Set(existing.map((t) => t.toLowerCase()));
  for (const t of incoming) {
    if (!lower.has(t.toLowerCase()) && existing.length < 12) {
      existing.push(t);
      lower.add(t.toLowerCase());
    }
  }
  editForm.value.tags = existing;
  tagDraft.value = "";
}

function removeTag(tag: string) {
  if (!isEditing.value) return;
  editForm.value.tags = (editForm.value.tags || []).filter((t) => t !== tag);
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
    activeEditorTab.value = "overview";
    return;
  }
  if (!editForm.value.preferredModel.trim()) {
    validationError.value = "Default Model ID cannot be empty.";
    activeEditorTab.value = "model";
    return;
  }
  addTagFromInput();
  validationError.value = null;
  emit("save", props.agent.id, {
    name: editForm.value.name.trim(),
    description: editForm.value.description,
    category: editForm.value.category?.trim() || "General",
    tags: [...(editForm.value.tags || [])],
    personality: editForm.value.personality,
    conversationalStyle: editForm.value.conversationalStyle,
    systemInstructions: editForm.value.systemInstructions,
    preferredProvider: editForm.value.preferredProvider,
    preferredModel: editForm.value.preferredModel.trim(),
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
      <div class="editor-identity">
        <div class="editor-title-row">
          <h3>{{ agent.name }}</h3>
          <span v-if="isActive" class="status-pill active"
            >Active Companion</span
          >
          <span v-else class="status-pill inactive">Standby Profile</span>
          <span class="category-pill">{{ agent.category || "General" }}</span>
        </div>
        <p class="editor-subtitle">
          {{
            agent.description ||
            "Configure this agent profile's identity, instructions, default model, and capabilities."
          }}
        </p>
      </div>

      <div class="header-actions">
        <button
          id="agent-editor-favorite-btn"
          type="button"
          class="btn-secondary"
          :aria-pressed="Boolean(agent.isFavorite)"
          :disabled="busy"
          @click="emit('toggle-favorite', agent.id)"
        >
          {{ agent.isFavorite ? "★ Favorited" : "☆ Favorite" }}
        </button>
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

    <!-- Focused 5-Tab Navigation -->
    <div class="editor-tabs" role="tablist" aria-label="Agent profile sections">
      <button
        v-for="tab in editorTabs"
        :key="tab.id"
        :id="`agent-tab-${tab.id}`"
        type="button"
        role="tab"
        class="editor-tab-btn"
        :class="{ active: activeEditorTab === tab.id }"
        :aria-selected="activeEditorTab === tab.id"
        @click="activeEditorTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <div v-if="validationError" class="error-notice" role="alert">
      {{ validationError }}
    </div>

    <!-- Tab 1: Overview -->
    <section
      v-if="activeEditorTab === 'overview'"
      id="agent-panel-overview"
      class="card"
      role="tabpanel"
      aria-labelledby="agent-tab-overview"
    >
      <h4 class="card-title">Overview &amp; Identity</h4>
      <p class="card-desc">
        Role, categorization, tags, and conversational persona for this profile.
      </p>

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
          <label class="form-label" for="agent-category-input">Category</label>
          <input
            id="agent-category-input"
            v-model="editForm.category"
            class="custom-input"
            placeholder="e.g. Companion, Coding, Research"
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

        <div class="form-group">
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
          <label class="form-label" for="agent-tags-input">Tags</label>
          <div class="tags-editor">
            <div v-if="(editForm.tags || []).length > 0" class="tags-list">
              <span v-for="tag in editForm.tags" :key="tag" class="tag-chip">
                #{{ tag }}
                <button
                  v-if="isEditing"
                  type="button"
                  class="tag-remove"
                  :aria-label="`Remove tag ${tag}`"
                  @click="removeTag(tag)"
                >
                  ×
                </button>
              </span>
            </div>
            <div v-if="isEditing" class="tag-input-row">
              <input
                id="agent-tags-input"
                v-model="tagDraft"
                class="custom-input"
                placeholder="Add tags separated by commas and press Enter"
                @keydown.enter.prevent="addTagFromInput"
              />
              <button
                type="button"
                class="btn-secondary"
                @click="addTagFromInput"
              >
                Add
              </button>
            </div>
            <span
              v-else-if="(editForm.tags || []).length === 0"
              class="empty-cap"
            >
              No tags assigned.
            </span>
          </div>
        </div>
      </div>
    </section>

    <!-- Tab 2: Instructions -->
    <section
      v-if="activeEditorTab === 'instructions'"
      id="agent-panel-instructions"
      class="card"
      role="tabpanel"
      aria-labelledby="agent-tab-instructions"
    >
      <h4 class="card-title">System Guidance &amp; Directives</h4>
      <p class="card-desc">
        Core background instructions composed deterministically with active
        rules, skills, and tools by the backend runtime.
      </p>

      <textarea
        id="agent-instructions-textarea"
        v-model="editForm.systemInstructions"
        class="custom-textarea"
        rows="6"
        :disabled="!isEditing"
      ></textarea>

      <div class="prompt-meta-row">
        <span class="char-count">
          {{ editForm.systemInstructions.length }} characters (~{{
            Math.round(editForm.systemInstructions.length / 4)
          }}
          tokens)
        </span>
        <div class="preview-actions">
          <button
            v-if="showPromptPreview"
            id="agent-prompt-refresh-btn"
            type="button"
            class="btn-preview-toggle"
            :disabled="previewLoading"
            @click="refreshPromptPreview"
          >
            {{ previewLoading ? "Refreshing..." : "Refresh Backend Preview" }}
          </button>
          <button
            id="agent-prompt-preview-btn"
            type="button"
            class="btn-preview-toggle"
            @click="togglePromptPreview"
          >
            {{
              showPromptPreview ? "Hide Preview" : "Preview Effective Prompt"
            }}
          </button>
        </div>
      </div>

      <div v-if="showPromptPreview" class="prompt-preview-box">
        <div class="preview-header-row">
          <h5 class="preview-title">Backend Prompt Composition Preview</h5>
          <span class="preview-stats">
            {{ displayedPromptPreview.appliedRuleCount }} rules ·
            {{ displayedPromptPreview.appliedSkillCount }} skills ·
            {{ displayedPromptPreview.appliedToolCount }} tools · ~{{
              displayedPromptPreview.tokenEstimate
            }}
            tokens
          </span>
        </div>
        <div v-if="previewError" class="inline-warning">
          {{ previewError }}
        </div>
        <pre id="agent-prompt-preview-content" class="preview-content">{{
          displayedPromptPreview.systemPrompt
        }}</pre>
      </div>
    </section>

    <!-- Tab 3: Model -->
    <section
      v-if="activeEditorTab === 'model'"
      id="agent-panel-model"
      class="card"
      role="tabpanel"
      aria-labelledby="agent-tab-model"
    >
      <h4 class="card-title">Profile Default AI Provider &amp; Model</h4>
      <p class="card-desc">
        Default provider and model used when starting a conversation with this
        Agent Profile. Temporary switches inside Chat create a per-conversation
        override without modifying this profile.
      </p>

      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="agent-provider-select">
            Default Provider
          </label>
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
          <label class="form-label" for="agent-model-input">
            Default Model ID
          </label>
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

      <div class="boundary-callout">
        <span>
          API keys, local Qwen3 downloads, and per-model sampling parameters are
          managed centrally in Model Manager (F03).
        </span>
        <button
          id="agent-open-model-manager-btn"
          type="button"
          class="btn-link"
          @click="emit('navigate-tab', 'connections')"
        >
          Open Model Manager →
        </button>
      </div>
    </section>

    <!-- Tab 4: Capabilities -->
    <section
      v-if="activeEditorTab === 'capabilities'"
      id="agent-panel-capabilities"
      class="card"
      role="tabpanel"
      aria-labelledby="agent-tab-capabilities"
    >
      <h4 class="card-title">Skills, Rules &amp; Tools</h4>
      <p class="card-desc">
        Bind modular Skills and permission-checked Tools to {{ agent.name }}.
        Rule definitions and tool permission levels remain governed by F04/F08.
      </p>

      <div class="capability-section">
        <div class="cap-header">
          <span class="capability-label">
            Associated Skills ({{ editForm.associatedSkillIds.length }})
          </span>
          <button
            type="button"
            class="btn-link"
            @click="emit('navigate-tab', 'skills')"
          >
            Manage Skills →
          </button>
        </div>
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
        <div class="cap-header">
          <span class="capability-label">
            Associated Tools ({{ editForm.associatedToolIds.length }})
          </span>
          <button
            type="button"
            class="btn-link"
            @click="emit('navigate-tab', 'tools')"
          >
            Manage Tools →
          </button>
        </div>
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
            <span class="perm-tag">{{ tool.permissionLevel }}</span>
          </label>
        </div>
      </div>

      <div class="capability-section">
        <div class="cap-header">
          <span class="capability-label">
            Applicable Rules ({{ applicableRules.length }})
          </span>
          <button
            type="button"
            class="btn-link"
            @click="emit('navigate-tab', 'rules')"
          >
            Manage Rules →
          </button>
        </div>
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
            P{{ rule.priority }} · {{ rule.name }} ({{ rule.scope }})
          </span>
        </div>
      </div>
    </section>

    <!-- Tab 5: Behavior -->
    <section
      v-if="activeEditorTab === 'behavior'"
      id="agent-panel-behavior"
      class="card"
      role="tabpanel"
      aria-labelledby="agent-tab-behavior"
    >
      <h4 class="card-title">Behavioral Preferences</h4>
      <p class="card-desc">
        Control proactivity, memory retention policy linkage, and avatar
        expressiveness.
      </p>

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
    </section>
  </div>
</template>

<style scoped>
.editor-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.editor-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}

.editor-identity {
  min-width: 0;
  flex: 1;
}

.editor-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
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
  font-size: 0.86rem;
}

.status-pill,
.category-pill {
  font-size: 0.72rem;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
}

.status-pill.active {
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.status-pill.inactive {
  background: var(--bg-elevated);
  color: var(--text-secondary);
}

.category-pill {
  background: var(--btn-info-bg);
  color: var(--btn-info-fg);
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.btn-primary {
  padding: 7px 15px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-size: 0.84rem;
  font-weight: 600;
  cursor: pointer;
}

.btn-secondary {
  padding: 7px 14px;
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  border-radius: var(--radius-sm);
  color: var(--btn-surface-text);
  font-size: 0.84rem;
  font-weight: 500;
  cursor: pointer;
}

.editor-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding: 4px;
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-md);
}

.editor-tab-btn {
  padding: 7px 14px;
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  font-weight: 500;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
  transition: background var(--transition-fast);
}

.editor-tab-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.editor-tab-btn.active {
  background: var(--bg-selected);
  color: var(--text-primary);
  font-weight: 600;
}

.editor-tab-btn:focus-visible,
.custom-input:focus-visible,
.custom-textarea:focus-visible,
.compact-select:focus-visible,
.btn-primary:focus-visible,
.btn-secondary:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.error-notice {
  padding: 10px 14px;
  background: var(--alert-error-bg);
  color: var(--alert-error-text);
  border-radius: var(--radius-sm);
  font-size: 0.84rem;
}

.inline-warning {
  font-size: 0.78rem;
  color: var(--alert-warning-text);
  margin-bottom: 8px;
}

.card {
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-card);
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
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.86rem;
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

.tags-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tags-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--accent-muted);
  color: var(--text-primary);
  font-size: 0.78rem;
}

.tag-remove {
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  font-size: 0.9rem;
  line-height: 1;
}

.tag-input-row {
  display: flex;
  gap: 8px;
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
  color: var(--text-muted);
}

.preview-actions {
  display: flex;
  gap: 12px;
  align-items: center;
}

.btn-preview-toggle,
.btn-link {
  background: transparent;
  color: var(--accent-indigo);
  font-size: 0.82rem;
  font-weight: 500;
  cursor: pointer;
}

.prompt-preview-box {
  margin-top: 12px;
  padding: 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
}

.preview-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.preview-title {
  margin: 0;
  font-size: 0.82rem;
  color: var(--text-primary);
}

.preview-stats {
  font-size: 0.74rem;
  color: var(--text-muted);
}

.preview-content {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: var(--font-family-mono);
  font-size: 0.78rem;
  color: var(--text-secondary);
}

.boundary-callout {
  margin-top: 16px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 0.8rem;
  color: var(--text-secondary);
}

.capability-section {
  margin-top: 16px;
}

.capability-section:first-of-type {
  margin-top: 6px;
}

.cap-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.capability-label {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-secondary);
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
  border-color: var(--border-focus);
  background: var(--bg-selected);
}

.cap-chip.disabled {
  cursor: default;
}

.perm-tag {
  font-size: 0.68rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--accent-muted);
  color: var(--text-muted);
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
  color: var(--text-muted);
}

.toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--liquid-glass-border);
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
