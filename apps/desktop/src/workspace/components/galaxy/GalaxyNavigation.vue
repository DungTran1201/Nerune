<script setup lang="ts">
import { computed, ref } from "vue";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";

export type GalaxyOverviewFilter =
  "all" | "active" | "needs_config" | "no_tools" | "no_skills";

const props = defineProps<{
  systems: readonly StarSystemDefinition[];
  activeAgentId?: string | null;
  focusedAgentId?: string | null;
}>();

const emit = defineEmits<{
  (e: "select-system", systemId: string): void;
  (e: "open-create-agent"): void;
  (e: "start-chat", agentId: string): void;
}>();

const searchQuery = ref("");
const filterMode = ref<GalaxyOverviewFilter>("all");

function needsConfiguration(sys: StarSystemDefinition): boolean {
  const p = sys.star.profile;
  const hasModel = Boolean(
    p.preferredProvider?.trim() && p.preferredModel?.trim(),
  );
  const hasInstructions = Boolean(p.systemInstructions?.trim());
  const hasReadyTools = sys.resources.tools.some(
    (t) => t.enabled && t.status === "ready",
  );
  const hasSkills = sys.resources.skills.some((s) => s.enabled);
  return !hasModel || (!hasInstructions && !hasReadyTools && !hasSkills);
}

const filteredSystems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return props.systems.filter((sys) => {
    if (sys.isDemo) return false;
    if (filterMode.value === "active") {
      if (sys.star.profile.id !== props.activeAgentId) return false;
    } else if (filterMode.value === "no_tools") {
      if (sys.resources.tools.length > 0) return false;
    } else if (filterMode.value === "no_skills") {
      if (sys.resources.skills.length > 0) return false;
    } else if (filterMode.value === "needs_config") {
      if (!needsConfiguration(sys)) return false;
    }

    if (!q) return true;
    if (sys.name.toLowerCase().includes(q)) return true;
    if (sys.star.profile.name.toLowerCase().includes(q)) return true;
    if (sys.role.toLowerCase().includes(q)) return true;
    if (
      sys.resources.tools.some(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q),
      )
    ) {
      return true;
    }
    if (sys.resources.skills.some((s) => s.name.toLowerCase().includes(q))) {
      return true;
    }
    if (sys.resources.rules.some((r) => r.name.toLowerCase().includes(q))) {
      return true;
    }
    return false;
  });
});

function hasConfiguredWarning(sys: StarSystemDefinition): boolean {
  return needsConfiguration(sys);
}
</script>

<template>
  <div id="galaxy-overview-inspector" class="overview-transparent-panel">
    <!-- Top Row: Search beside Filter -->
    <div class="overview-controls-row">
      <input
        id="galaxy-overview-search"
        v-model="searchQuery"
        type="search"
        class="transparent-search"
        placeholder="Search star system, role, tool..."
        aria-label="Search Star Systems"
      />
      <select
        id="galaxy-overview-filter"
        v-model="filterMode"
        class="transparent-filter"
        aria-label="Filter Star Systems"
      >
        <option value="all">All</option>
        <option value="active">Active</option>
        <option value="needs_config">Setup</option>
        <option value="no_tools">No Tools</option>
        <option value="no_skills">No Skills</option>
      </select>
    </div>

    <!-- Star Systems List -->
    <div class="systems-directory">
      <div v-if="filteredSystems.length === 0" class="empty-directory">
        <p v-if="systems.length === 0">No Star Systems created yet.</p>
        <p v-else>No Star Systems match your search or filter.</p>
        <button
          type="button"
          class="small-action-btn primary"
          @click="emit('open-create-agent')"
        >
          + New Star System
        </button>
      </div>

      <div
        v-for="sys in filteredSystems"
        :key="sys.id"
        class="system-row-card"
        :class="{
          active: sys.star.profile.id === activeAgentId,
          focused: sys.star.profile.id === focusedAgentId,
        }"
      >
        <button
          :id="'galaxy-dir-' + sys.id"
          type="button"
          class="system-row-btn"
          @click="emit('select-system', sys.id)"
        >
          <div class="row-top">
            <span
              class="row-star-dot"
              :style="{ backgroundColor: sys.star.colorHex }"
            ></span>
            <span class="row-name">{{ sys.name }}</span>
            <span
              v-if="sys.star.profile.id === activeAgentId"
              class="badge-active"
              >ACTIVE</span
            >
          </div>
          <div class="row-sub">
            <span>{{ sys.star.profile.name }}</span>
            <span>·</span>
            <span>{{ sys.role }}</span>
          </div>
          <div class="row-counts">
            {{ sys.planets.length }}P · {{ sys.resources.tools.length }}T ·
            {{ sys.skillBelt.items.length }}S · {{ sys.ruleBelt.items.length }}R
            <span v-if="hasConfiguredWarning(sys)" class="warn-inline">
              · Needs setup
            </span>
          </div>
        </button>

        <button
          :id="'galaxy-dir-chat-' + sys.id"
          type="button"
          class="row-chat-btn"
          title="Start Conversation"
          @click="emit('start-chat', sys.star.profile.id)"
        >
          Chat
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overview-transparent-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: transparent;
}

