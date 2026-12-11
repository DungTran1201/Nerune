<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { useAppStore } from "@vrm/app-core";
import type { AgentProfile, AIProviderId } from "@vrm/platform-contracts";

const emit = defineEmits<{
  (e: "close"): void;
  (e: "created", agent: AgentProfile): void;
}>();

const store = useAppStore();

const ROLE_SUGGESTIONS = [
  "Researcher",
  "Developer",
  "Data Engineer",
  "AI Engineer",
  "Security Analyst",
  "DevOps Engineer",
  "QA Engineer",
  "Technical Writer",
  "System Architect",
  "Personal Companion",
];

const step = ref<1 | 2 | 3>(1);
const saving = ref(false);
const validationError = ref<string | null>(null);
const selectedTemplateId = ref("");

const form = reactive({
  name: "",
  role: "Developer",
  description: "",
  personality: "Focused, analytical, and helpful",
  conversationalStyle: "Clear, concise, and structured",
  systemInstructions: "",
  preferredProvider: "openai" as AIProviderId,
  preferredModel: "",
  proactiveEngagement: false,
  memoryRetention: true,
  expressiveness: "standard" as "subtle" | "standard" | "expressive",
  selectedSkillIds: [] as string[],
  selectedToolIds: [] as string[],
});

const providerChoices = computed(() => {
  const choices: Array<{
    provider: AIProviderId;
    model: string;
    label: string;
    connected: boolean;
  }> = [];

  for (const conn of store.state.modelConnections) {
    const isConnected =
      conn.status === "ready" || conn.status === "authenticated";
    if (isConnected && conn.availableModels?.length) {
      for (const m of conn.availableModels) {
        choices.push({
          provider: conn.provider,
          model: m,
          label: `${conn.provider} / ${m}`,
          connected: true,
        });
      }
    } else if (conn.selectedModel) {
      choices.push({
        provider: conn.provider,
        model: conn.selectedModel,
        label: `${conn.provider} / ${conn.selectedModel}${isConnected ? "" : ` (${conn.status})`}`,
        connected: isConnected,
      });
    }
  }

  for (const lm of store.state.localModels) {
    if (lm.status === "ready") {
      choices.push({
        provider: "local",
        model: lm.id,
        label: `local / ${lm.displayName || lm.id} (Local Ready)`,
        connected: true,
      });
    }
  }

  return choices;
});

const selectedProviderKey = computed({
  get() {
    if (!form.preferredProvider && !form.preferredModel) return "";
    return `${form.preferredProvider}::${form.preferredModel}`;
  },
  set(val: string) {
    if (!val) return;
    const [provider, ...rest] = val.split("::");
    if (provider) form.preferredProvider = provider as AIProviderId;
    form.preferredModel = rest.join("::");
  },
});

const hasConnectedProvider = computed(() =>
  providerChoices.value.some((c) => c.connected),
);

const activeGlobalRules = computed(() =>
  store.state.rules
    .filter((r) => r.enabled && r.scope === "global")
    .sort((a, b) => a.priority - b.priority),
);

function initDefaultProvider() {
  const firstConnected = providerChoices.value.find((c) => c.connected);
  if (firstConnected) {
    form.preferredProvider = firstConnected.provider;
    form.preferredModel = firstConnected.model;
  } else {
    form.preferredProvider = "openai";
    form.preferredModel = "gpt-4o-mini";
  }
}

onMounted(() => {
  initDefaultProvider();
  if (store.state.isAuthenticated && !store.state.isGuest) {
    void store.fetchAgentTemplates().catch(() => {});
  }
});

