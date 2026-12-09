<script setup lang="ts">
import { ref, computed } from "vue";
import type { AIProviderId, AgentProfile } from "@vrm/platform-contracts";

export type AgentLibraryTab = "all" | "favorites" | "recent";
export type AgentSortField = "name" | "lastUsed" | "lastModified";

const props = defineProps<{
  agents: AgentProfile[];
  activeAgentId: string;
  selectedAgentId: string;
  lastUsedMap?: Record<string, string>;
  loading?: boolean;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: "select", agentId: string): void;
  (e: "set-active", agentId: string): void;
  (e: "toggle-favorite", agentId: string): void;
  (e: "create", payload: Partial<AgentProfile>): void;
  (e: "duplicate", agentId: string): void;
  (e: "delete", agentId: string): void;
}>();

const libraryTab = ref<AgentLibraryTab>("all");
const searchQuery = ref("");
const filterCategory = ref<string>("all");
const filterProvider = ref<string>("all");
const filterModel = ref<string>("all");
const sortBy = ref<AgentSortField>("name");

const showCreateForm = ref(false);
const createError = ref<string | null>(null);
const confirmDeleteId = ref<string | null>(null);

const newProfile = ref<{
  name: string;
  category: string;
  tagsText: string;
  description: string;
  personality: string;
  conversationalStyle: string;
  preferredProvider: AIProviderId;
  preferredModel: string;
}>({
  name: "",
  category: "General",
  tagsText: "",
  description: "",
  personality: "Warm, thoughtful, and attentive",
  conversationalStyle: "Clear, natural, and supportive",
  preferredProvider: "gemini",
  preferredModel: "gemini-2.5-flash",
});

function resolveLastUsed(agent: AgentProfile): string | undefined {
  const fromMap = props.lastUsedMap?.[agent.id];
  if (fromMap && agent.lastUsedAt) {
    return fromMap > agent.lastUsedAt ? fromMap : agent.lastUsedAt;
  }
  return fromMap || agent.lastUsedAt;
}

