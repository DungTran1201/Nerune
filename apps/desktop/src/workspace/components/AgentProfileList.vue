<script setup lang="ts">
import { ref, computed } from "vue";
import type { AIProviderId, AgentProfile } from "@vrm/platform-contracts";

const props = defineProps<{
  agents: AgentProfile[];
  activeAgentId: string;
  selectedAgentId: string;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: "select", agentId: string): void;
  (e: "set-active", agentId: string): void;
  (e: "create", payload: Partial<AgentProfile>): void;
  (e: "duplicate", agentId: string): void;
  (e: "delete", agentId: string): void;
}>();

const searchQuery = ref("");
const showCreateForm = ref(false);
const createError = ref<string | null>(null);
const confirmDeleteId = ref<string | null>(null);

const newProfile = ref<{
  name: string;
  description: string;
  personality: string;
  conversationalStyle: string;
  preferredProvider: AIProviderId;
  preferredModel: string;
}>({
  name: "",
  description: "",
  personality: "Warm, thoughtful, and attentive",
  conversationalStyle: "Clear, natural, and supportive",
  preferredProvider: "gemini",
  preferredModel: "gemini-2.5-flash",
});

const filteredAgents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.agents;
  return props.agents.filter(
    (a) =>
      a.name.toLowerCase().includes(q) ||
      a.description.toLowerCase().includes(q) ||
      a.personality.toLowerCase().includes(q) ||
      a.preferredProvider.toLowerCase().includes(q) ||
      a.preferredModel.toLowerCase().includes(q),
  );
});

const canDelete = computed(() => props.agents.length > 1);

function openCreateForm() {
  createError.value = null;
  newProfile.value = {
    name: "",
    description: "",
    personality: "Warm, thoughtful, and attentive",
    conversationalStyle: "Clear, natural, and supportive",
    preferredProvider: "gemini",
    preferredModel: "gemini-2.5-flash",
  };
  showCreateForm.value = true;
}

function submitCreate() {
  if (!newProfile.value.name.trim()) {
    createError.value = "Profile name is required.";
    return;
  }
  createError.value = null;
  emit("create", {
    name: newProfile.value.name.trim(),
    description: newProfile.value.description.trim(),
    personality: newProfile.value.personality.trim(),
    conversationalStyle: newProfile.value.conversationalStyle.trim(),
    preferredProvider: newProfile.value.preferredProvider,
    preferredModel:
      newProfile.value.preferredModel.trim() || "gemini-2.5-flash",
  });
  showCreateForm.value = false;
}

function requestDelete(agentId: string) {
  if (!canDelete.value) return;
  if (confirmDeleteId.value === agentId) {
    confirmDeleteId.value = null;
    emit("delete", agentId);
  } else {
    confirmDeleteId.value = agentId;
  }
}
</script>

