<script setup lang="ts">
import { ref, watch } from "vue";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";
import AgentProfileInspector from "./AgentProfileInspector.vue";

export type SystemWorkbenchTab =
  "overview" | "profile" | "tools" | "skills" | "rules";

const props = defineProps<{
  system: StarSystemDefinition;
  initialTab?: SystemWorkbenchTab;
}>();

const emit = defineEmits<{
  (e: "select-star"): void;
  (e: "select-planet", planetId: string): void;
  (e: "select-satellite", planetId: string, satelliteId: string): void;
  (
    e: "select-asteroid",
    beltType: "skills" | "rules",
    resourceId: string,
  ): void;
}>();

const activeTab = ref<SystemWorkbenchTab>(props.initialTab ?? "overview");

watch(
  () => [props.system.id, props.initialTab] as const,
  ([, nextTab]) => {
    if (nextTab) activeTab.value = nextTab;
  },
);

const TABS: Array<{ id: SystemWorkbenchTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "profile", label: "Profile" },
  { id: "tools", label: "Tools" },
  { id: "skills", label: "Skills" },
  { id: "rules", label: "Rules" },
];
</script>

<template>
  <div id="galaxy-system-workbench" class="system-workbench">
    <div class="system-header">
      <div class="badges-row">
        <span class="type-badge">STAR SYSTEM</span>
        <span v-if="system.isDemo" class="demo-badge">DEMO</span>
        <span v-else class="live-badge">SAVED</span>
      </div>
      <h3>{{ system.name }}</h3>
      <div class="agent-sub">
        {{ system.star.profile.name }} · {{ system.role }}
      </div>
    </div>

    <div class="tab-bar" role="tablist" aria-label="Star System Sections">
      <button
        v-for="tab in TABS"
        :key="tab.id"
        :id="'workbench-tab-' + tab.id"
        type="button"
        role="tab"
        :aria-selected="activeTab === tab.id"
        class="tab-btn"
        :class="{ active: activeTab === tab.id }"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 1. Overview Tab -->
    <div v-if="activeTab === 'overview'" class="tab-body">
      <p class="sys-desc">{{ system.star.profile.description }}</p>

      <div class="counts-grid">
        <div class="count-tile">
          <span>Planets</span>
          <strong>{{ system.planets.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Tools</span>
          <strong>{{ system.resources.tools.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Skills</span>
          <strong>{{ system.skillBelt.items.length }}</strong>
        </div>
        <div class="count-tile">
          <span>Rules</span>
          <strong>{{ system.ruleBelt.items.length }}</strong>
        </div>
      </div>

      <button
        id="workbench-focus-star-btn"
        type="button"
        class="focus-star-btn"
        @click="emit('select-star')"
      >
        Inspect Central Star ({{ system.star.profile.name }})
      </button>

      <div class="planet-list-block">
        <div class="block-title">Planetary Tool Categories</div>
        <button
          v-for="planet in system.planets"
          :key="planet.id"
          :id="'workbench-planet-' + planet.id"
          type="button"
          class="planet-row-btn"
          @click="emit('select-planet', planet.id)"
        >
          <span
            class="planet-dot"
            :style="{ backgroundColor: planet.accentColor }"
          ></span>
          <span class="planet-name">{{ planet.name }}</span>
          <span class="planet-meta">{{ planet.tools.length }} tools</span>
        </button>
      </div>

      <div class="meta-footnote">
        <span>Layout: {{ system.layoutType }}</span>
        <span class="mono">Seed #{{ system.seed }}</span>
      </div>
    </div>

    <!-- 2. Profile Tab -->
    <div v-else-if="activeTab === 'profile'" class="tab-body">
      <AgentProfileInspector
        :star="system.star"
        :system-name="system.name"
        :role="system.role"
      />
    </div>

    <!-- 3. Tools Tab -->
    <div v-else-if="activeTab === 'tools'" class="tab-body">
      <div
        v-for="planet in system.planets"
        :key="planet.id"
        class="category-group"
      >
        <button
          type="button"
          class="cat-header-btn"
          @click="emit('select-planet', planet.id)"
        >
          <span
            class="planet-dot"
            :style="{ backgroundColor: planet.accentColor }"
          ></span>
          <span>{{ planet.name }}</span>
          <span class="cat-count">{{ planet.tools.length }}</span>
        </button>

        <div class="sat-mini-list">
          <button
            v-for="sat in planet.tools"
            :key="sat.id"
            :id="'workbench-sat-' + sat.id"
            type="button"
            class="resource-row-btn"
            @click="emit('select-satellite', planet.id, sat.id)"
          >
            <span>{{ sat.name }}</span>
            <span class="mini-pill">{{ sat.tool.permissionLevel }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 4. Skills Tab -->
    <div v-else-if="activeTab === 'skills'" class="tab-body">
      <div class="belt-summary">
        Inner Belt Pattern:
        <strong>{{ system.skillBelt.layoutPattern }}</strong>
      </div>
      <button
        v-for="ast in system.skillBelt.items"
        :key="ast.id"
        :id="'workbench-skill-' + ast.resourceId"
        type="button"
        class="resource-row-btn"
        @click="emit('select-asteroid', 'skills', ast.resourceId)"
      >
        <div class="res-col">
          <span class="res-title">{{ ast.name }}</span>
          <span class="res-sub">{{ ast.category || "General" }}</span>
        </div>
        <span class="mini-pill" :class="{ off: !ast.enabled }">
          {{ ast.enabled ? "Enabled" : "Disabled" }}
        </span>
      </button>
    </div>

    <!-- 5. Rules Tab -->
    <div v-else-if="activeTab === 'rules'" class="tab-body">
      <div class="belt-summary">
        Outer Belt Pattern: <strong>{{ system.ruleBelt.layoutPattern }}</strong>
      </div>
      <button
        v-for="ast in system.ruleBelt.items"
        :key="ast.id"
        :id="'workbench-rule-' + ast.resourceId"
        type="button"
        class="resource-row-btn"
        @click="emit('select-asteroid', 'rules', ast.resourceId)"
      >
        <div class="res-col">
          <span class="res-title">{{ ast.name }}</span>
          <span class="res-sub">
            {{ ast.scope === "global" ? "Global Rule" : "Agent Rule" }} · P{{
              ast.priority ?? 1
            }}
          </span>
        </div>
        <span
          class="mini-pill"
          :class="ast.scope === 'global' ? 'global' : 'agent'"
        >
          {{ ast.scope === "global" ? "GLOBAL" : "AGENT" }}
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.system-workbench {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.badges-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.type-badge {
  font-size: 0.62rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #38bdf8;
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

.system-header h3 {
  margin: 0;
  font-size: 1rem;
  color: #f8fafc;
}

.agent-sub {
  margin-top: 2px;
  font-size: 0.74rem;
  color: #94a3b8;
}

.tab-bar {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.8);
  border: 1px solid rgba(148, 163, 184, 0.16);
}

.tab-btn {
  padding: 5px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.tab-btn.active {
  background: rgba(56, 189, 248, 0.22);
  color: #f0f9ff;
}

.tab-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sys-desc {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.45;
  color: #cbd5e1;
}

.counts-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.count-tile {
  padding: 7px 6px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-size: 0.65rem;
  color: #94a3b8;
}

.count-tile strong {
  font-size: 0.9rem;
  color: #f8fafc;
  font-family: var(--font-family-mono);
}

.focus-star-btn {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid rgba(253, 224, 71, 0.35);
  background: rgba(250, 204, 21, 0.1);
  color: #fef08a;
  font-size: 0.74rem;
  font-weight: 600;
  cursor: pointer;
}

.focus-star-btn:hover {
  background: rgba(250, 204, 21, 0.18);
}

.planet-list-block,
.category-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.block-title {
  font-size: 0.69rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #94a3b8;
}

.planet-row-btn,
.cat-header-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.7);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #f1f5f9;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}

.planet-row-btn:hover,
.cat-header-btn:hover {
  border-color: rgba(56, 189, 248, 0.55);
}

.planet-dot {
  width: 9px;
  height: 9px;
  border-radius: 999px;
}

.planet-name {
  flex: 1;
  text-align: left;
}

.planet-meta,
.cat-count {
  font-size: 0.69rem;
  color: #94a3b8;
  font-family: var(--font-family-mono);
}

.sat-mini-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-left: 10px;
}

.resource-row-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 7px;
  background: rgba(15, 23, 42, 0.62);
  border: 1px solid rgba(148, 163, 184, 0.14);
  color: #e2e8f0;
  font-size: 0.73rem;
  cursor: pointer;
}

.resource-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.55);
}

.res-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.res-title {
  font-weight: 600;
  color: #f8fafc;
}

.res-sub {
  font-size: 0.67rem;
  color: #94a3b8;
}

.mini-pill {
  font-size: 0.6rem;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
  flex-shrink: 0;
}

.mini-pill.off {
  opacity: 0.6;
}

.mini-pill.global {
  background: rgba(59, 130, 246, 0.22);
  color: #93c5fd;
}

.mini-pill.agent {
  background: rgba(245, 158, 11, 0.18);
  color: #fcd34d;
}

.belt-summary {
  font-size: 0.72rem;
  color: #94a3b8;
}

.belt-summary strong {
  color: #e2e8f0;
}

.meta-footnote {
  display: flex;
  justify-content: space-between;
  font-size: 0.67rem;
  color: #64748b;
  padding-top: 4px;
}

.mono {
  font-family: var(--font-family-mono);
}
</style>