function applyTemplate(templateId: string) {
  selectedTemplateId.value = templateId;
  const tpl = store.state.agentTemplates.find((t) => t.id === templateId);
  if (!tpl) return;

  if (!form.name.trim()) form.name = `${tpl.name} Copy`;
  form.role = tpl.role || form.role;
  form.description = tpl.description || form.description;
  form.personality = tpl.personality || form.personality;
  form.conversationalStyle =
    tpl.conversationalStyle || form.conversationalStyle;
  form.systemInstructions = tpl.systemInstructions || form.systemInstructions;
  if (tpl.preferredProvider) form.preferredProvider = tpl.preferredProvider;
  if (tpl.preferredModel) form.preferredModel = tpl.preferredModel;
  form.proactiveEngagement = tpl.behaviorPreferences.proactiveEngagement;
  form.memoryRetention = tpl.behaviorPreferences.memoryRetention;
  form.expressiveness = tpl.behaviorPreferences.expressiveness;

  const validSkillIds = new Set(store.state.skills.map((s) => s.id));
  const validToolIds = new Set(store.state.tools.map((t) => t.id));
  form.selectedSkillIds = tpl.skillIds.filter((id: string) =>
    validSkillIds.has(id),
  );
  form.selectedToolIds = tpl.toolIds.filter((id: string) =>
    validToolIds.has(id),
  );
}

function toggleSkill(skillId: string) {
  const idx = form.selectedSkillIds.indexOf(skillId);
  if (idx >= 0) form.selectedSkillIds.splice(idx, 1);
  else form.selectedSkillIds.push(skillId);
}

function toggleTool(toolId: string) {
  const idx = form.selectedToolIds.indexOf(toolId);
  if (idx >= 0) form.selectedToolIds.splice(idx, 1);
  else form.selectedToolIds.push(toolId);
}

function nextStep() {
  validationError.value = null;
  if (step.value === 1) {
    if (!form.name.trim()) {
      validationError.value = "Agent name is required.";
      return;
    }
    if (!form.role.trim()) {
      validationError.value = "Agent role is required.";
      return;
    }
    step.value = 2;
  } else if (step.value === 2) {
    step.value = 3;
  }
}

