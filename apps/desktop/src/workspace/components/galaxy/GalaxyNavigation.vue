<script setup lang="ts">
import type { GalaxyOverviewMetrics } from "../../galaxy/application/galaxy-service";
import type { StarSystemDefinition } from "../../galaxy/domain/star-system-model";

defineProps<{
  metrics: GalaxyOverviewMetrics;
  systems: readonly StarSystemDefinition[];
}>();

const emit = defineEmits<{
  (e: "select-system", systemId: string): void;
}>();
</script>

<template>
  <div id="galaxy-overview-inspector" class="inspector-section">
    <div class="inspector-header">
      <div class="eyebrow">SOLARIS OBSERVATORY</div>
      <h3>Agent Galaxy Overview</h3>
      <p class="subtitle">
        Unified spatial registry across Agent Profiles, Tool Categories, Skills,
        and Rules. Select any Star System to inspect its hierarchy.
      </p>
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
      <div class="dir-title">Star Systems ({{ systems.length }})</div>
      <button
        v-for="sys in systems"
        :key="sys.id"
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
        </div>
      </button>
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
</style>
