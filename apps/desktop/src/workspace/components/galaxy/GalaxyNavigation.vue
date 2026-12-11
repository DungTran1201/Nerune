<script setup lang="ts">
import { computed, ref } from "vue";
import type { GalaxyOverviewMetrics } from "../../galaxy/application/galaxy-service";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";

export type GalaxyOverviewFilter =
  | "all"
  | "active"
  | "saved"
  | "needs_config"
  | "no_tools"
  | "no_skills"
  | "demo";

const props = defineProps<{
  metrics: GalaxyOverviewMetrics;
  systems: readonly StarSystemDefinition[];
  activeAgentId?: string | null;
  focusedAgentId?: string | null;
  demoMode?: boolean;
}>();

const emit = defineEmits<{
  (e: "select-system", systemId: string): void;
  (e: "open-create-agent"): void;
  (e: "toggle-demo-mode"): void;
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
    if (filterMode.value === "active") {
      if (sys.isDemo || sys.star.profile.id !== props.activeAgentId) {
        return false;
      }
    } else if (filterMode.value === "saved") {
      if (sys.isDemo) return false;
    } else if (filterMode.value === "demo") {
      if (!sys.isDemo) return false;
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
  return !sys.isDemo && needsConfiguration(sys);
}
</script>

<template>
  <div id="galaxy-overview-inspector" class="inspector-section">
    <div class="inspector-header">
      <div class="header-top-row">
        <div class="eyebrow">SOLARIS OBSERVATORY</div>
        <button
          id="galaxy-demo-mode-toggle"
          type="button"
          class="demo-toggle-btn"
          :class="{ active: demoMode }"
          :aria-pressed="Boolean(demoMode)"
          @click="emit('toggle-demo-mode')"
        >
          {{ demoMode ? "Demo Mode: ON" : "Demo Mode: OFF" }}
        </button>
      </div>
      <h3>Agent Galaxy Overview</h3>
      <p class="subtitle">
        Unified spatial registry across Agent Profiles, Tool Categories, Skills,
        and Rules. Select any Star System to configure and launch chat.
      </p>
      <button
        id="galaxy-create-agent-btn"
        type="button"
        class="create-agent-btn"
        @click="emit('open-create-agent')"
      >
        + Create Agent
      </button>
    </div>

    <div class="metrics-grid">
      <div class="metric-tile">
        <span class="metric-label">Star Systems</span>
        <strong id="galaxy-metric-systems" class="metric-value">{{
          metrics.totalSystems
        }}</strong>
      </div>
      <div class="metric-tile">
        <span class="metric-label">Agents</span>
        <strong id="galaxy-metric-agents" class="metric-value">{{
          metrics.totalAgents
        }}</strong>
      </div>
      <div class="metric-tile">
        <span class="metric-label">Tool Planets</span>
        <strong id="galaxy-metric-planets" class="metric-value">{{
          metrics.totalPlanets
        }}</strong>
      </div>
      <div class="metric-tile">
        <span class="metric-label">Tool Satellites</span>
        <strong id="galaxy-metric-tools" class="metric-value">{{
          metrics.totalTools
        }}</strong>
      </div>
      <div class="metric-tile">
        <span class="metric-label">Skill Asteroids</span>
        <strong id="galaxy-metric-skills" class="metric-value">{{
          metrics.totalSkills
        }}</strong>
      </div>
      <div class="metric-tile">
        <span class="metric-label">Rule Asteroids</span>
        <strong id="galaxy-metric-rules" class="metric-value">{{
          metrics.totalRules
        }}</strong>
      </div>
    </div>

    <div class="legend-strip">
      <div class="legend-item">
        <span class="dot star"></span>
        <span>Central Star = Agent Profile</span>
      </div>
      <div class="legend-item">
        <span class="dot inner-belt"></span>
        <span>Inner Belt = Skills</span>
      </div>
      <div class="legend-item">
        <span class="dot planet"></span>
        <span>Planets / Moons = Tool Categories / Tools</span>
      </div>
      <div class="legend-item">
        <span class="dot outer-belt"></span>
        <span>Outer Belt = Rules (Global & Agent)</span>
      </div>
    </div>

    <div class="systems-directory">
      <div class="dir-header">
        <div class="dir-title">
          Star Systems ({{ filteredSystems.length }} / {{ systems.length }})
        </div>
      </div>

      <div class="dir-controls">
        <input
          id="galaxy-overview-search"
          v-model="searchQuery"
          type="search"
          class="dir-search"
          placeholder="Search agent, role, tool, skill, rule..."
          aria-label="Search Star Systems"
        />
        <select
          id="galaxy-overview-filter"
          v-model="filterMode"
          class="dir-filter"
          aria-label="Filter Star Systems"
        >
          <option value="all">All Systems</option>
          <option value="saved">Saved Agents</option>
          <option value="active">Active Default</option>
          <option value="needs_config">Needs Configuration</option>
          <option value="no_tools">Agents without Tools</option>
          <option value="no_skills">Agents without Skills</option>
          <option v-if="demoMode" value="demo">Demo Fixtures</option>
        </select>
      </div>

      <div v-if="filteredSystems.length === 0" class="empty-directory">
        <p v-if="systems.length === 0">
          No saved Agent Star Systems yet in Production mode. Create your first
          agent or enable Demo Mode to inspect reference systems.
        </p>
        <p v-else>No Star Systems match the current search or filter.</p>
        <div class="empty-actions">
          <button
            type="button"
            class="small-action-btn primary"
            @click="emit('open-create-agent')"
          >
            + Create Agent
          </button>
          <button
            v-if="!demoMode && systems.length === 0"
            type="button"
            class="small-action-btn"
            @click="emit('toggle-demo-mode')"
          >
            Enable Demo Mode
          </button>
        </div>
      </div>

      <div
        v-for="sys in filteredSystems"
        :key="sys.id"
        class="system-row-card"
        :class="{
          active: !sys.isDemo && sys.star.profile.id === activeAgentId,
          focused: !sys.isDemo && sys.star.profile.id === focusedAgentId,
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
              v-if="!sys.isDemo && sys.star.profile.id === activeAgentId"
              class="badge-active"
              >ACTIVE</span
            >
            <span v-if="sys.isDemo" class="badge-demo">DEMO</span>
            <span v-else class="badge-live">SAVED</span>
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
          v-if="!sys.isDemo"
          :id="'galaxy-dir-chat-' + sys.id"
          type="button"
          class="row-chat-btn"
          title="Start Conversation with this Agent"
          @click="emit('start-chat', sys.star.profile.id)"
        >
          Chat
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.inspector-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.eyebrow {
  font-size: 0.65rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #38bdf8;
}

.inspector-header h3 {
  margin: 2px 0 4px;
  font-size: 1rem;
  color: #f8fafc;
}

.subtitle {
  margin: 0;
  font-size: 0.76rem;
  line-height: 1.45;
  color: #94a3b8;
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.metric-tile {
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.16);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.metric-label {
  font-size: 0.68rem;
  color: #94a3b8;
}

.metric-value {
  font-size: 1.02rem;
  color: #f8fafc;
  font-family: var(--font-family-mono);
}

.legend-strip {
  padding: 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.55);
  border: 1px solid rgba(148, 163, 184, 0.14);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.72rem;
  color: #cbd5e1;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex-shrink: 0;
}

.dot.star {
  background: #fde047;
}
.dot.inner-belt {
  background: #2dd4bf;
}
.dot.planet {
  background: #38bdf8;
}
.dot.outer-belt {
  background: #f59e0b;
}

.systems-directory {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dir-title {
  font-size: 0.72rem;
  font-weight: 600;
  color: #94a3b8;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.system-row-btn {
  text-align: left;
  padding: 9px 10px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.68);
  border: 1px solid rgba(148, 163, 184, 0.16);
  color: #f1f5f9;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.system-row-btn:hover {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(30, 41, 59, 0.8);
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
}

.row-name {
  font-size: 0.78rem;
  font-weight: 600;
  flex: 1;
}

.badge-demo {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.badge-live {
  font-size: 0.58rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(16, 185, 129, 0.18);
  color: #6ee7b7;
}

.row-sub {
  display: flex;
  gap: 5px;
  font-size: 0.71rem;
  color: #cbd5e1;
}

.row-counts {
  font-size: 0.68rem;
  color: #94a3b8;
  font-family: var(--font-family-mono);
}

.header-top-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.demo-toggle-btn {
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(15, 23, 42, 0.75);
  color: #94a3b8;
  font-size: 0.63rem;
  font-weight: 600;
  cursor: pointer;
}

.demo-toggle-btn.active {
  border-color: rgba(56, 189, 248, 0.6);
  background: rgba(56, 189, 248, 0.16);
  color: #7dd3fc;
}

.create-agent-btn {
  margin-top: 10px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.18);
  color: #f0f9ff;
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}

.create-agent-btn:hover {
  background: rgba(56, 189, 248, 0.28);
}

.dir-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dir-search,
.dir-filter {
  width: 100%;
  padding: 6px 9px;
  border-radius: 7px;
  border: 1px solid rgba(148, 163, 184, 0.2);
  background: rgba(15, 23, 42, 0.8);
  color: #f1f5f9;
  font-size: 0.73rem;
}

.empty-directory {
  padding: 12px;
  border-radius: 8px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px dashed rgba(148, 163, 184, 0.28);
  font-size: 0.73rem;
  color: #94a3b8;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.empty-directory p {
  margin: 0;
  line-height: 1.4;
}

.empty-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.small-action-btn {
  padding: 5px 9px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  background: rgba(15, 23, 42, 0.85);
  color: #e2e8f0;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.small-action-btn.primary {
  border-color: rgba(56, 189, 248, 0.55);
  background: rgba(56, 189, 248, 0.18);
  color: #e0f2fe;
}

.system-row-card {
  display: flex;
  align-items: stretch;
  gap: 5px;
}

.system-row-card .system-row-btn {
  flex: 1;
  min-width: 0;
}

.system-row-card.active .system-row-btn {
  border-color: rgba(16, 185, 129, 0.45);
}

.system-row-card.focused .system-row-btn {
  border-color: rgba(56, 189, 248, 0.55);
}

.row-chat-btn {
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(56, 189, 248, 0.35);
  background: rgba(56, 189, 248, 0.12);
  color: #bae6fd;
  font-size: 0.7rem;
  font-weight: 600;
  cursor: pointer;
}

.row-chat-btn:hover {
  background: rgba(56, 189, 248, 0.24);
}

.badge-active {
  font-size: 0.56rem;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(250, 204, 21, 0.2);
  color: #fde047;
  font-weight: 700;
}

.warn-inline {
  color: #fbbf24;
}
</style>