async function handleCreateAgent() {
  validationError.value = null;
  if (!form.name.trim()) {
    validationError.value = "Agent name is required.";
    step.value = 1;
    return;
  }
  saving.value = true;
  try {
    const created = await store.createAgent({
      name: form.name.trim(),
      role: form.role.trim() || "Personal Companion",
      description: form.description.trim(),
      personality: form.personality.trim(),
      conversationalStyle: form.conversationalStyle.trim(),
      systemInstructions: form.systemInstructions.trim(),
      preferredProvider: (form.preferredProvider.trim() ||
        "openai") as AIProviderId,
      preferredModel: form.preferredModel.trim() || "gpt-4o-mini",
      associatedSkillIds: [...form.selectedSkillIds],
      associatedToolIds: [...form.selectedToolIds],
      behaviorPreferences: {
        proactiveEngagement: form.proactiveEngagement,
        memoryRetention: form.memoryRetention,
        expressiveness: form.expressiveness,
      },
    });
    emit("created", created);
  } catch (err) {
    validationError.value =
      err instanceof Error
        ? err.message
        : store.state.errorMessage ||
          "Failed to save agent to SQLite. Sign in and check backend status.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div
    id="agent-creation-workbench"
    class="creation-backdrop"
    role="dialog"
    aria-modal="true"
    aria-labelledby="create-agent-title"
  >
    <div class="creation-modal">
      <div class="modal-header">
        <div>
          <div class="eyebrow">SOLARIS AGENT FORGE</div>
          <h3 id="create-agent-title">Create New Agent Star System</h3>
        </div>
        <button
          id="close-create-agent-btn"
          type="button"
          class="icon-close-btn"
          aria-label="Close Create Agent dialog"
          @click="emit('close')"
        >
          ✕
        </button>
      </div>

      <div class="step-pills" role="tablist" aria-label="Creation steps">
        <button
          type="button"
          class="step-pill"
          :class="{ active: step === 1 }"
          @click="step = 1"
        >
          1. Identity &amp; Model
        </button>
        <button
          type="button"
          class="step-pill"
          :class="{ active: step === 2 }"
          @click="step = 2"
        >
          2. Skills &amp; Tools
        </button>
        <button
          type="button"
          class="step-pill"
          :class="{ active: step === 3 }"
          @click="step = 3"
        >
          3. Effective Preview
        </button>
      </div>

      <div v-if="validationError" class="error-banner" role="alert">
        {{ validationError }}
      </div>

      <!-- STEP 1 -->
      <div v-if="step === 1" class="step-body">
        <div v-if="store.state.agentTemplates.length > 0" class="field-group">
          <label for="create-agent-template"
            >Start from Template (Optional)</label
          >
          <select
            id="create-agent-template"
            :value="selectedTemplateId"
            class="field-input"
            @change="applyTemplate(($event.target as HTMLSelectElement).value)"
          >
            <option value="">Blank Agent</option>
            <option
              v-for="tpl in store.state.agentTemplates"
              :key="tpl.id"
              :value="tpl.id"
            >
              {{ tpl.name }} — {{ tpl.role }}
            </option>
          </select>
        </div>

        <div class="field-row">
          <div class="field-group">
            <label for="create-agent-name">Agent Name *</label>
            <input
              id="create-agent-name"
              v-model="form.name"
              type="text"
              class="field-input"
              placeholder="e.g. Lyra Code Architect"
              required
            />
          </div>
          <div class="field-group">
            <label for="create-agent-role">Role *</label>
            <input
              id="create-agent-role"
              v-model="form.role"
              type="text"
              list="galaxy-role-suggestions"
              class="field-input"
              placeholder="Developer, Researcher..."
              required
            />
            <datalist id="galaxy-role-suggestions">
              <option v-for="r in ROLE_SUGGESTIONS" :key="r" :value="r" />
            </datalist>
          </div>
        </div>

        <div class="field-group">
          <label for="create-agent-desc">Description</label>
          <input
            id="create-agent-desc"
            v-model="form.description"
            type="text"
            class="field-input"
            placeholder="Primary mission and domain expertise"
          />
        </div>

        <div class="field-row">
          <div class="field-group">
            <label for="create-agent-personality">Personality</label>
            <input
              id="create-agent-personality"
              v-model="form.personality"
              type="text"
              class="field-input"
            />
          </div>
          <div class="field-group">
            <label for="create-agent-style">Conversational Style</label>
            <input
              id="create-agent-style"
              v-model="form.conversationalStyle"
              type="text"
              class="field-input"
            />
          </div>
        </div>

        <div class="field-group">
          <label for="create-agent-instructions">System Instructions</label>
          <textarea
            id="create-agent-instructions"
            v-model="form.systemInstructions"
            rows="3"
            class="field-textarea"
            placeholder="Core instructions included at the top of the agent system prompt"
          />
        </div>

        <div class="field-row">
          <div class="field-group">
            <label for="create-agent-provider-select"
              >Connected Provider / Model</label
            >
            <select
              v-if="providerChoices.length > 0"
              id="create-agent-provider-select"
              v-model="selectedProviderKey"
              class="field-input"
            >
              <option
                v-for="ch in providerChoices"
                :key="ch.label"
                :value="`${ch.provider}::${ch.model}`"
              >
                {{ ch.label }}
              </option>
            </select>
            <div v-else class="warn-note">
              No active model connection detected. Configure provider/model ID
              manually below or in Connections.
            </div>
          </div>
        </div>

        <div class="field-row">
          <div class="field-group">
            <label for="create-agent-provider">Preferred Provider</label>
            <input
              id="create-agent-provider"
              v-model="form.preferredProvider"
              type="text"
              class="field-input"
            />
          </div>
          <div class="field-group">
            <label for="create-agent-model">Preferred Model</label>
            <input
              id="create-agent-model"
              v-model="form.preferredModel"
              type="text"
              class="field-input mono"
            />
          </div>
        </div>

        <div class="prefs-row">
          <label class="checkbox-label">
            <input v-model="form.memoryRetention" type="checkbox" />
            <span>Memory Retention</span>
          </label>
          <label class="checkbox-label">
            <input v-model="form.proactiveEngagement" type="checkbox" />
            <span>Proactive Engagement</span>
          </label>
          <label class="range-label">
            <span>Expressiveness</span>
            <select v-model="form.expressiveness" class="field-input">
              <option value="subtle">subtle</option>
              <option value="standard">standard</option>
              <option value="expressive">expressive</option>
            </select>
          </label>
        </div>
      </div>

      <!-- STEP 2 -->
      <div v-else-if="step === 2" class="step-body">
        <div class="picker-section">
          <div class="section-heading">
            <span>Bind Skills (Inner Asteroid Belt)</span>
            <span class="count-pill"
              >{{ form.selectedSkillIds.length }} selected</span
            >
          </div>
          <div v-if="store.state.skills.length === 0" class="empty-note">
            No skills in catalog yet. You can create or import skills from the
            Star System Workbench after creation.
          </div>
          <div v-else class="picker-list">
            <label
              v-for="skill in store.state.skills"
              :key="skill.id"
              class="picker-item"
            >
              <input
                type="checkbox"
                :checked="form.selectedSkillIds.includes(skill.id)"
                @change="toggleSkill(skill.id)"
              />
              <div class="picker-meta">
                <strong>{{ skill.name }}</strong>
                <span
                  >{{ skill.category }} ·
                  {{ skill.description || skill.content.slice(0, 80) }}</span
                >
              </div>
            </label>
          </div>
        </div>

        <div class="picker-section">
          <div class="section-heading">
            <span>Bind Tools (Planetary Satellites)</span>
            <span class="count-pill"
              >{{ form.selectedToolIds.length }} selected</span
            >
          </div>
          <div v-if="store.state.tools.length === 0" class="empty-note">
            No companion tools registered.
          </div>
          <div v-else class="picker-list">
            <label
              v-for="tool in store.state.tools"
              :key="tool.id"
              class="picker-item"
            >
              <input
                type="checkbox"
                :checked="form.selectedToolIds.includes(tool.id)"
                @change="toggleTool(tool.id)"
              />
              <div class="picker-meta">
                <div class="picker-title-row">
                  <strong>{{ tool.name }}</strong>
                  <span
                    class="status-tag"
                    :class="tool.handlerAvailable === false ? 'warn' : 'ok'"
                  >
                    {{
                      tool.handlerAvailable === false
                        ? "NOT EXECUTABLE"
                        : "READY"
                    }}
                  </span>
                  <span class="status-tag">{{ tool.permissionLevel }}</span>
                </div>
                <span>{{ tool.description }}</span>
              </div>
            </label>
          </div>
        </div>

        <div class="picker-section">
          <div class="section-heading">
            <span>Automatic Global Rules (Outer Asteroid Belt)</span>
            <span class="count-pill"
              >{{ activeGlobalRules.length }} active</span
            >
          </div>
          <div v-if="activeGlobalRules.length === 0" class="empty-note">
            No active global rules. Agent-specific rules can be created after
            saving the agent.
          </div>
          <div v-else class="global-rules-preview">
            <div
              v-for="rule in activeGlobalRules"
              :key="rule.id"
              class="global-rule-chip"
            >
              <strong>P{{ rule.priority }} · {{ rule.name }}</strong>
              <span>{{ rule.content }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- STEP 3 -->
      <div v-else class="step-body">
        <div v-if="!hasConnectedProvider" class="warn-note">
          Warning: No connected provider is currently online. The Star System
          will still be created cleanly in SQLite, but chat replies require an
          active connection.
        </div>

        <div class="summary-card">
          <div class="summary-row">
            <span>Agent Identity</span>
            <strong>{{ form.name || "(Unnamed)" }} · {{ form.role }}</strong>
          </div>
          <div class="summary-row">
            <span>Provider / Model</span>
            <strong class="mono"
              >{{ form.preferredProvider }} / {{ form.preferredModel }}</strong
            >
          </div>
          <div class="summary-row">
            <span>Bound Skills</span>
            <strong>{{ form.selectedSkillIds.length }}</strong>
          </div>
          <div class="summary-row">
            <span>Bound Tools</span>
            <strong>{{ form.selectedToolIds.length }}</strong>
          </div>
          <div class="summary-row">
            <span>Applicable Global Rules</span>
            <strong>{{ activeGlobalRules.length }}</strong>
          </div>
        </div>

        <div class="field-group">
          <label>Effective Prompt Preview</label>
          <pre class="prompt-preview">
You are {{ form.name || "Companion" }} ({{
              form.role || "Personal Companion"
            }}), an attentive personal desktop AI companion.
Personality: {{ form.personality }}. Conversational Style: {{
              form.conversationalStyle
            }}.{{
              form.systemInstructions
                ? `\n\nInstructions: ${form.systemInstructions}`
                : ""
            }}</pre>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="secondary-btn" @click="emit('close')">
          Cancel
        </button>
        <div class="footer-right">
          <button
            v-if="step > 1"
            type="button"
            class="secondary-btn"
            @click="step = (step - 1) as 1 | 2 | 3"
          >
            Back
          </button>
          <button
            v-if="step < 3"
            id="create-agent-next-btn"
            type="button"
            class="primary-btn"
            @click="nextStep"
          >
            Next
          </button>
          <button
            v-else
            id="create-agent-submit-btn"
            type="button"
            class="primary-btn"
            :disabled="saving"
            @click="handleCreateAgent"
          >
            {{
              saving ? "Saving to SQLite..." : "Save &amp; Create Star System"
            }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.creation-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(2, 6, 23, 0.78);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.creation-modal {
  width: min(680px, 100%);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border-radius: 14px;
  background: rgba(9, 15, 32, 0.96);
  border: 1px solid rgba(56, 189, 248, 0.35);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
  color: #f8fafc;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.eyebrow {
  font-size: 0.64rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #38bdf8;
}

.modal-header h3 {
  margin: 2px 0 0;
  font-size: 1.08rem;
}

.icon-close-btn {
  background: transparent;
  border: 1px solid rgba(148, 163, 184, 0.25);
  color: #cbd5e1;
  border-radius: 6px;
  width: 28px;
  height: 28px;
  cursor: pointer;
}

.step-pills {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.step-pill {
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.2);
  background: rgba(15, 23, 42, 0.65);
  color: #94a3b8;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}

.step-pill.active {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(56, 189, 248, 0.16);
  color: #e0f2fe;
}

.error-banner {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(239, 68, 68, 0.16);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fecaca;
  font-size: 0.76rem;
}

.warn-note {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.35);
  color: #fde68a;
  font-size: 0.74rem;
}

.step-body {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding-right: 4px;
}

.field-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.field-group label {
  font-size: 0.72rem;
  color: #94a3b8;
  font-weight: 600;
}

.field-input,
.field-textarea {
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  font-size: 0.78rem;
}

.field-textarea {
  resize: vertical;
  font-family: inherit;
}

.prefs-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.checkbox-label,
.range-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.74rem;
  color: #cbd5e1;
}

.picker-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.74rem;
  font-weight: 600;
  color: #cbd5e1;
}

.count-pill {
  font-size: 0.66rem;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(56, 189, 248, 0.18);
  color: #7dd3fc;
}

.picker-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 150px;
  overflow-y: auto;
}

.picker-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.16);
  cursor: pointer;
}