const availableCategories = computed(() => {
  const set = new Set<string>();
  for (const a of props.agents) {
    set.add(a.category?.trim() || "General");
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
});

const availableProviders = computed(() => {
  const set = new Set<string>();
  for (const a of props.agents) {
    if (a.preferredProvider) set.add(a.preferredProvider);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
});

const availableModels = computed(() => {
  const set = new Set<string>();
  for (const a of props.agents) {
    if (a.preferredModel) set.add(a.preferredModel);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
});

const favoriteCount = computed(
  () => props.agents.filter((a) => Boolean(a.isFavorite)).length,
);

const recentCount = computed(
  () => props.agents.filter((a) => Boolean(resolveLastUsed(a))).length,
);

const hasActiveFilters = computed(
  () =>
    libraryTab.value !== "all" ||
    searchQuery.value.trim().length > 0 ||
    filterCategory.value !== "all" ||
    filterProvider.value !== "all" ||
    filterModel.value !== "all",
);

const filteredAgents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = props.agents.filter((agent) => {
    if (libraryTab.value === "favorites" && !agent.isFavorite) return false;
    if (libraryTab.value === "recent" && !resolveLastUsed(agent)) return false;

    const category = agent.category?.trim() || "General";
    if (
      filterCategory.value !== "all" &&
      category.toLowerCase() !== filterCategory.value.toLowerCase()
    ) {
      return false;
    }
    if (
      filterProvider.value !== "all" &&
      agent.preferredProvider !== filterProvider.value
    ) {
      return false;
    }
    if (
      filterModel.value !== "all" &&
      agent.preferredModel !== filterModel.value
    ) {
      return false;
    }
    if (!q) return true;

    const tags = (agent.tags || []).join(" ").toLowerCase();
    return (
      agent.name.toLowerCase().includes(q) ||
      agent.description.toLowerCase().includes(q) ||
      category.toLowerCase().includes(q) ||
      tags.includes(q) ||
      agent.preferredProvider.toLowerCase().includes(q) ||
      agent.preferredModel.toLowerCase().includes(q)
    );
  });

  return [...list].sort((a, b) => {
    if (sortBy.value === "lastUsed") {
      const aTime = resolveLastUsed(a) || "";
      const bTime = resolveLastUsed(b) || "";
      if (aTime !== bTime) return bTime.localeCompare(aTime);
    } else if (sortBy.value === "lastModified") {
      const aMod = a.updatedAt || a.createdAt || "";
      const bMod = b.updatedAt || b.createdAt || "";
      if (aMod !== bMod) return bMod.localeCompare(aMod);
    }
    return a.name.localeCompare(b.name);
  });
});

const canDelete = computed(() => props.agents.length > 1);

function clearFilters() {
  libraryTab.value = "all";
  searchQuery.value = "";
  filterCategory.value = "all";
  filterProvider.value = "all";
  filterModel.value = "all";
}

function parseTags(raw: string): string[] {
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function openCreateForm() {
  createError.value = null;
  newProfile.value = {
    name: "",
    category: "General",
    tagsText: "",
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
    category: newProfile.value.category.trim() || "General",
    tags: parseTags(newProfile.value.tagsText),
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

function formatRelativeDate(iso?: string): string {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Never";
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
</script>

<template>
  <aside class="profile-library-panel" aria-label="Agent Library">
    <div class="library-header">
      <div class="library-title-row">
        <h3>Agent Library</h3>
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

    <!-- Library Scope Tabs: All / Favorites / Recently Used -->
    <div class="library-tabs" role="tablist" aria-label="Agent library views">
      <button
        id="agent-lib-tab-all"
        type="button"
        role="tab"
        class="lib-tab"
        :class="{ active: libraryTab === 'all' }"
        :aria-selected="libraryTab === 'all'"
        @click="libraryTab = 'all'"
      >
        All ({{ agents.length }})
      </button>
      <button
        id="agent-lib-tab-favorites"
        type="button"
        role="tab"
        class="lib-tab"
        :class="{ active: libraryTab === 'favorites' }"
        :aria-selected="libraryTab === 'favorites'"
        @click="libraryTab = 'favorites'"
      >
        Favorites ({{ favoriteCount }})
      </button>
      <button
        id="agent-lib-tab-recent"
        type="button"
        role="tab"
        class="lib-tab"
        :class="{ active: libraryTab === 'recent' }"
        :aria-selected="libraryTab === 'recent'"
        @click="libraryTab = 'recent'"
      >
        Recent ({{ recentCount }})
      </button>
    </div>

    <!-- Combined Search -->
    <div class="search-box">
      <input
        id="agent-profile-search"
        v-model="searchQuery"
        type="search"
        class="search-input"
        placeholder="Search name, category, tags, model..."
        aria-label="Search agent profiles"
      />
    </div>

    <!-- Compact Filters & Sort Grid -->
    <div class="filters-grid">
      <select
        id="agent-filter-category"
        v-model="filterCategory"
        class="filter-select"
        aria-label="Filter by category"
      >
        <option value="all">All Categories</option>
        <option v-for="cat in availableCategories" :key="cat" :value="cat">
          {{ cat }}
        </option>
      </select>

      <select
        id="agent-filter-provider"
        v-model="filterProvider"
        class="filter-select"
        aria-label="Filter by provider"
      >
        <option value="all">All Providers</option>
        <option v-for="prov in availableProviders" :key="prov" :value="prov">
          {{ prov }}
        </option>
      </select>

      <select
        id="agent-filter-model"
        v-model="filterModel"
        class="filter-select"
        aria-label="Filter by model"
      >
        <option value="all">All Models</option>
        <option v-for="mod in availableModels" :key="mod" :value="mod">
          {{ mod }}
        </option>
      </select>

      <select
        id="agent-sort-by"
        v-model="sortBy"
        class="filter-select"
        aria-label="Sort agent profiles"
      >
        <option value="name">Sort: Name</option>
        <option value="lastUsed">Sort: Last Used</option>
        <option value="lastModified">Sort: Last Modified</option>
      </select>
    </div>

    <!-- Streamlined Inline Create Form -->
    <form
      v-if="showCreateForm"
      id="agent-create-form"
      class="create-card"
      @submit.prevent="submitCreate"
    >
      <div class="create-card-header">
        <strong>New Agent Profile</strong>
        <button type="button" class="btn-text" @click="showCreateForm = false">
          Close
        </button>
      </div>
      <div v-if="createError" class="inline-error" role="alert">
        {{ createError }}
      </div>
      <input
        id="new-agent-name-input"
        v-model="newProfile.name"
        class="compact-input"
        placeholder="Profile Name *"
        aria-label="New profile name"
      />
      <div class="compact-row-even">
        <input
          id="new-agent-category-input"
          v-model="newProfile.category"
          class="compact-input"
          placeholder="Category (e.g. Coding)"
          aria-label="New profile category"
        />
        <input
          id="new-agent-tags-input"
          v-model="newProfile.tagsText"
          class="compact-input"
          placeholder="Tags (comma-separated)"
          aria-label="New profile tags"
        />
      </div>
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
          placeholder="Default Model ID"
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

    <!-- Loading Skeleton -->
    <div v-if="loading" class="empty-list" role="status">
      Loading agent library...
    </div>

    <!-- Profiles List -->
    <div v-else class="profiles-scroll">
      <div v-if="filteredAgents.length === 0" class="empty-list">
        <p>No agent profiles match the active filters.</p>
        <button
          v-if="hasActiveFilters"
          id="agent-reset-filters-btn"
          type="button"
          class="btn-reset-filters"
          @click="clearFilters"
        >
          Reset Filters
        </button>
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
        :aria-current="agent.id === selectedAgentId ? 'true' : undefined"
        @click="emit('select', agent.id)"
        @keydown.enter.prevent="emit('select', agent.id)"
        @keydown.space.prevent="emit('select', agent.id)"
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
          <button
            type="button"
            class="fav-btn"
            :class="{ 'is-fav': agent.isFavorite }"
            :aria-label="
              agent.isFavorite
                ? `Unfavorite ${agent.name}`
                : `Favorite ${agent.name}`
            "
            :aria-pressed="Boolean(agent.isFavorite)"
            :title="agent.isFavorite ? 'Remove favorite' : 'Mark as favorite'"
            :disabled="busy"
            @click.stop="emit('toggle-favorite', agent.id)"
          >
            {{ agent.isFavorite ? "★" : "☆" }}
          </button>
        </div>

        <p v-if="agent.description" class="profile-desc">
          {{ agent.description }}
        </p>

        <div class="badge-row">
          <span class="category-badge">
            {{ agent.category || "General" }}
          </span>
          <span
            v-for="tag in (agent.tags || []).slice(0, 3)"
            :key="tag"
            class="tag-pill"
          >
            #{{ tag }}
          </span>
          <span v-if="(agent.tags || []).length > 3" class="tag-pill muted">
            +{{ (agent.tags || []).length - 3 }}
          </span>
        </div>

        <div class="meta-footer">
          <span v-if="resolveLastUsed(agent)" class="meta-time">
            Used {{ formatRelativeDate(resolveLastUsed(agent)) }}
          </span>
          <span v-else class="meta-time">Not used yet</span>
        </div>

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
.profile-library-panel {
  background: var(--bg-card);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-card);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  height: fit-content;
}

.library-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.library-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.library-title-row h3 {
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
  margin: 0;
}

.count-pill {
  font-size: 0.72rem;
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
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
}

.btn-new-profile:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.library-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  background: var(--bg-elevated);
  padding: 3px;
  border-radius: var(--radius-sm);
}

.lib-tab {
  padding: 6px 4px;
  border-radius: 4px;
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--text-secondary);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lib-tab.active {
  background: var(--bg-selected);
  color: var(--text-primary);
  font-weight: 600;
}

.search-input,
.compact-input,
.filter-select {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.8rem;
}

.search-input:focus-visible,
.compact-input:focus-visible,
.filter-select:focus-visible,
.profile-item:focus-visible,
.fav-btn:focus-visible,
.lib-tab:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.filters-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.create-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: var(--bg-elevated);
  border-radius: var(--radius-sm);
  border: 1px solid var(--liquid-glass-border);
}

.create-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.84rem;
  color: var(--text-primary);
}

.compact-row {
  display: grid;
  grid-template-columns: 105px 1fr;
  gap: 6px;
}

.compact-row-even {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
  font-size: 0.78rem;
  font-weight: 600;
}

.btn-ghost,
.btn-text {
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.78rem;
  padding: 4px 8px;
  cursor: pointer;
}

.inline-error {
  font-size: 0.76rem;
  color: var(--status-error-fg);
}

.profiles-scroll {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.empty-list {
  font-size: 0.82rem;
  color: var(--text-secondary);
  padding: 16px 8px;
  text-align: center;
}

.empty-list p {
  margin: 0 0 8px;
}

.btn-reset-filters {
  padding: 5px 10px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  font-size: 0.76rem;
  cursor: pointer;
}

.profile-item {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-elevated);
  border: 1px solid transparent;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition:
    border-color var(--transition-fast),
    background var(--transition-fast);
}

.profile-item:hover {
  border-color: var(--liquid-glass-border);
  background: var(--bg-card-hover);
}

.profile-item.selected {
  border-color: var(--border-focus);
  background: var(--bg-selected);
}

.profile-item-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.avatar-badge {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--accent-muted);
  border: 1px solid var(--liquid-glass-border);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 0.86rem;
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
  font-size: 0.9rem;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.active-pill {
  font-size: 0.68rem;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--status-success-bg);
  color: var(--status-success-fg);
}

.model-chip {
  display: block;
  font-size: 0.74rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fav-btn {
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 0.95rem;
  cursor: pointer;
  padding: 2px 5px;
  border-radius: 4px;
}

.fav-btn.is-fav {
  color: var(--accent-warning);
}

.profile-desc {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-secondary);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
}

.category-badge {
  font-size: 0.7rem;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 4px;
  background: var(--btn-info-bg);
  color: var(--btn-info-fg);
}

.tag-pill {
  font-size: 0.7rem;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-muted);
  color: var(--text-secondary);
}

.tag-pill.muted {
  color: var(--text-muted);
}

.meta-footer {
  display: flex;
  justify-content: space-between;
  font-size: 0.7rem;
  color: var(--text-muted);
}

.profile-item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.action-chip {
  font-size: 0.73rem;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--btn-surface-bg);
  border: 1px solid var(--btn-surface-border);
  color: var(--btn-surface-text);
  cursor: pointer;
}

.action-chip:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.action-activate {
  background: var(--btn-success-bg);
  border-color: var(--btn-success-border);
  color: var(--btn-success-fg);
}

.action-danger {
  background: var(--btn-danger-bg);
  border-color: var(--btn-danger-border);
  color: var(--btn-danger-fg);
}
</style>