.overview-controls-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.transparent-search {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.18);
  color: #f8fafc;
  font-size: 0.74rem;
  backdrop-filter: blur(4px);
}

.transparent-search::placeholder {
  color: rgba(203, 213, 225, 0.65);
}

.transparent-search:focus,
.transparent-filter:focus {
  outline: none;
  border-color: rgba(56, 189, 248, 0.75);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.25);
}

.transparent-filter {
  flex: 0 0 auto;
  width: 96px;
  padding: 7px 6px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: rgba(2, 6, 23, 0.28);
  color: #f1f5f9;
  font-size: 0.72rem;
  backdrop-filter: blur(4px);
}

.transparent-filter option {
  background: #070d1f;
  color: #f1f5f9;
}

.systems-directory {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.empty-directory {
  padding: 12px;
  border-radius: 8px;
  background: transparent;
  border: 1px dashed rgba(148, 163, 184, 0.3);
  font-size: 0.73rem;
  color: #cbd5e1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.85);
}

.empty-directory p {
  margin: 0;
}

.small-action-btn {
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.14);
  color: #e0f2fe;
  font-size: 0.72rem;
  font-weight: 600;
  cursor: pointer;
}

.system-row-card {
  display: flex;
  align-items: stretch;
  gap: 5px;
}

.system-row-btn {
  flex: 1;
  min-width: 0;
  text-align: left;
  padding: 9px 10px;
  border-radius: 8px;
  background: transparent;
  border: 1px solid rgba(148, 163, 184, 0.22);
  color: #f8fafc;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    transform 0.18s ease;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
}

.system-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.75);
  background: rgba(56, 189, 248, 0.07);
  box-shadow: 0 0 14px rgba(56, 189, 248, 0.22);
}

.system-row-card.active .system-row-btn {
  border-color: rgba(16, 185, 129, 0.55);
}

.system-row-card.focused .system-row-btn {
  border-color: rgba(56, 189, 248, 0.72);
}

.row-top {
  display: flex;
  align-items: center;
  gap: 7px;
}

.row-star-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
  box-shadow: 0 0 6px currentColor;
}

.row-name {
  font-size: 0.79rem;
  font-weight: 600;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.badge-active {
  font-size: 0.56rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(250, 204, 21, 0.22);
  color: #fde047;
  font-weight: 700;
}

.row-sub {
  display: flex;
  gap: 5px;
  font-size: 0.71rem;
  color: #e2e8f0;
}

.row-counts {
  font-size: 0.68rem;
  color: #94a3b8;
  font-family: var(--font-family-mono);
}

.warn-inline {
  color: #fbbf24;
}

.row-chat-btn {
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.42);
  background: transparent;
  color: #bae6fd;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    color 0.18s ease;
}

.row-chat-btn:hover {
  border-color: rgba(56, 189, 248, 0.85);
  background: rgba(56, 189, 248, 0.14);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.3);
  color: #f0f9ff;
}
</style>