.picker-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 0.72rem;
  color: #94a3b8;
}

.picker-meta strong {
  color: #f1f5f9;
}

.picker-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.status-tag {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.2);
  color: #cbd5e1;
}

.status-tag.ok {
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}

.status-tag.warn {
  background: rgba(245, 158, 11, 0.2);
  color: #fde68a;
}

.empty-note {
  font-size: 0.73rem;
  color: #64748b;
}

.global-rules-preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.global-rule-chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(59, 130, 246, 0.25);
  font-size: 0.71rem;
  color: #cbd5e1;
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.summary-row {
  display: flex;
  justify-content: space-between;
  font-size: 0.75rem;
  color: #94a3b8;
}

.summary-row strong {
  color: #f8fafc;
}

.prompt-preview {
  margin: 0;
  padding: 10px;
  border-radius: 8px;
  background: rgba(2, 6, 23, 0.75);
  border: 1px solid rgba(148, 163, 184, 0.16);
  font-size: 0.71rem;
  line-height: 1.45;
  color: #cbd5e1;
  white-space: pre-wrap;
  max-height: 150px;
  overflow-y: auto;
}

.modal-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 6px;
  border-top: 1px solid rgba(148, 163, 184, 0.14);
}

.footer-right {
  display: flex;
  gap: 8px;
}

.primary-btn,
.secondary-btn {
  padding: 7px 14px;
  border-radius: 7px;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.primary-btn {
  background: rgba(56, 189, 248, 0.24);
  border: 1px solid rgba(56, 189, 248, 0.65);
  color: #f0f9ff;
}

.primary-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.secondary-btn {
  background: rgba(15, 23, 42, 0.8);
  border: 1px solid rgba(148, 163, 184, 0.24);
  color: #cbd5e1;
}

.mono {
  font-family: var(--font-family-mono);
}
</style>
