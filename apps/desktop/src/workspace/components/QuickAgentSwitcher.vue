<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import type { AgentProfile } from "@vrm/platform-contracts";
import AppIcon from "../../components/AppIcon.vue";

const props = defineProps<{
  agents: AgentProfile[];
  activeAgent: AgentProfile;
  lastUsedMap?: Record<string, string>;
}>();

const emit = defineEmits<{
  (e: "select-agent", agentId: string): void;
  (e: "open-library"): void;
}>();

const isOpen = ref(false);
const searchQuery = ref("");
const switcherRootRef = ref<HTMLElement | null>(null);

function resolveLastUsed(agent: AgentProfile): string {
  const fromMap = props.lastUsedMap?.[agent.id];
  if (fromMap && agent.lastUsedAt) {
    return fromMap > agent.lastUsedAt ? fromMap : agent.lastUsedAt;
  }
  return fromMap || agent.lastUsedAt || "";
}

const filteredAgents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.agents;
  return props.agents.filter((a) => {
    const tags = (a.tags || []).join(" ").toLowerCase();
    const cat = (a.category || "General").toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      a.description.toLowerCase().includes(q) ||
      cat.includes(q) ||
      tags.includes(q) ||
      a.preferredModel.toLowerCase().includes(q)
    );
  });
});

const favoriteAgents = computed(() =>
  filteredAgents.value.filter((a) => Boolean(a.isFavorite)),
);

const recentAgents = computed(() =>
  [...filteredAgents.value]
    .filter((a) => Boolean(resolveLastUsed(a)))
    .sort((a, b) => resolveLastUsed(b).localeCompare(resolveLastUsed(a)))
    .slice(0, 4),
);

function toggleMenu() {
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    searchQuery.value = "";
  }
}

function closeMenu() {
  isOpen.value = false;
}

function pickAgent(agentId: string) {
  emit("select-agent", agentId);
  closeMenu();
}

function handleDocumentClick(event: MouseEvent) {
  if (!isOpen.value) return;
  const target = event.target as Node | null;
  if (
    switcherRootRef.value &&
    target &&
    !switcherRootRef.value.contains(target)
  ) {
    closeMenu();
  }
}

onMounted(() => {
  document.addEventListener("click", handleDocumentClick);
});

onUnmounted(() => {
  document.removeEventListener("click", handleDocumentClick);
});
</script>

