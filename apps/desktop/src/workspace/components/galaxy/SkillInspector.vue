<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AsteroidDefinition } from "../../galaxy/domain/celestial-body-model";

const props = defineProps<{
  asteroid: AsteroidDefinition;
  agentId?: string;
  hideBackLink?: boolean;
}>();

const emit = defineEmits<{
  (e: "back-to-system"): void;
}>();

const store = useAppStore();
const busy = ref(false);
const editingDef = ref(false);
const confirmDeleteDef = ref(false);
const error = ref<string | null>(null);
const notice = ref<string | null>(null);

const bindingDraft = reactive({
  priority: 1,
  instructionOverride: "",
});

const defDraft = reactive({
  name: "",
  category: "",
  description: "",
  content: "",
});

const sourceSkill = computed(() =>
  store.state.skills.find((s) => s.id === props.asteroid.resourceId),
);

watch(
  () => props.asteroid,
  (ast) => {
    error.value = null;
    notice.value = null;
    confirmDeleteDef.value = false;
    editingDef.value = false;
    bindingDraft.priority = ast.priority ?? 1;
    bindingDraft.instructionOverride = "";
    const def = sourceSkill.value;
    defDraft.name = def?.name || ast.name;
    defDraft.category = def?.category || ast.category || "General";
    defDraft.description = def?.description || ast.description || "";
    defDraft.content = def?.content || ast.content || "";
  },
  { immediate: true, deep: true },
);

async function togglePerAgentEnabled() {
  if (props.asteroid.isDemo || !props.agentId) return;
  error.value = null;
  busy.value = true;
  try {
    const ok = await store.updateAgentSkillBinding(
      props.agentId,
      props.asteroid.resourceId,
      { enabled: !props.asteroid.enabled },
    );
    if (!ok) {
      error.value =
        store.state.errorMessage || "Failed to toggle per-agent skill state.";
    }
  } finally {
    busy.value = false;
  }
}

async function saveAgentBindingPrefs() {
  if (props.asteroid.isDemo || !props.agentId) return;
  error.value = null;
  busy.value = true;
  try {
    const ok = await store.updateAgentSkillBinding(
      props.agentId,
      props.asteroid.resourceId,
      {
        priority: Number(bindingDraft.priority) || 1,
        instructionOverride: bindingDraft.instructionOverride.trim() || null,
      },
    );
    if (!ok) {
      error.value =
        store.state.errorMessage || "Failed to update skill binding.";
      return;
    }
    notice.value = "Updated agent-specific skill binding.";
  } finally {
    busy.value = false;
  }
}

async function saveDefinitionEdit() {
  if (props.asteroid.isDemo) return;
  if (!defDraft.name.trim() || !defDraft.content.trim()) {
    error.value = "Skill name and content are required.";
    return;
  }
  error.value = null;
  busy.value = true;
  try {
    await store.updateSkill(props.asteroid.resourceId, {
      name: defDraft.name.trim(),
      category: defDraft.category.trim() || "General",
      description: defDraft.description.trim(),
      content: defDraft.content.trim(),
    });
    editingDef.value = false;
    notice.value = "Updated Skill definition in SQLite.";
  } finally {
    busy.value = false;
  }
}

async function handleUnassign() {
  if (props.asteroid.isDemo || !props.agentId) return;
  error.value = null;
  busy.value = true;
  try {
    await store.unassignSkillFromAgent(
      props.agentId,
      props.asteroid.resourceId,
    );
    emit("back-to-system");
  } catch (err) {
    error.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage || "Failed to unassign skill from agent.";
  } finally {
    busy.value = false;
  }
}