<template>
  <aside class="profile-list-panel" aria-label="Agent Profile List">
    <div class="list-header">
      <div class="list-title-row">
        <h3>Agent Profiles</h3>
        <span class="count-pill">{{ agents.length }}</span>
      </div>
      <button
        id="agent-create-btn"
        type="button"
        class="btn-new-profile"
        :disabled="busy"
        @click="openCreateForm"
      >
        + New Profile
      </button>
    </div>

    <div class="search-box">
      <input
        id="agent-profile-search"
        v-model="searchQuery"
        type="search"
        class="search-input"
        placeholder="Search profiles..."
        aria-label="Search agent profiles"
      />
    </div>

    <!-- Inline Create Form -->
    <form
      v-if="showCreateForm"
      id="agent-create-form"
      class="create-card"
      @submit.prevent="submitCreate"
    >
      <div class="create-card-header">
        <strong>Create Agent Profile</strong>
        <button type="button" class="btn-text" @click="showCreateForm = false">
          Close
        </button>
      </div>
      <div v-if="createError" class="inline-error">{{ createError }}</div>
      <input
        id="new-agent-name-input"
        v-model="newProfile.name"
        class="compact-input"
        placeholder="Profile Name *"
        aria-label="New profile name"
      />
      <input
        id="new-agent-desc-input"
        v-model="newProfile.description"
        class="compact-input"
        placeholder="Short description"
        aria-label="New profile description"
      />
      <div class="compact-row">
        <select
          id="new-agent-provider-select"
          v-model="newProfile.preferredProvider"
          class="compact-input"
          aria-label="Preferred provider"
        >
          <option value="gemini">Gemini</option>
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic</option>
          <option value="local">Local</option>
        </select>
        <input
          id="new-agent-model-input"
          v-model="newProfile.preferredModel"
          class="compact-input"
          placeholder="Model ID"
          aria-label="Preferred model"
        />
      </div>
      <div class="create-actions">
        <button type="button" class="btn-ghost" @click="showCreateForm = false">
          Cancel
        </button>
        <button
          id="agent-create-submit-btn"
          type="submit"
          class="btn-primary-sm"
          :disabled="busy"
        >
          Create
        </button>
      </div>
    </form>

    <!-- Profiles List -->
    <div class="profiles-scroll">
      <div v-if="filteredAgents.length === 0" class="empty-list">
        No agent profiles match "{{ searchQuery }}".
      </div>

      <div
        v-for="agent in filteredAgents"
        :key="agent.id"
        class="profile-item"
        :class="{
          selected: agent.id === selectedAgentId,
          active: agent.id === activeAgentId,
        }"
        :data-agent-id="agent.id"
        role="button"
        tabindex="0"
        @click="emit('select', agent.id)"
        @keydown.enter.prevent="emit('select', agent.id)"
      >
        <div class="profile-item-top">
          <div class="avatar-badge">
            {{ (agent.name || "A").slice(0, 1).toUpperCase() }}
          </div>
          <div class="profile-meta">
            <div class="profile-name-row">
              <span class="profile-name">{{ agent.name }}</span>
              <span v-if="agent.id === activeAgentId" class="active-pill">
                Active
              </span>
            </div>
            <span class="model-chip">
              {{ agent.preferredProvider }} · {{ agent.preferredModel }}
            </span>
          </div>
        </div>

        <p v-if="agent.description" class="profile-desc">
          {{ agent.description }}
        </p>

        <div class="profile-item-actions" @click.stop>
          <button
            v-if="agent.id !== activeAgentId"
            type="button"
            class="action-chip action-activate"
            :disabled="busy"
            @click="emit('set-active', agent.id)"
          >
            Set Active
          </button>
          <button
            type="button"
            class="action-chip"
            :disabled="busy"
            @click="emit('duplicate', agent.id)"
          >
            Duplicate
          </button>
          <button
            type="button"
            class="action-chip action-danger"
            :disabled="!canDelete || busy"
            :title="
              canDelete
                ? 'Delete profile'
                : 'Cannot delete the last remaining profile'
            "
            @click="requestDelete(agent.id)"
          >
            {{ confirmDeleteId === agent.id ? "Confirm?" : "Delete" }}
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.profile-list-panel {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  height: fit-content;
}

.list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.list-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.list-title-row h3 {
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0;
}

.count-pill {
  font-size: 0.75rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--bg-elevated);
  color: var(--text-secondary);
}

.btn-new-profile {
  padding: 6px 12px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
}

.btn-new-profile:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.search-input,
.compact-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  background: var(--bg-elevated);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.84rem;
}

.create-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: var(--bg-elevated);
  border-radius: var(--radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.create-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.85rem;
  color: var(--text-primary);
}

.compact-row {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 6px;
}

.create-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.btn-primary-sm {
  padding: 6px 12px;
  background: var(--btn-primary-bg);
  color: var(--btn-primary-text);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  font-weight: 600;
}

.btn-ghost,
.btn-text {
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.8rem;
  padding: 4px 8px;
  cursor: pointer;
}

.inline-error {
  font-size: 0.78rem;
  color: #f87171;
}

.profiles-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-list {
  font-size: 0.84rem;
  color: var(--text-secondary);
  padding: 16px 8px;
  text-align: center;
}

.profile-item {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid transparent;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color var(--transition-fast);
}

.profile-item:hover {
  border-color: rgba(255, 255, 255, 0.16);
}

.profile-item.selected {
  border-color: var(--accent, #7c9cff);
  background: rgba(124, 156, 255, 0.08);
}

.profile-item-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.avatar-badge {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: rgba(124, 156, 255, 0.2);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 0.9rem;
  flex-shrink: 0;
}

.profile-meta {
  min-width: 0;
  flex: 1;
}

.profile-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.profile-name {
  font-weight: 600;
  font-size: 0.92rem;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.active-pill {
  font-size: 0.7rem;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.18);
  color: #10b981;
}

.model-chip {
  display: block;
  font-size: 0.75rem;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.profile-desc {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-secondary);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.profile-item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.action-chip {
  font-size: 0.74rem;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-primary);
  cursor: pointer;
}

.action-chip:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.action-activate {
  background: rgba(16, 185, 129, 0.14);
  color: #34d399;
}

.action-danger {
  color: #f87171;
}
</style>