<template>
  <div ref="switcherRootRef" class="quick-switcher-wrap">
    <button
      id="chat-quick-agent-btn"
      type="button"
      class="quick-agent-trigger"
      aria-haspopup="listbox"
      :aria-expanded="isOpen"
      :title="`Active Agent Profile: ${activeAgent.name}. Click to switch.`"
      @click.stop="toggleMenu"
      @keydown.escape="closeMenu"
    >
      <div class="agent-meta">
        <div class="agent-headline">
          <span class="agent-name">{{ activeAgent.name }}</span>
          <span class="agent-status-dot" title="Active"></span>
          <AppIcon name="chevron-down" size="12" class="switcher-chevron" />
        </div>
        <span class="agent-subtitle">
          {{ activeAgent.category || "General" }} ·
          {{ activeAgent.personality }}
        </span>
      </div>
    </button>

    <div
      v-if="isOpen"
      id="chat-quick-agent-menu"
      class="quick-agent-menu"
      role="listbox"
      aria-label="Quick Agent Switcher"
      @click.stop
      @keydown.escape="closeMenu"
    >
      <div class="menu-header">
        <strong>Switch Agent Profile</strong>
        <button
          id="chat-open-agent-library-btn"
          type="button"
          class="manage-link"
          @click="
            closeMenu();
            emit('open-library');
          "
        >
          Manage Library →
        </button>
      </div>

      <input
        id="chat-quick-agent-search"
        v-model="searchQuery"
        type="search"
        class="switcher-search"
        placeholder="Search profiles, tags, models..."
        aria-label="Search agent profiles"
      />

      <div class="switcher-groups">
        <div v-if="filteredAgents.length === 0" class="switcher-empty">
          No matching profiles found.
        </div>

        <template v-else>
          <div v-if="favoriteAgents.length > 0" class="switcher-section">
            <span class="section-label">Favorites</span>
            <button
              v-for="agent in favoriteAgents"
              :key="`fav-${agent.id}`"
              type="button"
              role="option"
              class="switcher-option"
              :class="{ 'is-active': agent.id === activeAgent.id }"
              :aria-selected="agent.id === activeAgent.id"
              :data-quick-agent-id="agent.id"
              @click="pickAgent(agent.id)"
            >
              <span class="opt-title">★ {{ agent.name }}</span>
              <span class="opt-meta">
                {{ agent.category || "General" }} · {{ agent.preferredModel }}
              </span>
            </button>
          </div>

          <div v-if="recentAgents.length > 0" class="switcher-section">
            <span class="section-label">Recently Used</span>
            <button
              v-for="agent in recentAgents"
              :key="`recent-${agent.id}`"
              type="button"
              role="option"
              class="switcher-option"
              :class="{ 'is-active': agent.id === activeAgent.id }"
              :aria-selected="agent.id === activeAgent.id"
              :data-quick-agent-id="agent.id"
              @click="pickAgent(agent.id)"
            >
              <span class="opt-title">{{ agent.name }}</span>
              <span class="opt-meta">
                {{ agent.category || "General" }} · {{ agent.preferredModel }}
              </span>
            </button>
          </div>

          <div class="switcher-section">
            <span class="section-label">All Profiles</span>
            <button
              v-for="agent in filteredAgents"
              :key="`all-${agent.id}`"
              type="button"
              role="option"
              class="switcher-option"
              :class="{ 'is-active': agent.id === activeAgent.id }"
              :aria-selected="agent.id === activeAgent.id"
              :data-quick-agent-id="agent.id"
              @click="pickAgent(agent.id)"
            >
              <span class="opt-title">{{ agent.name }}</span>
              <span class="opt-meta">
                {{ agent.category || "General" }} · {{ agent.preferredModel }}
              </span>
            </button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.quick-switcher-wrap {
  position: relative;
  min-width: 0;
}

.quick-agent-trigger {
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  padding: 4px 8px;
  margin: -4px -8px;
  text-align: left;
  cursor: pointer;
  color: inherit;
  transition:
    background var(--transition-fast),
    border-color var(--transition-fast);
}

.quick-agent-trigger:hover {
  background: var(--bg-hover);
  border-color: var(--liquid-glass-border);
}

.quick-agent-trigger:focus-visible,
.switcher-search:focus-visible,
.switcher-option:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 1px;
}

.agent-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.agent-headline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.agent-name {
  font-weight: 600;
  font-size: 0.94rem;
  color: var(--text-primary);
}

.agent-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent-success);
  display: inline-block;
}

.switcher-chevron {
  color: var(--text-muted);
}

.agent-subtitle {
  font-size: 0.76rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 340px;
}

.quick-agent-menu {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  width: min(340px, 88vw);
  max-height: 380px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: var(--glass-surface-strong);
  backdrop-filter: var(--glass-blur);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-md);
  box-shadow: var(--glass-shadow);
  z-index: 80;
}

.menu-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.8rem;
  color: var(--text-primary);
}

.manage-link {
  background: transparent;
  color: var(--accent-indigo);
  font-size: 0.76rem;
  cursor: pointer;
}

.switcher-search {
  width: 100%;
  box-sizing: border-box;
  padding: 7px 10px;
  background: var(--glass-input);
  border: 1px solid var(--liquid-glass-border);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font-size: 0.8rem;
}

.switcher-groups {
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 270px;
}

.switcher-section {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.section-label {
  font-size: 0.68rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  padding: 0 4px;
}

.switcher-option {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.switcher-option:hover {
  background: var(--bg-hover);
}

.switcher-option.is-active {
  background: var(--bg-selected);
}

.opt-title {
  font-size: 0.82rem;
  font-weight: 600;
}

.opt-meta {
  font-size: 0.72rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 165px;
}

.switcher-empty {
  font-size: 0.8rem;
  color: var(--text-muted);
  text-align: center;
  padding: 12px 6px;
}
</style>