async function handleDeleteDefinition() {
  if (props.asteroid.isDemo) return;
  error.value = null;
  busy.value = true;
  try {
    await store.deleteSkill(props.asteroid.resourceId);
    confirmDeleteDef.value = false;
    emit("back-to-system");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div id="galaxy-skill-inspector" class="resource-inspector">
    <div v-if="!hideBackLink" class="top-nav">
      <button
        type="button"
        class="back-link-btn"
        @click="emit('back-to-system')"
      >
        ← Back to Star System
      </button>
    </div>

    <div class="header-block">
      <div class="badges-row">
        <span class="type-badge">INNER ASTEROID BELT · SKILL</span>
        <span v-if="asteroid.isDemo" class="demo-badge">DEMO</span>
        <span v-else class="live-badge">SAVED</span>
      </div>
      <h4>{{ asteroid.name }}</h4>
      <p class="desc">{{ asteroid.description || "—" }}</p>
    </div>

    <div v-if="error" class="error-banner" role="alert">{{ error }}</div>
    <div v-if="notice" class="notice-banner">{{ notice }}</div>

    <div class="kv-grid">
      <div class="kv-item">
        <span class="kv-label">Category</span>
        <span class="kv-val">{{ asteroid.category || "General" }}</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Agent Binding Status</span>
        <span
          class="kv-val"
          :class="asteroid.enabled ? 'status-on' : 'status-off'"
        >
          {{ asteroid.enabled ? "Enabled for Agent" : "Disabled for Agent" }}
        </span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Orbital Radius</span>
        <span class="kv-val mono">{{ asteroid.orbitalRadius }} AU</span>
      </div>
      <div class="kv-item">
        <span class="kv-label">Resource ID</span>
        <span class="kv-val mono">{{ asteroid.resourceId }}</span>
      </div>
    </div>

    <!-- Per-Agent Binding Controls (Saved Only) -->
    <div v-if="!asteroid.isDemo && agentId" class="control-card">
      <div class="field-label">Per-Agent Skill Controls</div>
      <div class="ctrl-row">
        <button
          id="skill-toggle-agent-btn"
          type="button"
          class="ctrl-btn primary"
          :disabled="busy"
          @click="togglePerAgentEnabled"
        >
          {{
            asteroid.enabled
              ? "Disable for this Agent"
              : "Enable for this Agent"
          }}
        </button>
        <button
          id="skill-unassign-agent-btn"
          type="button"
          class="ctrl-btn warn"
          :disabled="busy"
          @click="handleUnassign"
        >
          Unassign
        </button>
      </div>

      <div class="override-grid">
        <div class="field-group">
          <label for="skill-binding-priority">Priority</label>
          <input
            id="skill-binding-priority"
            v-model.number="bindingDraft.priority"
            type="number"
            min="1"
            class="field-input"
          />
        </div>
        <div class="field-group">
          <label for="skill-binding-override"
            >Agent Instruction Override (Optional)</label
          >
          <input
            id="skill-binding-override"
            v-model="bindingDraft.instructionOverride"
            type="text"
            class="field-input"
            placeholder="Additional per-agent nuance..."
          />
        </div>
      </div>
      <button
        type="button"
        class="ctrl-btn"
        :disabled="busy"
        @click="saveAgentBindingPrefs"
      >
        Save Agent Binding Options
      </button>
    </div>

    <!-- Definition Display or Edit -->
    <div v-if="!asteroid.isDemo && editingDef" class="control-card">
      <div class="field-label">Edit Shared Skill Definition</div>
      <div class="field-group">
        <label>Name</label>
        <input v-model="defDraft.name" type="text" class="field-input" />
      </div>
      <div class="field-group">
        <label>Category</label>
        <input v-model="defDraft.category" type="text" class="field-input" />
      </div>
      <div class="field-group">
        <label>Description</label>
        <input v-model="defDraft.description" type="text" class="field-input" />
      </div>
      <div class="field-group">
        <label>Content (Prompt Instructions)</label>
        <textarea v-model="defDraft.content" rows="4" class="field-textarea" />
      </div>
      <div class="ctrl-row">
        <button
          id="skill-save-def-btn"
          type="button"
          class="ctrl-btn primary"
          :disabled="busy"
          @click="saveDefinitionEdit"
        >
          Save Definition
        </button>
        <button type="button" class="ctrl-btn" @click="editingDef = false">
          Cancel
        </button>
      </div>
    </div>

    <div v-else class="field-card">
      <div class="field-label">Skill Content</div>
      <div class="field-body">{{ asteroid.content }}</div>
    </div>

    <div v-if="!asteroid.isDemo && !editingDef" class="def-footer">
      <button
        id="skill-edit-def-btn"
        type="button"
        class="ctrl-btn"
        @click="editingDef = true"
      >
        Edit Skill Definition
      </button>
      <button
        id="skill-delete-def-btn"
        type="button"
        class="ctrl-btn danger"
        @click="confirmDeleteDef = true"
      >
        Delete Definition
      </button>
    </div>

    <div v-if="confirmDeleteDef" class="confirm-box" role="alertdialog">
      <p>
        Delete <strong>{{ asteroid.name }}</strong> permanently from the global
        Skill catalog (removes from all agents)? Use Unassign instead to remove
        only from this agent.
      </p>
      <div class="ctrl-row">
        <button
          id="skill-confirm-delete-btn"
          type="button"
          class="ctrl-btn danger"
          :disabled="busy"
          @click="handleDeleteDefinition"
        >
          Confirm Delete
        </button>
        <button
          type="button"
          class="ctrl-btn"
          @click="confirmDeleteDef = false"
        >
          Cancel
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.resource-inspector {
  display: flex;
  flex-direction: column;
  gap: 11px;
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
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #2dd4bf;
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

.desc {
  margin: 4px 0 0;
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

.ctrl-row,
.def-footer {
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

.override-grid,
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

.confirm-box p {
  margin: 0 0 8px;
}
</style>
